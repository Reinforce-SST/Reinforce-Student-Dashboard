"""Contribution business rules.

The admin API and, later, the Discord bot both go through here, so awarding,
revoking and scoring behave the same whoever calls them.

Two rules shape everything below:

- A contribution record is the only source of truth for points. Nothing keeps a
  running total on a user, and the leaderboard is summed from approved records.
- The server owns identity, status, review metadata and the deduplication key.
  A request can never supply them.
"""

import hashlib
import logging
import json
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional, Tuple

from pydantic import ValidationError

from app.schemas.contributions import (
    AdminAwardSPG,
    AdminAwardUser,
    AdminUpdateContribution,
    ContributionCategory,
    ContributionDetails,
    ContributionRecord,
    ContributionStatus,
    ContributionTrack,
    LeaderboardEntry,
    SPGAwardResponse,
)
from app.services.spgs import SPGRecordInvalid, get_spg

CONTRIBUTIONS_COLLECTION = "contributions"
USERS_COLLECTION = "users"

DEFAULT_PAGE_SIZE = 20
MAX_PAGE_SIZE = 100
DEFAULT_LEADERBOARD_LIMIT = 20
MAX_LEADERBOARD_LIMIT = 100

# One transaction writes every member's record, and Firestore allows 500 writes
# in a transaction. A club SPG is far smaller; a larger one is rejected rather
# than split into batches, because a split cannot be all-or-nothing.
MAX_SPG_MEMBERS = 200

# The leaderboard reads approved records and sums them here. The cap keeps a
# single request bounded; passing it means it is time for stored aggregates.
MAX_LEADERBOARD_SCAN = 5000


logger = logging.getLogger(__name__)


class ContributionError(Exception):
    """A business rule failure, carrying the HTTP status the API should use."""

    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def user_exists(db: Any, user_id: str) -> bool:
    """Is there a canonical `users/{uid}` document for this Firebase UID?

    Identity is the Firebase UID throughout: the path parameter, `user_id` on a
    record, and every SPG member id. Email and Discord alias documents are not recipients.
    """
    candidate = (user_id or "").strip()
    if not candidate:
        return False
    snapshot = db.collection(USERS_COLLECTION).document(candidate).get()
    return bool(getattr(snapshot, "exists", False) and (snapshot.to_dict() or {}).get("id") == candidate)


def deduplication_key(
    *,
    target_kind: str,
    user_id: str,
    details: ContributionDetails,
    spg_id: Optional[str] = None,
) -> str:
    """A deterministic key for one logical award.

    The same award described the same way always produces the same key, and
    changing the student, event, SPG, date, points, title, category or source
    produces a different one. Nothing random goes in, so a retry — a double
    click, a lost response, a bot redelivery — lands on the same key.
    """
    payload = {
        "target_kind": target_kind,
        "user_id": user_id,
        "track": details.track.value,
        "category": details.category.value,
        "title": details.title,
        "points": details.points,
        "occurred_at": details.occurred_at.astimezone(timezone.utc).isoformat(),
        "event_id": details.event_id,
        "spg_id": spg_id,
        "source": None
        if details.source is None
        else {"type": details.source.type.value, "id": details.source.id},
    }
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def run_in_transaction(db: Any, work: Callable[[Any], Any]) -> Any:
    """Run `work(transaction)` inside a Firestore transaction.

    Injected so tests can supply their own runner; production always uses this.
    """
    from google.cloud import firestore as google_firestore

    transaction = db.transaction()
    return google_firestore.transactional(work)(transaction)


def _load(snapshot: Any) -> ContributionRecord:
    """Validate a stored document back into a record."""
    data = dict(snapshot.to_dict() or {})
    data["id"] = snapshot.id
    return ContributionRecord.model_validate(data)


def _build_record(
    *,
    record_id: str,
    user_id: str,
    details: ContributionDetails,
    spg_id: Optional[str],
    admin_id: str,
    now: datetime,
) -> ContributionRecord:
    """A complete approved record. Every server-owned field is set here."""
    return ContributionRecord(
        id=record_id,
        user_id=user_id,
        track=details.track,
        category=details.category,
        title=details.title,
        description=details.description,
        points=details.points,
        source=details.source,
        event_id=details.event_id,
        spg_id=spg_id,
        occurred_at=details.occurred_at,
        status=ContributionStatus.APPROVED,
        recorded_by=admin_id,
        created_at=now,
        reviewed_by=admin_id,
        reviewed_at=now,
        deduplication_key=record_id,
    )


def sync_user_points(db: Any, user_id: str) -> Dict[str, int]:
    """Rebuild cached users.points projection for user_id from approved contributions."""
    valid_tracks = tuple(track.value for track in ContributionTrack)
    totals = {track: 0 for track in ("total",) + valid_tracks}
    try:
        user_ref = db.collection(USERS_COLLECTION).document(user_id)
        user_snap = user_ref.get()
        if not getattr(user_snap, "exists", False):
            matches = list(
                db.collection(USERS_COLLECTION)
                .where("email", "==", user_id.lower().strip())
                .limit(1)
                .stream()
            )
            if matches:
                user_ref = db.collection(USERS_COLLECTION).document(matches[0].id)
                user_snap = matches[0]
            else:
                return totals

        user_data = user_snap.to_dict() or {}
        canonical_uid = user_data.get("firebase_uid") or user_ref.id
        canonical_ref = db.collection(USERS_COLLECTION).document(canonical_uid)

        email = user_data.get("email") or ""
        ids_to_query = {user_id, canonical_uid}
        if email:
            ids_to_query.add(email.lower().strip())

        seen_records = set()
        for q_id in ids_to_query:
            documents = (
                db.collection(CONTRIBUTIONS_COLLECTION)
                .where("user_id", "==", q_id)
                .where("status", "==", ContributionStatus.APPROVED.value)
                .stream()
            )
            for document in documents:
                if document.id in seen_records:
                    continue
                seen_records.add(document.id)
                data = document.to_dict() or {}
                points = data.get("points")
                if not isinstance(points, int):
                    continue
                track = data.get("track") if data.get("track") in valid_tracks else ContributionTrack.MISC.value
                totals["total"] += points
                totals[track] += points

        canonical_ref.set({"points": totals, "updated_at": utcnow().isoformat()}, merge=True)
    except Exception as exc:
        logger.warning("Failed to sync points for user %s: %s", user_id, exc)
    return totals


def award_user(
    db: Any,
    *,
    user_id: str,
    award: AdminAwardUser,
    admin_id: str,
    runner: Optional[Callable[[Any, Callable[[Any], Any]], Any]] = None,
    now: Optional[datetime] = None,
) -> Tuple[ContributionRecord, bool]:
    """Award one member. Returns the record and whether it was just created."""
    runner = runner or run_in_transaction
    if not user_exists(db, user_id):
        raise ContributionError(404, "Recipient user not found.")
    user_id = user_id.strip()

    key = deduplication_key(
        target_kind="user",
        user_id=user_id,
        details=award,
        spg_id=award.spg_id,
    )
    record = _build_record(
        record_id=key,
        user_id=user_id,
        details=award,
        spg_id=award.spg_id,
        admin_id=admin_id,
        now=now or utcnow(),
    )

    collection = db.collection(CONTRIBUTIONS_COLLECTION)

    def work(transaction: Any) -> Tuple[ContributionRecord, bool]:
        reference = collection.document(record.id)
        snapshot = reference.get(transaction=transaction)
        if getattr(snapshot, "exists", False):
            # The same award already exists: idempotent success, not a second
            # record. Reading and writing in one transaction is what makes two
            # concurrent retries safe.
            return _load(snapshot), False
        transaction.set(reference, record.model_dump())
        return record, True

    return runner(db, work)


def pending_key(*, activity: str, user_id: str) -> str:
    """A deterministic key for one member's credit for one activity.

    Unlike deduplication_key, nothing the reviewer decides goes in — not the
    points, which are not set yet, nor the title, which can change when an
    article is edited. Publishing the same article twice is one activity.
    """
    canonical = json.dumps(
        {"kind": "pending", "activity": activity, "user_id": user_id},
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def record_pending(
    db: Any,
    *,
    user_id: str,
    activity: str,
    details: ContributionDetails,
    recorder: str,
    spg_id: Optional[str] = None,
    runner: Optional[Callable[[Any, Callable[[Any], Any]], Any]] = None,
    now: Optional[datetime] = None,
) -> Tuple[ContributionRecord, bool]:
    """Record that a member did something worth reviewing.

    The record is pending and worth nothing until an admin reviews it and sets
    the points (review_contribution). Returns the record and whether it was
    just created; recording the same activity again is idempotent.
    """
    runner = runner or run_in_transaction
    if not user_exists(db, user_id):
        raise ContributionError(404, "Recipient user not found.")
    user_id = user_id.strip()
    key = pending_key(activity=activity, user_id=user_id)
    record = ContributionRecord(
        id=key,
        user_id=user_id,
        track=details.track,
        category=details.category,
        title=details.title,
        description=details.description,
        # Placeholder. The reviewer sets the real value on approval.
        points=0,
        source=details.source,
        event_id=details.event_id,
        spg_id=spg_id,
        occurred_at=details.occurred_at,
        status=ContributionStatus.PENDING,
        recorded_by=recorder,
        created_at=now or utcnow(),
        deduplication_key=key,
    )
    collection = db.collection(CONTRIBUTIONS_COLLECTION)

    def work(transaction: Any) -> Tuple[ContributionRecord, bool]:
        reference = collection.document(record.id)
        snapshot = reference.get(transaction=transaction)
        if getattr(snapshot, "exists", False):
            return _load(snapshot), False
        transaction.set(reference, record.model_dump())
        return record, True

    return runner(db, work)


def credit_activity(
    db: Any,
    *,
    user_id: Optional[str],
    activity: str,
    details: Dict[str, Any],
    spg_id: Optional[str] = None,
) -> Optional[ContributionRecord]:
    """Record a pending contribution for an action that has already happened.

    `details` is validated here, inside the guard, so a malformed title is a
    logged failure rather than an error raised into the caller.

    Never raises. The article is already published, or the report already
    verified, by the time this runs; failing that request now would invite a
    retry that repeats the action, such as publishing a second copy. A failure
    is logged with its traceback instead, and because recording is idempotent
    a later attempt fills the gap. A member with no Firebase UID — some legacy
    YUVI records only carry a Discord id — simply has nothing to credit.
    """
    if not isinstance(user_id, str) or not user_id.strip():
        return None
    try:
        record, _ = record_pending(
            db,
            user_id=user_id,
            activity=activity,
            details=ContributionDetails.model_validate({**details, "points": 0}),
            recorder="system",
            spg_id=spg_id,
        )
        return record
    except Exception:
        logger.exception("Could not record a pending contribution for %s (%s)", activity, user_id)
        return None


def review_contribution(
    db: Any,
    *,
    record_id: str,
    approve: bool,
    points: Any,
    reason: Optional[str],
    admin_id: str,
    runner: Optional[Callable[[Any, Callable[[Any], Any]], Any]] = None,
    now: Optional[datetime] = None,
) -> ContributionRecord:
    """Approve a pending record with the points the admin chose, or reject it.

    Points are set here and only here: the one exception to the rule that a
    record's content is immutable (CONTRIBUTION_SCHEMA.md §9, decision #9). Only
    a pending record can be reviewed; an approved one is corrected by
    revocation, never by review.
    """
    runner = runner or run_in_transaction
    if approve:
        # bool is an int subclass, so True must be refused explicitly.
        if type(points) is not int or points < 0:
            raise ContributionError(400, "Approving needs a whole number of points, zero or more.")
    elif not (isinstance(reason, str) and reason.strip()):
        raise ContributionError(400, "Rejecting needs a reason.")
    reference = db.collection(CONTRIBUTIONS_COLLECTION).document(record_id)

    def work(transaction: Any) -> ContributionRecord:
        snapshot = reference.get(transaction=transaction)
        if not getattr(snapshot, "exists", False):
            raise ContributionError(404, "Contribution not found.")
        current = _load(snapshot)
        if current.status is not ContributionStatus.PENDING:
            raise ContributionError(409, f"Only a pending contribution can be reviewed; this one is {current.status.value}.")
        reviewed_at = now or utcnow()
        changes: Dict[str, Any] = {"reviewed_by": admin_id, "reviewed_at": reviewed_at}
        if approve:
            changes.update(status=ContributionStatus.APPROVED, points=points)
        else:
            changes.update(status=ContributionStatus.REJECTED, status_reason=reason.strip())
        updated = ContributionRecord.model_validate({**current.model_dump(), **changes})
        transaction.set(reference, updated.model_dump())
        return updated

    return runner(db, work)


def award_spg(
    db: Any,
    *,
    spg_id: str,
    award: AdminAwardSPG,
    admin_id: str,
    runner: Optional[Callable[[Any, Callable[[Any], Any]], Any]] = None,
    now: Optional[datetime] = None,
) -> SPGAwardResponse:
    """Award every member of an existing SPG, all together or not at all."""
    runner = runner or run_in_transaction
    try:
        spg = get_spg(db, spg_id)
    except SPGRecordInvalid:
        raise ContributionError(409, "The stored SPG record does not match the SPG schema.")
    if spg is None:
        raise ContributionError(404, "SPG not found.")
    if len(spg.member_ids) > MAX_SPG_MEMBERS:
        raise ContributionError(
            400, f"An SPG award covers at most {MAX_SPG_MEMBERS} members."
        )

    moment = now or utcnow()
    planned: List[ContributionRecord] = []
    for user_id in spg.member_ids:
        # member_ids hold Firebase UIDs. Membership comes from the SPG record
        # only; `users.spg_ids` is never consulted.
        if not user_exists(db, user_id):
            # No partial award: one unknown member stops the whole award.
            raise ContributionError(400, f"SPG member {user_id} has no user record.")
        key = deduplication_key(
            target_kind="spg",
            user_id=user_id,
            details=award,
            spg_id=spg.id,
        )
        planned.append(
            _build_record(
                record_id=key,
                user_id=user_id,
                details=award,
                spg_id=spg.id,
                admin_id=admin_id,
                now=moment,
            )
        )

    if not planned:
        raise ContributionError(400, "This SPG has no members to award.")

    collection = db.collection(CONTRIBUTIONS_COLLECTION)

    def work(transaction: Any) -> List[ContributionRecord]:
        references = [collection.document(record.id) for record in planned]
        # Every read happens before any write, as Firestore requires.
        snapshots = [
            reference.get(transaction=transaction) for reference in references
        ]
        settled: List[ContributionRecord] = []
        for record, reference, snapshot in zip(planned, references, snapshots):
            if getattr(snapshot, "exists", False):
                settled.append(_load(snapshot))
                continue
            transaction.set(reference, record.model_dump())
            settled.append(record)
        return settled

    stored = runner(db, work)
    return SPGAwardResponse(
        spg_id=spg.id,
        points_per_member=award.points,
        awarded_count=len(stored),
        user_ids=[record.user_id for record in stored],
        contribution_ids=[record.id for record in stored],
    )


def revoke_contribution(
    db: Any,
    *,
    record_id: str,
    status_reason: str,
    admin_id: str,
    runner: Optional[Callable[[Any, Callable[[Any], Any]], Any]] = None,
    now: Optional[datetime] = None,
) -> ContributionRecord:
    """Revoke an approved contribution, keeping the record for audit."""
    runner = runner or run_in_transaction
    moment = now or utcnow()
    collection = db.collection(CONTRIBUTIONS_COLLECTION)

    def work(transaction: Any) -> ContributionRecord:
        reference = collection.document(record_id)
        snapshot = reference.get(transaction=transaction)
        if not getattr(snapshot, "exists", False):
            raise ContributionError(404, "Contribution not found.")

        current = _load(snapshot)
        if current.status is ContributionStatus.REVOKED:
            return current  # already revoked: nothing further to change
        if current.status is not ContributionStatus.APPROVED:
            raise ContributionError(
                409, "Only an approved contribution can be revoked."
            )

        # Rebuilt and validated as a whole record before anything is written,
        # so the stored document can never land in an invalid state.
        revoked = ContributionRecord.model_validate(
            {
                **current.model_dump(),
                "status": ContributionStatus.REVOKED,
                "revoked_by": admin_id,
                "revoked_at": moment,
                "status_reason": status_reason,
            }
        )
        transaction.set(reference, revoked.model_dump())
        return revoked

    return runner(db, work)


def update_contribution(
    db: Any,
    *,
    record_id: str,
    update_data: AdminUpdateContribution,
    admin_id: str,
    runner: Optional[Callable[[Any, Callable[[Any], Any]], Any]] = None,
    now: Optional[datetime] = None,
) -> ContributionRecord:
    """Update editable fields of an existing contribution record and sync recipient's points."""
    runner = runner or run_in_transaction
    moment = now or utcnow()
    collection = db.collection(CONTRIBUTIONS_COLLECTION)

    def work(transaction: Any) -> ContributionRecord:
        reference = collection.document(record_id)
        snapshot = reference.get(transaction=transaction)
        if not getattr(snapshot, "exists", False):
            raise ContributionError(404, "Contribution not found.")

        current = _load(snapshot)
        if current.status is not ContributionStatus.APPROVED:
            raise ContributionError(
                409,
                f"Cannot edit a {current.status.value} contribution record.",
            )
        data = current.model_dump()

        if update_data.points is not None:
            data["points"] = update_data.points
        if update_data.title is not None:
            data["title"] = update_data.title
        if update_data.description is not None:
            data["description"] = update_data.description
        if update_data.category is not None:
            data["category"] = update_data.category
        if update_data.track is not None:
            data["track"] = update_data.track
        if update_data.occurred_at is not None:
            data["occurred_at"] = update_data.occurred_at

        data["reviewed_by"] = admin_id
        data["reviewed_at"] = moment

        try:
            updated_record = ContributionRecord.model_validate(data)
        except ValidationError as exc:
            raise ContributionError(400, f"Invalid contribution update: {exc.errors()[0].get('msg', 'validation failed')}") from None
        transaction.set(reference, updated_record.model_dump())
        return updated_record

    record = runner(db, work)
    sync_user_points(db, record.user_id)
    return record


def get_contribution(db: Any, record_id: str) -> Optional[ContributionRecord]:
    snapshot = db.collection(CONTRIBUTIONS_COLLECTION).document(record_id).get()
    if not getattr(snapshot, "exists", False):
        return None
    return _load(snapshot)


def list_contributions(
    db: Any,
    *,
    user_id: Optional[str] = None,
    spg_id: Optional[str] = None,
    event_id: Optional[str] = None,
    status: Optional[ContributionStatus] = None,
    track: Optional[ContributionTrack] = None,
    category: Optional[ContributionCategory] = None,
    limit: int = DEFAULT_PAGE_SIZE,
    cursor: Optional[str] = None,
) -> Tuple[List[ContributionRecord], Optional[str]]:
    """A page of contributions, newest first, without a composite index.

    Firestore only creates single-field indexes automatically. The dashboard's
    user + status + created_at query needs a separately deployed composite
    index, so it fails for every member in a fresh project. Select on one
    indexed field and apply the remaining filters and ordering here. The club
    ledger is small; if it grows substantially this should move to managed
    indexes and server-side cursor pagination.
    """
    size = max(1, min(limit, MAX_PAGE_SIZE))
    collection = db.collection(CONTRIBUTIONS_COLLECTION)
    query = collection
    if user_id:
        query = query.where("user_id", "==", user_id)
    elif spg_id:
        query = query.where("spg_id", "==", spg_id)
    elif event_id:
        query = query.where("event_id", "==", event_id)
    elif status:
        query = query.where("status", "==", status.value)
    elif track:
        query = query.where("track", "==", track.value)
    elif category:
        query = query.where("category", "==", category.value)

    found = []
    for snapshot in query.stream():
        data = snapshot.to_dict() or {}
        if user_id and data.get("user_id") != user_id:
            continue
        if spg_id and data.get("spg_id") != spg_id:
            continue
        if event_id and data.get("event_id") != event_id:
            continue
        if status and data.get("status") != status.value:
            continue
        if track and data.get("track") != track.value:
            continue
        if category and data.get("category") != category.value:
            continue
        found.append(_load(snapshot))

    # Sort by the date the contribution is for (occurred_at), breaking ties by created_at and id.
    found.sort(key=lambda record: (record.occurred_at or record.created_at, record.created_at, record.id), reverse=True)
    if cursor:
        cursor_index = next((i for i, record in enumerate(found) if record.id == cursor), None)
        if cursor_index is None:
            raise ContributionError(400, "Unknown pagination cursor.")
        found = found[cursor_index + 1:]

    page = found[:size]
    _enrich_related_names(db, page)
    return page, page[-1].id if len(found) > size else None


def _resolve_doc_names(db: Any, collection_name: str, ids: List[str], field: str) -> Dict[str, str]:
    """Batch-resolve display names (e.g. events.title or spgs.name) without failing on fake DBs."""
    unique_ids = [item for item in dict.fromkeys(ids) if item]
    if not unique_ids:
        return {}
    resolved: Dict[str, str] = {}
    refs = [db.collection(collection_name).document(item_id) for item_id in unique_ids]
    try:
        snaps = db.get_all(refs)
    except Exception:
        snaps = []
        for ref in refs:
            try:
                snaps.append(ref.get())
            except Exception:
                continue
    for snap in snaps:
        if not getattr(snap, "exists", False):
            continue
        data = snap.to_dict() or {}
        val = data.get(field)
        if isinstance(val, str) and val.strip():
            resolved[snap.id] = val.strip()
    return resolved


def _enrich_related_names(db: Any, records: List[ContributionRecord]) -> None:
    """Populate event_title/spg_name and replace legacy raw event_id suffixes in titles."""
    if not records:
        return
    event_ids = [r.event_id for r in records if r.event_id]
    spg_ids = [r.spg_id for r in records if r.spg_id]
    event_titles = _resolve_doc_names(db, "events", event_ids, "title")
    spg_names = _resolve_doc_names(db, "spgs", spg_ids, "name")

    for record in records:
        if record.event_id and record.event_id in event_titles:
            ev_title = event_titles[record.event_id]
            record.event_title = ev_title
            if record.title == f"Event attendance: {record.event_id}"[:200]:
                record.title = f"Event attendance: {ev_title}"[:200]
            elif record.title.startswith("Event winner rank ") and record.title.endswith(f": {record.event_id}"):
                prefix = record.title[: -len(record.event_id)]
                record.title = f"{prefix}{ev_title}"[:200]
        if record.spg_id and record.spg_id in spg_names:
            record.spg_name = spg_names[record.spg_id]


def leaderboard(
    db: Any,
    *,
    limit: int = DEFAULT_LEADERBOARD_LIMIT,
    scan_limit: int = MAX_LEADERBOARD_SCAN,
) -> List[LeaderboardEntry]:
    """Points per contributor, summed from approved contributions only.

    Ordered by points, then contribution count, then user id, so equal scores
    always come back in the same order. `users.points` is never read: the
    cached projection there is maintained separately by /recalculate.
    """
    size = max(1, min(limit, MAX_LEADERBOARD_LIMIT))
    query = (
        db.collection(CONTRIBUTIONS_COLLECTION)
        .where("status", "==", ContributionStatus.APPROVED.value)
        .limit(scan_limit)
    )

    totals: Dict[str, List[int]] = {}
    for snapshot in query.stream():
        data = snapshot.to_dict() or {}
        user_id = data.get("user_id")
        points = data.get("points")
        if not isinstance(user_id, str) or not isinstance(points, int):
            continue  # a malformed document must not break the whole board
        running = totals.setdefault(user_id, [0, 0])
        running[0] += points
        running[1] += 1

    ranked = sorted(
        totals.items(), key=lambda item: (-item[1][0], -item[1][1], item[0])
    )
    return [
        LeaderboardEntry(
            user_id=user_id,
            points=points,
            contribution_count=count,
        )
        for user_id, (points, count) in ranked[:size]
    ]

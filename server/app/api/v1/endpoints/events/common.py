"""Shared helpers, constants, caching, and runtime proxies for the Events API package."""

import sys
"""Events System API endpoints.

Implements the specification in server/plan.md.
Connects event discovery, member RSVP (solo & team), eligibility checks,
event-specific SPGs, admin attendance roll-calls, competition awards,
and post-event feedback.
Strictly follows zero user denormalization (pure UID references).
"""

import csv
from datetime import datetime, timezone
import hashlib
import io
import logging
import secrets
import time
from typing import Any, Dict, List, Optional, Set
import uuid

logger = logging.getLogger(__name__)

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile, status
from fastapi.responses import JSONResponse
from google.cloud import firestore

from app.api.security import get_admin_user, get_current_user, get_optional_current_user
from app.services.firebase import db as _real_db, upload_file_to_storage as _real_upload_file_to_storage
from app.services.images import ImageRejected, read_image
from app.services import contributions as contribution_service
from app.services.contributions import ContributionError
from app.utils import get_user_uid, is_admin_user, now_iso, resolve_batch_year, slugify
from app.schemas.contributions import (
    AdminAwardUser,
    ContributionCategory,
    ContributionRecord,
    ContributionStatus,
    ContributionTrack,
)
from app.schemas.events import (
    AdminUpdateTeamRosterRequest,
    AssignAllColumnRequest,
    AttachRegistrationIdeaRequest,
    BatchUpdateMatrixRequest,
    CreateMatrixColumnRequest,
    CreateOrUpdateTeamRequest,
    EventCreate,
    EventDocument,
    EventEligibility,
    EventListResponse,
    EventMatrixResponse,
    EventParticipationConfig,
    EventRegisterRequest,
    EventResources,
    EventStats,
    EventStatus,
    EventStatusUpdate,
    EventSubmissionRequest,
    EventSummary,
    EventTrack,
    EventUpdate,
    EventWinnersUpdateRequest,
    FeedbackDocument,
    FeedbackSubmitRequest,
    FeedbackSummaryResponse,
    MATRIX_ADAPTERS,
    MatrixAccessUpdateRequest,
    MatrixAttendanceUpdateRequest,
    MatrixColumnDef,
    MatrixColumnType,
    MatrixRowHydrated,
    MatrixSchemaType,
    MatrixSettingsUpdateRequest,
    MyRegistrationResponse,
    ManualRegistrationRequest,
    PointsRewardConfig,
    RegistrationAttendanceUpdateRequest,
    RegistrationDocument,
    RegistrationStatus,
    RollCallRequest,
    RollCallResponse,
    SPGDecisionAction,
    SPGDecisionRequest,
    TeamInviteMemberRequest,
    TeamMergeByCodeRequest,
    TeamPoolMemberSummary,
    TeamPoolResponse,
    TeamSettingsSchema,
    UpdateMatrixCellRequest,
    UpdateMemberCustomResponsesRequest,
    UpdateRegistrationTrackRequest,
    VenueInfo,
    current_graduation_batches,
    WinnerAwardRequest,
    WinnerAwardResponse,
)



class _PackageAttrProxy:
    """Delegates attribute/call access to the live  package.

    This ensures monkeypatches such as events.db = fake_db or
    events.run_event_transaction = ... in tests propagate seamlessly to every
    submodule in app.api.v1.endpoints.events.
    """

    def __init__(self, attr: str):
        self._attr = attr

    def _target(self):
        pkg = sys.modules.get("app.api.v1.endpoints.events")
        if pkg is not None and hasattr(pkg, self._attr):
            return getattr(pkg, self._attr)
        if self._attr == "db":
            return _real_db
        if self._attr == "upload_file_to_storage":
            return _real_upload_file_to_storage
        raise AttributeError(self._attr)

    def __getattr__(self, name: str):
        return getattr(self._target(), name)

    def __call__(self, *args, **kwargs):
        return self._target()(*args, **kwargs)


db: Any = _PackageAttrProxy("db")
upload_file_to_storage: Any = _PackageAttrProxy("upload_file_to_storage")


router = APIRouter(prefix="/events", tags=["events"])

EVENTS_COLLECTION = "events"
EVENT_SLUGS_COLLECTION = "event_slugs"
REGISTRATIONS_SUBCOLLECTION = "registrations"
FEEDBACK_SUBCOLLECTION = "feedback"
SPGS_COLLECTION = "spgs"
USERS_COLLECTION = "users"
CONTRIBUTIONS_COLLECTION = "contributions"
IDEAS_COLLECTION = "ideas"



# --- Helpers ---


def _get_event_doc_or_404(id_or_slug: str) -> firestore.DocumentSnapshot:
    """Retrieve event doc by ID or slug."""
    doc_ref = db.collection(EVENTS_COLLECTION).document(id_or_slug)
    doc = doc_ref.get()
    if doc.exists:
        return doc

    # Try matching by slug
    slug_docs = list(
        db.collection(EVENTS_COLLECTION).where("slug", "==", id_or_slug).get()
    )
    if slug_docs:
        active_docs = [
            d
            for d in slug_docs
            if (d.to_dict() or {}).get("status")
            not in {EventStatus.DRAFT.value, EventStatus.ARCHIVED.value}
        ]
        return active_docs[0] if active_docs else slug_docs[0]

    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=f"Event '{id_or_slug}' not found",
    )


def _doc_to_event_document(doc: firestore.DocumentSnapshot) -> EventDocument:
    data = doc.to_dict() or {}
    data["id"] = doc.id
    return EventDocument.model_validate(data)


def _doc_to_event_summary(doc: firestore.DocumentSnapshot) -> EventSummary:
    data = doc.to_dict() or {}
    data["id"] = doc.id
    return EventSummary.model_validate(data)


_EVENTS_CACHE_TTL_SECONDS = 20.0
_events_summary_cache: Dict[str, Any] = {"timestamp": 0.0, "db_id": None, "items": []}


def invalidate_events_cache() -> None:
    _events_summary_cache["timestamp"] = 0.0


def _get_all_event_summaries() -> List[EventSummary]:
    now = time.time()
    # Resolve proxy target so test monkeypatches of events.db produce a distinct db_id.
    current_db_id = id(db._target()) if isinstance(db, _PackageAttrProxy) else id(db)
    if (
        _events_summary_cache["db_id"] == current_db_id
        and now - _events_summary_cache["timestamp"] < _EVENTS_CACHE_TTL_SECONDS
    ):
        return _events_summary_cache["items"]

    items = [_doc_to_event_summary(d) for d in db.collection(EVENTS_COLLECTION).stream()]
    _events_summary_cache["timestamp"] = now
    _events_summary_cache["db_id"] = current_db_id
    _events_summary_cache["items"] = items
    return items


def _parse_utc(value: str) -> datetime:
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Event timestamps must include a timezone.",
        )
    return parsed.astimezone(timezone.utc)


try:
    from google.cloud.firestore_v1.base_query import FieldFilter
except Exception:
    FieldFilter = None

def _active_registration(data: Dict[str, Any]) -> bool:
    return data.get("status") != RegistrationStatus.CANCELLED.value


def _registrations_for_user(
    regs_ref: Any, user_uid: str, transaction: Any = None
) -> List[Any]:
    """Return every registration involving a user, including legacy duplicates."""
    by_id = {}
    try:
        if FieldFilter is not None:
            queries = (
                regs_ref.where(filter=FieldFilter("user_id", "==", user_uid)),
                regs_ref.where(filter=FieldFilter("member_uids", "array_contains", user_uid)),
            )
        else:
            queries = (
                regs_ref.where("user_id", "==", user_uid),
                regs_ref.where("member_uids", "array_contains", user_uid),
            )
    except Exception:
        queries = (
            regs_ref.where("user_id", "==", user_uid),
            regs_ref.where("member_uids", "array_contains", user_uid),
        )
    for query in queries:
        docs = transaction.get(query) if transaction is not None else query.stream()
        for doc in docs:
            by_id[doc.id] = doc
    return list(by_id.values())


def _user_own_registrations(
    regs_ref: Any, user_uid: str, transaction: Any = None
) -> List[Any]:
    """Return registration document(s) directly owned by user_uid (by doc.id or user_id), excluding co-member docs."""
    by_id = {}
    try:
        direct_doc = regs_ref.document(user_uid).get(transaction=transaction) if transaction is not None else regs_ref.document(user_uid).get()
        if direct_doc.exists:
            by_id[direct_doc.id] = direct_doc
    except Exception:
        pass

    try:
        if FieldFilter is not None:
            q = regs_ref.where(filter=FieldFilter("user_id", "==", user_uid))
        else:
            q = regs_ref.where("user_id", "==", user_uid)
    except Exception:
        q = regs_ref.where("user_id", "==", user_uid)

    try:
        docs = transaction.get(q) if transaction is not None else q.stream()
        for doc in docs:
            by_id[doc.id] = doc
    except Exception:
        pass

    if not by_id:
        for doc in _registrations_for_user(regs_ref, user_uid, transaction=transaction):
            by_id[doc.id] = doc
    return list(by_id.values())


def _slug_ref(slug: str):
    slug_id = hashlib.sha256(slug.encode("utf-8")).hexdigest()
    return db.collection(EVENT_SLUGS_COLLECTION).document(slug_id)


class SlugConflictError(Exception):
    pass


def _claim_event_slug(transaction: Any, slug: str, event_id: str) -> None:
    reservation_ref = _slug_ref(slug)
    reservation = reservation_ref.get(transaction=transaction)
    if reservation.exists and (reservation.to_dict() or {}).get("event_id") != event_id:
        raise SlugConflictError(slug)

    legacy_matches = list(
        transaction.get(db.collection(EVENTS_COLLECTION).where("slug", "==", slug))
    )
    if any(match.id != event_id for match in legacy_matches):
        raise SlugConflictError(slug)

    transaction.set(
        reservation_ref,
        {"slug": slug, "event_id": event_id, "updated_at": now_iso()},
    )


def _profile_tracks(profile: Dict[str, Any]) -> set[str]:
    explicit = profile.get("tracks") or profile.get("track") or []
    if isinstance(explicit, str):
        explicit = [explicit]
    tracks = {str(item) for item in explicit}
    points = profile.get("points") or {}
    tracks.update(
        track
        for track in ("kaggle", "product", "research", "misc")
        if int(points.get(track, 0) or 0) > 0
    )
    return tracks


def _check_member_eligibility(
    event: EventDocument, user_uid: str, profile: Dict[str, Any]
) -> None:
    eligibility = event.eligibility
    if not profile:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Student profile not found.",
        )
    if eligibility.access_scope.value == "members_only" and not profile.get(
        "is_member", False
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This event is open to verified club members only.",
        )
    legacy_default_years = {1, 2, 3, 4}
    batch_year = profile.get("batch_year")
    if any(year >= 2000 for year in eligibility.allowed_years):
        batch_year = resolve_batch_year(batch_year, profile.get("email") or "")
    allowed_years = set(eligibility.allowed_years)
    if allowed_years == legacy_default_years:
        # Existing events used 1–4 as the default before profiles stored
        # graduation years. Keep those events open to the confirmed batches.
        allowed_years.update(current_graduation_batches())
    years_restricted = (
        bool(eligibility.allowed_years)
        and set(eligibility.allowed_years) != legacy_default_years
    )
    if (
        batch_year is not None
        and allowed_years
        and batch_year not in allowed_years
    ) or (batch_year is None and years_restricted):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not in an eligible graduation batch for this event.",
        )
    allowed_tiers = set(eligibility.allowed_tiers)
    if (
        allowed_tiers
        and "all" not in allowed_tiers
        and profile.get("tier", "beginner") not in allowed_tiers
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not in an eligible member tier for this event.",
        )
    allowed_tracks = set(eligibility.allowed_tracks)
    if (
        allowed_tracks
        and "all" not in allowed_tracks
        and not (_profile_tracks(profile) & allowed_tracks)
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not active in an eligible track for this event.",
        )


def _spg_track(event_track: str) -> str:
    return (
        event_track if event_track in {"research", "product", "kaggle"} else "general"
    )


def _contribution_track(track: str) -> ContributionTrack:
    return (
        ContributionTrack(track)
        if track in {"research", "product", "kaggle", "misc"}
        else ContributionTrack.MISC
    )


def _hydrate_single_registration_profiles(r_dict: Dict[str, Any]) -> Dict[str, Any]:
    uid = r_dict.get("user_id") or ""
    member_uids = r_dict.get("member_uids") or ([uid] if uid else [])
    target_uids = list({uid, *member_uids} - {""})

    profiles: Dict[str, Any] = {}
    if target_uids:
        try:
            refs = [db.collection(USERS_COLLECTION).document(u) for u in target_uids]
            snaps = db.get_all(refs)
            for snap in snaps:
                if snap.exists:
                    udata = snap.to_dict() or {}
                    u = snap.id
                    profiles[u] = {
                        "id": u,
                        "full_name": udata.get("full_name") or "Club Member",
                        "email": udata.get("email") or "",
                        "avatar_url": udata.get("avatar_url"),
                        "batch_year": udata.get("batch_year"),
                        "tier": udata.get("tier") or "beginner",
                        "role_label": udata.get("role_label"),
                        "bio": udata.get("bio"),
                        "points": (udata.get("points") or {}).get("total", 0),
                    }
        except Exception:
            pass

        for u in target_uids:
            if u not in profiles:
                try:
                    snap = db.collection(USERS_COLLECTION).document(u).get()
                    if snap.exists:
                        udata = snap.to_dict() or {}
                        profiles[u] = {
                            "id": u,
                            "full_name": udata.get("full_name") or "Club Member",
                            "email": udata.get("email") or "",
                            "avatar_url": udata.get("avatar_url"),
                            "batch_year": udata.get("batch_year"),
                            "tier": udata.get("tier") or "beginner",
                            "role_label": udata.get("role_label"),
                            "bio": udata.get("bio"),
                            "points": (udata.get("points") or {}).get("total", 0),
                        }
                    else:
                        matches = list(db.collection(USERS_COLLECTION).where("email", "==", u).limit(1).stream())
                        if not matches:
                            matches = list(db.collection(USERS_COLLECTION).where("firebase_uid", "==", u).limit(1).stream())
                        if matches:
                            udata = matches[0].to_dict() or {}
                            profiles[u] = {
                                "id": u,
                                "full_name": udata.get("full_name") or "Club Member",
                                "email": udata.get("email") or "",
                                "avatar_url": udata.get("avatar_url"),
                                "batch_year": udata.get("batch_year"),
                                "tier": udata.get("tier") or "beginner",
                                "role_label": udata.get("role_label"),
                                "bio": udata.get("bio"),
                                "points": (udata.get("points") or {}).get("total", 0),
                            }
                except Exception:
                    pass

    r_dict["user_profile"] = profiles.get(uid)
    r_dict["member_profiles"] = [
        profiles.get(m, {"id": m, "full_name": profiles.get(m, {}).get("full_name") or m})
        for m in member_uids
        if m
    ]
    return r_dict


def _validate_learning_resource_ids(resource_ids: List[str]) -> None:
    """Ensure event links point at resources that exist in the shared pool."""
    for resource_id in resource_ids:
        if not db.collection("learning_resources").document(resource_id).get().exists:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Learning resource '{resource_id}' does not exist.",
            )


def _event_spg_data(
    event: EventDocument,
    event_id: str,
    user_uid: str,
    member_uids: List[str],
    team_name: Optional[str],
) -> tuple[str, Dict[str, Any]]:
    safe_slug = slugify(event.slug or event_id or "event")[:30]
    spg_id = f"spg_{safe_slug}_{uuid.uuid4().hex[:12]}"
    now = now_iso()
    return spg_id, {
        "name": (team_name or f"Event Team - {user_uid[:6]}")[:200],
        "description": f"Event-specific SPG for {event.title}",
        "type": "event",
        "track": _spg_track(event.track),
        "visibility": "public",
        "status": "active",
        "lead_id": user_uid,
        "member_ids": member_uids,
        "created_by": user_uid,
        "created_at": now,
        "updated_at": now,
        "source_ticket_id": None,
        "event_id": event_id,
        "is_event_derived": True,
    }


def run_event_transaction(work):
    transaction = db.transaction()
    return firestore.transactional(work)(transaction)



def _check_matrix_access(
    event_data: Dict[str, Any],
    current_user: Optional[Dict[str, Any]],
    require_edit: bool = False,
) -> bool:
    is_admin = is_admin_user(current_user)
    if is_admin:
        return True
    if event_data.get("status") in {EventStatus.DRAFT.value, EventStatus.ARCHIVED.value}:
        return False
    if not current_user:
        return bool(event_data.get("matrix_is_public") and not require_edit)
    uid = get_user_uid(current_user)
    is_volunteer = bool(uid and uid in (event_data.get("matrix_access_uids") or []))
    if is_volunteer:
        return True
    if not require_edit and event_data.get("matrix_is_public"):
        return True
    return False



def _sync_user_points(db_client: Any, user_id: str) -> None:
    """Rebuild cached users.points projection for user_id after merit awards."""
    try:
        user_ref = db_client.collection(USERS_COLLECTION).document(user_id)
        if not getattr(user_ref.get(), "exists", False):
            return
        valid_tracks = ("research", "product", "kaggle", "misc")
        totals = {"total": 0, "research": 0, "product": 0, "kaggle": 0, "misc": 0}
        documents = (
            db_client.collection(CONTRIBUTIONS_COLLECTION)
            .where("user_id", "==", user_id)
            .where("status", "==", "approved")
            .stream()
        )
        for document in documents:
            data = document.to_dict() or {}
            points = data.get("points")
            if not isinstance(points, int):
                continue
            track = data.get("track") if data.get("track") in valid_tracks else "misc"
            totals["total"] += points
            totals[track] += points

        user_ref.update({"points": totals, "updated_at": now_iso()})
    except Exception:
        pass



def _sanitize_csv_cell(value: Any) -> str:
    """Escape leading formula symbols to protect against CSV formula injection."""
    if value is None:
        return ""
    if isinstance(value, (dict, list)):
        import json
        s = json.dumps(value)
    else:
        s = str(value)
    if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + s
    return s





_default_run_event_transaction = run_event_transaction
run_event_transaction: Any = _PackageAttrProxy("run_event_transaction")

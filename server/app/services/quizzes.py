"""Weekly Quiz business rules, grading, event sync, merit awards, and Discord announcements."""

from __future__ import annotations

import csv
import hashlib
import io
import json
import logging
import random
import re
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Dict, List, Literal, Optional, Tuple

from app.schemas.contributions import (
    AdminAwardUser,
    ContributionCategory,
    ContributionTrack,
)
from app.schemas.events import (
    AccessScope,
    EventEligibility,
    EventFormat,
    EventParticipationConfig,
    EventResources,
    EventSchedule,
    EventStats,
    EventStatus,
    EventTrack,
    ParticipationMode,
    PointsRewardConfig,
    VenueInfo,
)
from app.schemas.quizzes import (
    AdminQuizDetail,
    AdminQuizSummary,
    QuizAnalyticsResponse,
    QuizAttemptStatus,
    QuizAttemptSummary,
    QuizCreate,
    QuizDetailResponse,
    QuizParticipantResult,
    QuizProgressResponse,
    QuizQuestionAdmin,
    QuizQuestionInput,
    QuizQuestionPublic,
    QuizQuestionReview,
    QuizQuestionStat,
    QuizRevealPolicy,
    QuizStartResponse,
    QuizStatus,
    QuizSubmitResponse,
    QuizSummary,
    QuizUpdate,
)
from app.services.config import get_settings
from app.services.contributions import (
    award_user,
    run_in_transaction,
    sync_user_points,
    user_exists,
)

QUIZZES_COLLECTION = "quizzes"
QUIZ_ATTEMPTS_COLLECTION = "quiz_attempts"
EVENTS_COLLECTION = "events"
EVENT_SLUGS_COLLECTION = "event_slugs"
USERS_COLLECTION = "users"

TIMER_GRACE_SECONDS = 30

logger = logging.getLogger(__name__)


class QuizError(Exception):
    """Business rule failure carrying the HTTP status code for the API layer."""

    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _parse_iso(value: Any) -> datetime:
    if isinstance(value, datetime):
        return value.astimezone(timezone.utc) if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, str):
        cleaned = value.strip()
        if cleaned.endswith("Z"):
            cleaned = cleaned[:-1] + "+00:00"
        parsed = datetime.fromisoformat(cleaned)
        return parsed.astimezone(timezone.utc) if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    raise QuizError(500, "Quiz timestamp is malformed")


def _slugify(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug[:80] or "weekly-quiz"


def compute_quiz_phase(
    quiz: Dict[str, Any], now: Optional[datetime] = None
) -> Literal["draft", "upcoming", "live", "ended", "archived"]:
    status = quiz.get("status", QuizStatus.DRAFT.value)
    if status == QuizStatus.DRAFT.value:
        return "draft"
    if status == QuizStatus.ARCHIVED.value:
        return "archived"
    current = now or utcnow()
    starts_at = _parse_iso(quiz["starts_at"])
    ends_at = _parse_iso(quiz["ends_at"])
    if current < starts_at:
        return "upcoming"
    if current <= ends_at:
        return "live"
    return "ended"


def _normalize_questions(questions: List[QuizQuestionInput]) -> List[Dict[str, Any]]:
    normalized: List[Dict[str, Any]] = []
    used_ids: set[str] = set()
    for idx, q in enumerate(questions, start=1):
        qid = (q.id or f"q_{idx}").strip()
        while qid in used_ids:
            qid = f"q_{idx}_{uuid.uuid4().hex[:4]}"
        used_ids.add(qid)
        normalized.append(
            {
                "id": qid,
                "prompt": q.prompt,
                "options": list(q.options),
                "correct_option_index": q.correct_option_index,
                "explanation": q.explanation,
            }
        )
    return normalized


def next_week_number(db: Any) -> int:
    """Return max existing week_number + 1 (starting at 1)."""
    highest = 0
    for snap in db.collection(QUIZZES_COLLECTION).stream():
        data = snap.to_dict() or {}
        week = data.get("week_number")
        if isinstance(week, int) and week > highest:
            highest = week
    return highest + 1


def parse_bulk_questions(fmt: Literal["json", "csv"], content: str) -> List[QuizQuestionInput]:
    """Parse bulk-uploaded JSON or CSV into validated QuizQuestionInput records."""
    questions: List[QuizQuestionInput] = []

    if fmt == "json":
        try:
            raw = json.loads(content)
        except json.JSONDecodeError as exc:
            raise QuizError(400, f"Invalid JSON: {exc.msg}") from exc

        if isinstance(raw, dict) and isinstance(raw.get("questions"), list):
            raw = raw["questions"]
        if not isinstance(raw, list) or not raw:
            raise QuizError(400, "JSON must be a non-empty array of question objects")
        if len(raw) > 50:
            raise QuizError(400, "A quiz can have at most 50 questions")

        for idx, item in enumerate(raw, start=1):
            if not isinstance(item, dict):
                raise QuizError(400, f"Question #{idx} must be a JSON object")
            prompt = item.get("prompt") or item.get("question")
            options = item.get("options")
            correct = item.get("correct_option_index")
            if correct is None:
                correct = item.get("correct_index", item.get("answer"))
            if isinstance(correct, str):
                correct = _parse_option_index(correct, options if isinstance(options, list) else [])
            try:
                questions.append(
                    QuizQuestionInput(
                        id=item.get("id"),
                        prompt=prompt,
                        options=options,
                        correct_option_index=correct,
                        explanation=item.get("explanation"),
                    )
                )
            except Exception as exc:
                raise QuizError(400, f"Question #{idx}: {exc}") from exc
        return questions

    # CSV parsing
    reader = csv.DictReader(io.StringIO(content.strip()))
    if not reader.fieldnames:
        raise QuizError(400, "CSV is empty or missing a header row")

    for idx, row in enumerate(reader, start=1):
        if idx > 50:
            raise QuizError(400, "A quiz can have at most 50 questions")
        norm = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items()}
        prompt = norm.get("prompt") or norm.get("question") or ""
        options = [
            norm.get(key, "")
            for key in ("option_a", "option_b", "option_c", "option_d", "option_e", "option_f")
            if norm.get(key, "")
        ]
        if not options:
            options = [
                norm.get(key, "")
                for key in ("a", "b", "c", "d", "e", "f")
                if norm.get(key, "")
            ]
        correct_raw = (
            norm.get("correct_option_index")
            or norm.get("correct")
            or norm.get("answer")
            or ""
        )
        correct_idx = _parse_option_index(correct_raw, options)
        explanation = norm.get("explanation") or None
        try:
            questions.append(
                QuizQuestionInput(
                    prompt=prompt,
                    options=options,
                    correct_option_index=correct_idx,
                    explanation=explanation,
                )
            )
        except Exception as exc:
            raise QuizError(400, f"CSV row #{idx}: {exc}") from exc

    if not questions:
        raise QuizError(400, "CSV contained no question rows")
    return questions


def _parse_option_index(raw: Any, options: List[str]) -> int:
    if isinstance(raw, int):
        return raw
    text = str(raw or "").strip()
    if not text:
        raise QuizError(400, "Missing correct answer index (use 0-3 or A-D)")
    if text.isdigit():
        return int(text)
    upper = text.upper()
    if len(upper) == 1 and "A" <= upper <= "F":
        return ord(upper) - ord("A")
    # Match exact option text as a convenience fallback
    for i, opt in enumerate(options):
        if opt.strip().lower() == text.lower():
            return i
    raise QuizError(400, f"Unrecognized correct answer value: {text!r}")


def _linked_event_status(quiz_status: str, admin_only: bool = False) -> str:
    if admin_only:
        return EventStatus.DRAFT.value
    if quiz_status == QuizStatus.SCHEDULED.value:
        return EventStatus.PUBLISHED.value
    if quiz_status == QuizStatus.ARCHIVED.value:
        return EventStatus.ARCHIVED.value
    return EventStatus.DRAFT.value


def _sync_linked_event(
    db: Any, quiz_doc: Dict[str, Any], admin_id: str, now_iso: str
) -> str:
    """Create or update the linked club Event for a weekly quiz."""
    quiz_id = quiz_doc["id"]
    event_id = quiz_doc.get("event_id") or f"evt_quiz_{quiz_id.removeprefix('quiz_')}"
    week_num = quiz_doc["week_number"]
    topic = quiz_doc["topic"]
    title = f"Week {week_num} Quiz: {topic}"
    slug = _slugify(f"week-{week_num}-quiz-{quiz_id.removeprefix('quiz_')[:6]}")

    description = (
        quiz_doc.get("description")
        or f"Weekly {len(quiz_doc.get('questions') or [])}-question quiz on {topic}. "
        f"Earn {quiz_doc.get('points_per_question', 1)} merit point per correct answer!"
    )

    event_ref = db.collection(EVENTS_COLLECTION).document(event_id)
    existing = event_ref.get()
    created_at = (
        (existing.to_dict() or {}).get("created_at", now_iso)
        if getattr(existing, "exists", False)
        else now_iso
    )

    event_payload: Dict[str, Any] = {
        "id": event_id,
        "slug": slug,
        "title": title,
        "description": description,
        "detailed_info": description,
        "event_type": "Weekly Quiz",
        "track": EventTrack.MISC.value,
        "format": EventFormat.ONLINE.value,
        "venue_info": VenueInfo(venue_name="Reinforce Dashboard").model_dump(),
        "schedule": EventSchedule(
            start_time=quiz_doc["starts_at"],
            end_time=quiz_doc["ends_at"],
        ).model_dump(),
        "eligibility": EventEligibility(
            access_scope=AccessScope.OPEN_TO_ALL,
        ).model_dump(),
        "participation": EventParticipationConfig(
            mode=ParticipationMode.SOLO,
            min_team_size=1,
            max_team_size=1,
        ).model_dump(),
        "points_reward": PointsRewardConfig(
            attendance_points=0,
            track="general",
        ).model_dump(),
        "quiz_id": quiz_id,
        "status": _linked_event_status(quiz_doc["status"], bool(quiz_doc.get("admin_only", False))),
        "created_by": admin_id,
        "created_at": created_at,
        "updated_at": now_iso,
    }

    if getattr(existing, "exists", False):
        event_ref.set(event_payload, merge=True)
    else:
        event_payload["stats"] = EventStats().model_dump()
        event_payload["resources"] = EventResources().model_dump()
        event_ref.set(event_payload)

    # Reserve slug best-effort so slug lookups match Event conventions
    slug_hash = hashlib.sha256(slug.encode("utf-8")).hexdigest()
    try:
        db.collection(EVENT_SLUGS_COLLECTION).document(slug_hash).set(
            {"slug": slug, "event_id": event_id, "updated_at": now_iso}
        )
    except Exception:
        pass

    return event_id


def _attempt_summary(data: Dict[str, Any]) -> QuizAttemptSummary:
    return QuizAttemptSummary(
        id=data["id"],
        quiz_id=data["quiz_id"],
        user_id=data["user_id"],
        status=QuizAttemptStatus(data["status"]),
        score=data.get("score"),
        max_score=int(data.get("max_score", 0)),
        points_awarded=int(data.get("points_awarded", 0)),
        contribution_id=data.get("contribution_id"),
        started_at=data["started_at"],
        expires_at=data.get("expires_at"),
        submitted_at=data.get("submitted_at"),
    )


def _answers_revealed(
    quiz: Dict[str, Any], attempt: Optional[Dict[str, Any]], now: datetime
) -> bool:
    if not attempt or attempt.get("status") != QuizAttemptStatus.SUBMITTED.value:
        return False
    policy = quiz.get("reveal_answers", QuizRevealPolicy.ON_SUBMIT.value)
    if policy == QuizRevealPolicy.ON_SUBMIT.value:
        return True
    # Align answer-key reveal strictly after the submission grace window closes
    return now > _parse_iso(quiz["ends_at"]) + timedelta(seconds=TIMER_GRACE_SECONDS)


def _ordered_questions(
    quiz: Dict[str, Any], attempt: Optional[Dict[str, Any]]
) -> List[Dict[str, Any]]:
    questions: List[Dict[str, Any]] = list(quiz.get("questions") or [])
    if attempt and attempt.get("question_order"):
        by_id = {q["id"]: q for q in questions}
        ordered = [by_id[qid] for qid in attempt["question_order"] if qid in by_id]
        # Append any questions not present in saved order (defensive)
        seen = {q["id"] for q in ordered}
        ordered.extend(q for q in questions if q["id"] not in seen)
        return ordered
    return questions


def _build_review(
    quiz: Dict[str, Any], attempt: Dict[str, Any]
) -> List[QuizQuestionReview]:
    answers = attempt.get("answers") or {}
    review: List[QuizQuestionReview] = []
    for q in _ordered_questions(quiz, attempt):
        selected = answers.get(q["id"])
        correct_idx = q["correct_option_index"]
        review.append(
            QuizQuestionReview(
                id=q["id"],
                prompt=q["prompt"],
                options=list(q["options"]),
                correct_option_index=correct_idx,
                explanation=q.get("explanation"),
                selected_option_index=selected,
                is_correct=(selected == correct_idx) if selected is not None else False,
            )
        )
    return review


def _to_quiz_summary(
    quiz: Dict[str, Any],
    attempt: Optional[Dict[str, Any]] = None,
    now: Optional[datetime] = None,
) -> QuizSummary:
    current = now or utcnow()
    questions = quiz.get("questions") or []
    ppq = int(quiz.get("points_per_question", 1))
    return QuizSummary(
        id=quiz["id"],
        week_number=int(quiz["week_number"]),
        title=quiz["title"],
        topic=quiz["topic"],
        description=quiz.get("description"),
        event_id=quiz.get("event_id"),
        starts_at=quiz["starts_at"],
        ends_at=quiz["ends_at"],
        status=QuizStatus(quiz["status"]),
        phase=compute_quiz_phase(quiz, current),
        points_per_question=ppq,
        question_count=len(questions),
        max_points=len(questions) * ppq,
        time_limit_minutes=quiz.get("time_limit_minutes"),
        reveal_answers=QuizRevealPolicy(
            quiz.get("reveal_answers", QuizRevealPolicy.ON_SUBMIT.value)
        ),
        shuffle_questions=bool(quiz.get("shuffle_questions", True)),
        admin_only=bool(quiz.get("admin_only", False)),
        announced_at=quiz.get("announced_at"),
        my_attempt=_attempt_summary(attempt) if attempt else None,
    )


def create_quiz(
    db: Any,
    *,
    payload: QuizCreate,
    admin_id: str,
    now: Optional[datetime] = None,
) -> AdminQuizDetail:
    current = now or utcnow()
    now_iso = current.isoformat()
    week_num = payload.week_number or next_week_number(db)
    title = payload.title or f"Week {week_num} Quiz"
    quiz_id = f"quiz_{uuid.uuid4().hex[:12]}"
    normalized_questions = _normalize_questions(payload.questions)

    quiz_doc: Dict[str, Any] = {
        "id": quiz_id,
        "week_number": week_num,
        "title": title,
        "topic": payload.topic,
        "description": payload.description,
        "event_id": None,
        "starts_at": payload.starts_at.astimezone(timezone.utc).isoformat(),
        "ends_at": payload.ends_at.astimezone(timezone.utc).isoformat(),
        "status": payload.status.value,
        "points_per_question": payload.points_per_question,
        "time_limit_minutes": payload.time_limit_minutes,
        "reveal_answers": payload.reveal_answers.value,
        "shuffle_questions": payload.shuffle_questions,
        "admin_only": payload.admin_only,
        "questions": normalized_questions,
        "announced_at": None,
        "created_by": admin_id,
        "created_at": now_iso,
        "updated_at": now_iso,
    }

    event_id = _sync_linked_event(db, quiz_doc, admin_id, now_iso)
    quiz_doc["event_id"] = event_id
    db.collection(QUIZZES_COLLECTION).document(quiz_id).set(quiz_doc)

    # If the quiz is scheduled, public (not admin_only), and already live right now, announce immediately
    if compute_quiz_phase(quiz_doc, current) == "live" and not quiz_doc.get("admin_only", False):
        try:
            announced_at = announce_quiz_to_discord(db, quiz_id, now=current)
            if announced_at:
                quiz_doc["announced_at"] = announced_at
        except Exception as exc:
            logger.warning("Immediate Discord announcement failed for %s: %s", quiz_id, exc)

    return _to_admin_detail(quiz_doc, attempts=[], now=current)


def _load_quiz(db: Any, quiz_id: str) -> Dict[str, Any]:
    snap = db.collection(QUIZZES_COLLECTION).document(quiz_id).get()
    if not getattr(snap, "exists", False):
        raise QuizError(404, "Quiz not found")
    data = snap.to_dict() or {}
    data.setdefault("id", quiz_id)
    return data


def _quiz_attempts(db: Any, quiz_id: str) -> List[Dict[str, Any]]:
    docs = (
        db.collection(QUIZ_ATTEMPTS_COLLECTION)
        .where("quiz_id", "==", quiz_id)
        .stream()
    )
    results: List[Dict[str, Any]] = []
    for snap in docs:
        data = snap.to_dict() or {}
        data.setdefault("id", snap.id)
        results.append(data)
    return results


def _to_admin_summary(
    quiz: Dict[str, Any],
    attempts: List[Dict[str, Any]],
    now: Optional[datetime] = None,
) -> AdminQuizSummary:
    base = _to_quiz_summary(quiz, attempt=None, now=now)
    submitted = [a for a in attempts if a.get("status") == QuizAttemptStatus.SUBMITTED.value]
    scores = [int(a["score"]) for a in submitted if isinstance(a.get("score"), int)]
    avg = round(sum(scores) / len(scores), 2) if scores else None
    return AdminQuizSummary(
        **base.model_dump(),
        attempt_count=len(attempts),
        submitted_count=len(submitted),
        average_score=avg,
        created_by=quiz.get("created_by"),
        created_at=quiz.get("created_at"),
        updated_at=quiz.get("updated_at"),
    )


def _to_admin_detail(
    quiz: Dict[str, Any],
    attempts: List[Dict[str, Any]],
    now: Optional[datetime] = None,
) -> AdminQuizDetail:
    summary = _to_admin_summary(quiz, attempts, now=now)
    questions = [QuizQuestionAdmin(**q) for q in (quiz.get("questions") or [])]
    return AdminQuizDetail(**summary.model_dump(), questions=questions)


def update_quiz(
    db: Any,
    *,
    quiz_id: str,
    payload: QuizUpdate,
    admin_id: str,
    now: Optional[datetime] = None,
) -> AdminQuizDetail:
    current = now or utcnow()
    now_iso = current.isoformat()
    quiz_doc = _load_quiz(db, quiz_id)
    attempts = _quiz_attempts(db, quiz_id)

    has_attempts = len(attempts) > 0
    if has_attempts and (
        payload.questions is not None or payload.points_per_question is not None
    ):
        raise QuizError(
            409,
            "Cannot modify questions or points per question after students have started the quiz.",
        )

    updated = dict(quiz_doc)
    if payload.week_number is not None:
        updated["week_number"] = payload.week_number
    if payload.title is not None:
        updated["title"] = payload.title
    if payload.topic is not None:
        updated["topic"] = payload.topic
    if payload.description is not None:
        updated["description"] = payload.description
    if payload.starts_at is not None:
        updated["starts_at"] = payload.starts_at.astimezone(timezone.utc).isoformat()
    if payload.ends_at is not None:
        updated["ends_at"] = payload.ends_at.astimezone(timezone.utc).isoformat()
    if payload.status is not None:
        updated["status"] = payload.status.value
    if payload.points_per_question is not None:
        updated["points_per_question"] = payload.points_per_question
    if payload.clear_time_limit:
        updated["time_limit_minutes"] = None
    elif payload.time_limit_minutes is not None:
        updated["time_limit_minutes"] = payload.time_limit_minutes
    if payload.reveal_answers is not None:
        updated["reveal_answers"] = payload.reveal_answers.value
    if payload.shuffle_questions is not None:
        updated["shuffle_questions"] = payload.shuffle_questions
    if payload.admin_only is not None:
        updated["admin_only"] = payload.admin_only
    if payload.questions is not None:
        updated["questions"] = _normalize_questions(payload.questions)

    if _parse_iso(updated["ends_at"]) <= _parse_iso(updated["starts_at"]):
        raise QuizError(400, "ends_at must be after starts_at")
    if (
        updated["status"] == QuizStatus.SCHEDULED.value
        and len(updated.get("questions") or []) == 0
    ):
        raise QuizError(400, "A scheduled quiz must contain at least one question")

    updated["updated_at"] = now_iso
    event_id = _sync_linked_event(db, updated, admin_id, now_iso)
    updated["event_id"] = event_id

    db.collection(QUIZZES_COLLECTION).document(quiz_id).set(updated)

    if (
        compute_quiz_phase(updated, current) == "live"
        and not updated.get("announced_at")
        and not updated.get("admin_only", False)
    ):
        try:
            announced_at = announce_quiz_to_discord(db, quiz_id, now=current)
            if announced_at:
                updated["announced_at"] = announced_at
        except Exception as exc:
            logger.warning("Discord announcement failed on update for %s: %s", quiz_id, exc)

    return _to_admin_detail(updated, attempts=attempts, now=current)


def delete_quiz(
    db: Any, *, quiz_id: str, now: Optional[datetime] = None
) -> Dict[str, Any]:
    current = now or utcnow()
    now_iso = current.isoformat()
    quiz_doc = _load_quiz(db, quiz_id)
    attempts = _quiz_attempts(db, quiz_id)

    event_id = quiz_doc.get("event_id")
    if attempts:
        # Preserve graded history by archiving instead of hard-deleting
        quiz_doc["status"] = QuizStatus.ARCHIVED.value
        quiz_doc["updated_at"] = now_iso
        db.collection(QUIZZES_COLLECTION).document(quiz_id).set(quiz_doc)
        if event_id:
            db.collection(EVENTS_COLLECTION).document(event_id).set(
                {"status": EventStatus.ARCHIVED.value, "updated_at": now_iso},
                merge=True,
            )
        return {"deleted": False, "archived": True, "quiz_id": quiz_id}

    db.collection(QUIZZES_COLLECTION).document(quiz_id).delete()
    if event_id:
        try:
            db.collection(EVENTS_COLLECTION).document(event_id).delete()
        except Exception:
            pass
    return {"deleted": True, "archived": False, "quiz_id": quiz_id}


def list_quizzes_for_user(
    db: Any,
    *,
    user_id: str,
    is_admin: bool = False,
    now: Optional[datetime] = None,
    runner: Optional[Callable[[Any, Callable[[Any], Any]], Any]] = None,
) -> List[QuizSummary]:
    current = now or utcnow()
    attempts_by_quiz: Dict[str, Dict[str, Any]] = {}
    for snap in (
        db.collection(QUIZ_ATTEMPTS_COLLECTION)
        .where("user_id", "==", user_id)
        .stream()
    ):
        data = snap.to_dict() or {}
        if data.get("quiz_id"):
            data.setdefault("id", snap.id)
            attempts_by_quiz[data["quiz_id"]] = data

    summaries: List[QuizSummary] = []
    for snap in db.collection(QUIZZES_COLLECTION).stream():
        data = snap.to_dict() or {}
        data.setdefault("id", snap.id)
        if data.get("status") != QuizStatus.SCHEDULED.value:
            continue
        if data.get("admin_only", False) and not is_admin:
            continue
        attempt = attempts_by_quiz.get(data["id"])
        if attempt is not None:
            attempt_ref = db.collection(QUIZ_ATTEMPTS_COLLECTION).document(attempt["id"])
            attempt = _finalize_expired_attempt_if_needed(
                db,
                quiz_doc=data,
                attempt_ref=attempt_ref,
                attempt=attempt,
                current=current,
                runner=runner,
            )
            attempt = _ensure_quiz_merit_awarded(
                db,
                quiz_doc=data,
                attempt_ref=attempt_ref,
                attempt=attempt,
                current=current,
                runner=runner,
            )
        summaries.append(_to_quiz_summary(data, attempt=attempt, now=current))

    # Sort: live first, then upcoming (soonest first), then ended (most recent week first)
    phase_rank = {"live": 0, "upcoming": 1, "ended": 2, "draft": 3, "archived": 4}
    summaries.sort(key=lambda q: (phase_rank.get(q.phase, 9), -q.week_number))
    return summaries


def list_quizzes_for_admin(
    db: Any, *, now: Optional[datetime] = None
) -> List[AdminQuizSummary]:
    current = now or utcnow()
    attempts_by_quiz: Dict[str, List[Dict[str, Any]]] = {}
    for snap in db.collection(QUIZ_ATTEMPTS_COLLECTION).stream():
        data = snap.to_dict() or {}
        qid = data.get("quiz_id")
        if qid:
            data.setdefault("id", snap.id)
            attempts_by_quiz.setdefault(qid, []).append(data)

    results: List[AdminQuizSummary] = []
    for snap in db.collection(QUIZZES_COLLECTION).stream():
        data = snap.to_dict() or {}
        data.setdefault("id", snap.id)
        results.append(
            _to_admin_summary(
                data, attempts=attempts_by_quiz.get(data["id"], []), now=current
            )
        )

    results.sort(key=lambda q: (-q.week_number, q.starts_at))
    return results


def get_quiz_for_admin(
    db: Any, *, quiz_id: str, now: Optional[datetime] = None
) -> AdminQuizDetail:
    quiz_doc = _load_quiz(db, quiz_id)
    attempts = _quiz_attempts(db, quiz_id)
    return _to_admin_detail(quiz_doc, attempts=attempts, now=now or utcnow())


def get_quiz_for_user(
    db: Any,
    *,
    quiz_id: str,
    user_id: str,
    is_admin: bool = False,
    now: Optional[datetime] = None,
    runner: Optional[Callable[[Any, Callable[[Any], Any]], Any]] = None,
) -> QuizDetailResponse:
    current = now or utcnow()
    quiz_doc = _load_quiz(db, quiz_id)
    if quiz_doc.get("status") != QuizStatus.SCHEDULED.value:
        raise QuizError(404, "Quiz not found")
    if quiz_doc.get("admin_only", False) and not is_admin:
        raise QuizError(404, "Quiz not found")

    attempt_id = f"{quiz_id}_{user_id}"
    attempt_ref = db.collection(QUIZ_ATTEMPTS_COLLECTION).document(attempt_id)
    attempt_snap = attempt_ref.get()
    attempt = attempt_snap.to_dict() if getattr(attempt_snap, "exists", False) else None
    if attempt is not None:
        attempt.setdefault("id", attempt_id)
        attempt = _finalize_expired_attempt_if_needed(
            db,
            quiz_doc=quiz_doc,
            attempt_ref=attempt_ref,
            attempt=attempt,
            current=current,
            runner=runner,
        )
        attempt = _ensure_quiz_merit_awarded(
            db,
            quiz_doc=quiz_doc,
            attempt_ref=attempt_ref,
            attempt=attempt,
            current=current,
            runner=runner,
        )

    summary = _to_quiz_summary(quiz_doc, attempt=attempt, now=current)
    revealed = _answers_revealed(quiz_doc, attempt, current)

    questions_public: List[QuizQuestionPublic] = []
    review: Optional[List[QuizQuestionReview]] = None
    saved_answers: Dict[str, int] = {}

    if attempt and attempt.get("status") == QuizAttemptStatus.IN_PROGRESS.value:
        questions_public = [
            QuizQuestionPublic(id=q["id"], prompt=q["prompt"], options=list(q["options"]))
            for q in _ordered_questions(quiz_doc, attempt)
        ]
        saved_answers = dict(attempt.get("answers") or {})
    elif revealed and attempt:
        review = _build_review(quiz_doc, attempt)

    return QuizDetailResponse(
        **summary.model_dump(),
        answers_revealed=revealed,
        questions=questions_public,
        review=review,
        saved_answers=saved_answers,
    )


def start_attempt(
    db: Any,
    *,
    quiz_id: str,
    user_id: str,
    is_admin: bool = False,
    now: Optional[datetime] = None,
    runner: Optional[Callable[[Any, Callable[[Any], Any]], Any]] = None,
) -> QuizStartResponse:
    current = now or utcnow()
    if not user_exists(db, user_id):
        raise QuizError(403, "Complete your dashboard profile before taking a quiz.")

    quiz_doc = _load_quiz(db, quiz_id)
    if quiz_doc.get("admin_only", False) and not is_admin:
        raise QuizError(404, "Quiz not available.")
    phase = compute_quiz_phase(quiz_doc, current)
    if phase == "upcoming":
        raise QuizError(400, "This quiz has not started yet.")
    if phase == "ended":
        raise QuizError(400, "This quiz has already ended.")
    if phase != "live":
        raise QuizError(404, "Quiz not available.")

    attempt_id = f"{quiz_id}_{user_id}"
    attempt_ref = db.collection(QUIZ_ATTEMPTS_COLLECTION).document(attempt_id)
    questions = list(quiz_doc.get("questions") or [])
    if not questions:
        raise QuizError(400, "This quiz has no questions yet.")

    def work(transaction: Any) -> Dict[str, Any]:
        snap = attempt_ref.get(transaction=transaction)
        if getattr(snap, "exists", False):
            existing = snap.to_dict() or {}
            existing.setdefault("id", attempt_id)
            if existing.get("status") == QuizAttemptStatus.SUBMITTED.value:
                raise QuizError(409, "You have already completed this quiz.")
            return existing

        order = [q["id"] for q in questions]
        if quiz_doc.get("shuffle_questions", True):
            random.shuffle(order)

        time_limit = quiz_doc.get("time_limit_minutes")
        ends_at = _parse_iso(quiz_doc["ends_at"])
        expires_at: Optional[str] = None
        if isinstance(time_limit, int) and time_limit > 0:
            timer_end = min(current + timedelta(minutes=time_limit), ends_at)
            expires_at = timer_end.isoformat()

        new_attempt: Dict[str, Any] = {
            "id": attempt_id,
            "quiz_id": quiz_id,
            "user_id": user_id,
            "status": QuizAttemptStatus.IN_PROGRESS.value,
            "question_order": order,
            "answers": {},
            "score": None,
            "max_score": len(questions),
            "points_awarded": 0,
            "contribution_id": None,
            "started_at": current.isoformat(),
            "expires_at": expires_at,
            "submitted_at": None,
        }
        transaction.set(attempt_ref, new_attempt)
        return new_attempt

    attempt = (runner or run_in_transaction)(db, work)
    # If a resumed in-progress attempt has already expired, finalize it now rather
    # than returning a dead timer to the client.
    if attempt.get("status") == QuizAttemptStatus.IN_PROGRESS.value and _is_attempt_expired(
        quiz_doc, attempt, current
    ):
        _finalize_expired_attempt_if_needed(
            db,
            quiz_doc=quiz_doc,
            attempt_ref=attempt_ref,
            attempt=attempt,
            current=current,
            runner=runner,
        )
        raise QuizError(409, "You have already completed this quiz.")

    ordered_public = [
        QuizQuestionPublic(id=q["id"], prompt=q["prompt"], options=list(q["options"]))
        for q in _ordered_questions(quiz_doc, attempt)
    ]
    return QuizStartResponse(
        attempt=_attempt_summary(attempt),
        questions=ordered_public,
        saved_answers=dict(attempt.get("answers") or {}),
    )


def _grade_answers(
    quiz_doc: Dict[str, Any], raw_answers: Dict[str, Any]
) -> Tuple[Dict[str, int], int, int]:
    questions = list(quiz_doc.get("questions") or [])
    by_id = {q["id"]: q for q in questions}
    sanitized: Dict[str, int] = {}
    for qid, choice in (raw_answers or {}).items():
        if qid not in by_id:
            continue
        if isinstance(choice, int) and 0 <= choice < len(by_id[qid]["options"]):
            sanitized[qid] = choice
    score = sum(
        1
        for qid, q in by_id.items()
        if sanitized.get(qid) == q["correct_option_index"]
    )
    ppq = int(quiz_doc.get("points_per_question", 1))
    return sanitized, score, score * ppq


def _is_attempt_expired(
    quiz_doc: Dict[str, Any], attempt: Dict[str, Any], current: datetime
) -> bool:
    ends_at = _parse_iso(quiz_doc["ends_at"])
    if current > ends_at + timedelta(seconds=TIMER_GRACE_SECONDS):
        return True
    expires_at = attempt.get("expires_at")
    if expires_at and current > _parse_iso(expires_at) + timedelta(
        seconds=TIMER_GRACE_SECONDS
    ):
        return True
    return False


def _ensure_quiz_merit_awarded(
    db: Any,
    *,
    quiz_doc: Dict[str, Any],
    attempt_ref: Any,
    attempt: Dict[str, Any],
    current: datetime,
    runner: Optional[Callable[[Any, Callable[[Any], Any]], Any]] = None,
) -> Dict[str, Any]:
    """Idempotently award merit points for a submitted attempt if not yet recorded."""
    if attempt.get("status") != QuizAttemptStatus.SUBMITTED.value:
        return attempt
    points_awarded = int(attempt.get("points_awarded") or 0)
    if points_awarded <= 0 or attempt.get("contribution_id"):
        return attempt

    questions = list(quiz_doc.get("questions") or [])
    score = int(attempt.get("score") or 0)
    user_id = attempt["user_id"]
    award_payload = AdminAwardUser(
        track=ContributionTrack.MISC,
        category=ContributionCategory.PARTICIPATION,
        title=f"Week {quiz_doc['week_number']} Quiz — {quiz_doc['topic']}",
        description=f"Scored {score}/{len(questions)} on Week {quiz_doc['week_number']} Quiz ({quiz_doc['topic']}).",
        points=points_awarded,
        event_id=quiz_doc.get("event_id"),
        occurred_at=_parse_iso(quiz_doc["starts_at"]),
    )
    record, _created = award_user(
        db,
        user_id=user_id,
        award=award_payload,
        admin_id="system:weekly-quiz",
        runner=runner,
        now=current,
    )
    updated = dict(attempt)
    updated["contribution_id"] = record.id
    updated["merit_pending"] = False
    attempt_ref.set({"contribution_id": record.id, "merit_pending": False}, merge=True)
    sync_user_points(db, user_id)
    return updated


def _finalize_expired_attempt_if_needed(
    db: Any,
    *,
    quiz_doc: Dict[str, Any],
    attempt_ref: Any,
    attempt: Dict[str, Any],
    current: datetime,
    runner: Optional[Callable[[Any, Callable[[Any], Any]], Any]] = None,
) -> Dict[str, Any]:
    """Finalize an expired in-progress attempt server-side using its saved answers."""
    if attempt.get("status") != QuizAttemptStatus.IN_PROGRESS.value:
        return attempt
    if not _is_attempt_expired(quiz_doc, attempt, current):
        return attempt

    questions = list(quiz_doc.get("questions") or [])
    attempt_id = attempt.get("id") or f"{quiz_doc['id']}_{attempt['user_id']}"

    def work(transaction: Any) -> Dict[str, Any]:
        snap = attempt_ref.get(transaction=transaction)
        if not getattr(snap, "exists", False):
            return attempt
        existing = snap.to_dict() or {}
        existing.setdefault("id", attempt_id)
        if existing.get("status") == QuizAttemptStatus.SUBMITTED.value:
            return existing
        saved_answers, score, points_awarded = _grade_answers(
            quiz_doc, existing.get("answers") or {}
        )
        submitted_doc: Dict[str, Any] = {
            "id": attempt_id,
            "quiz_id": quiz_doc["id"],
            "user_id": existing["user_id"],
            "status": QuizAttemptStatus.SUBMITTED.value,
            "question_order": existing.get("question_order") or [q["id"] for q in questions],
            "answers": saved_answers,
            "score": score,
            "max_score": len(questions),
            "points_awarded": points_awarded,
            "contribution_id": None,
            "merit_pending": points_awarded > 0,
            "started_at": existing.get("started_at", current.isoformat()),
            "expires_at": existing.get("expires_at"),
            "submitted_at": existing.get("expires_at") or quiz_doc["ends_at"],
        }
        transaction.set(attempt_ref, submitted_doc)
        return submitted_doc

    finalized = (runner or run_in_transaction)(db, work)
    return _ensure_quiz_merit_awarded(
        db,
        quiz_doc=quiz_doc,
        attempt_ref=attempt_ref,
        attempt=finalized,
        current=current,
        runner=runner,
    )


def save_progress(
    db: Any,
    *,
    quiz_id: str,
    user_id: str,
    answers: Dict[str, int],
    is_admin: bool = False,
    now: Optional[datetime] = None,
    runner: Optional[Callable[[Any, Callable[[Any], Any]], Any]] = None,
) -> QuizProgressResponse:
    """Persist in-progress answers atomically inside a transaction so an in-flight
    autosave racing with submission can never overwrite a submitted attempt."""
    current = now or utcnow()
    quiz_doc = _load_quiz(db, quiz_id)
    if quiz_doc.get("status") != QuizStatus.SCHEDULED.value:
        raise QuizError(404, "Quiz not available.")
    if quiz_doc.get("admin_only", False) and not is_admin:
        raise QuizError(404, "Quiz not available.")

    by_id = {q["id"]: q for q in (quiz_doc.get("questions") or [])}
    sanitized: Dict[str, int] = {}
    for qid, choice in answers.items():
        if qid in by_id and isinstance(choice, int) and 0 <= choice < len(by_id[qid]["options"]):
            sanitized[qid] = choice

    attempt_id = f"{quiz_id}_{user_id}"
    attempt_ref = db.collection(QUIZ_ATTEMPTS_COLLECTION).document(attempt_id)
    now_iso = current.isoformat()
    ends_at = _parse_iso(quiz_doc["ends_at"])

    def work(transaction: Any) -> None:
        snap = attempt_ref.get(transaction=transaction)
        if not getattr(snap, "exists", False):
            raise QuizError(404, "No active quiz attempt found.")
        existing = snap.to_dict() or {}
        if existing.get("status") != QuizAttemptStatus.IN_PROGRESS.value:
            raise QuizError(409, "This quiz attempt has already been submitted.")
        if current > ends_at + timedelta(seconds=TIMER_GRACE_SECONDS):
            raise QuizError(400, "This quiz has already ended.")
        expires_at = existing.get("expires_at")
        if expires_at and current > _parse_iso(expires_at) + timedelta(
            seconds=TIMER_GRACE_SECONDS
        ):
            raise QuizError(400, "Your quiz timer has expired.")
        transaction.set(attempt_ref, {"answers": sanitized, "updated_at": now_iso}, merge=True)

    (runner or run_in_transaction)(db, work)
    return QuizProgressResponse(saved_answers=sanitized, updated_at=now_iso)


def submit_attempt(
    db: Any,
    *,
    quiz_id: str,
    user_id: str,
    answers: Dict[str, int],
    is_admin: bool = False,
    now: Optional[datetime] = None,
    runner: Optional[Callable[[Any, Callable[[Any], Any]], Any]] = None,
) -> QuizSubmitResponse:
    current = now or utcnow()
    if not user_exists(db, user_id):
        raise QuizError(403, "Complete your dashboard profile before submitting a quiz.")

    quiz_doc = _load_quiz(db, quiz_id)
    if quiz_doc.get("status") != QuizStatus.SCHEDULED.value:
        raise QuizError(404, "Quiz not available.")
    if quiz_doc.get("admin_only", False) and not is_admin:
        raise QuizError(404, "Quiz not available.")

    starts_at = _parse_iso(quiz_doc["starts_at"])
    ends_at = _parse_iso(quiz_doc["ends_at"])
    if current < starts_at:
        raise QuizError(400, "This quiz has not started yet.")

    questions = list(quiz_doc.get("questions") or [])
    sanitized_answers, score, points_awarded = _grade_answers(quiz_doc, answers)

    attempt_id = f"{quiz_id}_{user_id}"
    attempt_ref = db.collection(QUIZ_ATTEMPTS_COLLECTION).document(attempt_id)

    def work(transaction: Any) -> Tuple[Dict[str, Any], bool]:
        snap = attempt_ref.get(transaction=transaction)
        if getattr(snap, "exists", False):
            existing = snap.to_dict() or {}
            existing.setdefault("id", attempt_id)
            if existing.get("status") == QuizAttemptStatus.SUBMITTED.value:
                # If a prior submit committed the attempt but failed before awarding
                # merit points, allow an idempotent retry to finish the award.
                if int(existing.get("points_awarded") or 0) > 0 and not existing.get("contribution_id"):
                    return existing, False
                raise QuizError(409, "You have already submitted this quiz.")

            # If the quiz or personal timer already expired, finalize using the
            # server-saved progress rather than stranding the attempt indefinitely.
            if _is_attempt_expired(quiz_doc, existing, current):
                saved_answers, saved_score, saved_points = _grade_answers(
                    quiz_doc, existing.get("answers") or {}
                )
                expired_doc: Dict[str, Any] = {
                    "id": attempt_id,
                    "quiz_id": quiz_id,
                    "user_id": user_id,
                    "status": QuizAttemptStatus.SUBMITTED.value,
                    "question_order": existing.get("question_order") or [q["id"] for q in questions],
                    "answers": saved_answers,
                    "score": saved_score,
                    "max_score": len(questions),
                    "points_awarded": saved_points,
                    "contribution_id": None,
                    "merit_pending": saved_points > 0,
                    "started_at": existing.get("started_at", current.isoformat()),
                    "expires_at": existing.get("expires_at"),
                    "submitted_at": existing.get("expires_at") or quiz_doc["ends_at"],
                }
                transaction.set(attempt_ref, expired_doc)
                return expired_doc, True

            started_at = existing.get("started_at", current.isoformat())
            question_order = existing.get("question_order") or [q["id"] for q in questions]
        else:
            if current > ends_at + timedelta(seconds=TIMER_GRACE_SECONDS):
                raise QuizError(400, "This quiz has already ended.")
            if quiz_doc.get("time_limit_minutes"):
                raise QuizError(400, "Start the quiz before submitting.")
            started_at = current.isoformat()
            question_order = [q["id"] for q in questions]

        submitted_doc: Dict[str, Any] = {
            "id": attempt_id,
            "quiz_id": quiz_id,
            "user_id": user_id,
            "status": QuizAttemptStatus.SUBMITTED.value,
            "question_order": question_order,
            "answers": sanitized_answers,
            "score": score,
            "max_score": len(questions),
            "points_awarded": points_awarded,
            "contribution_id": None,
            "merit_pending": points_awarded > 0,
            "started_at": started_at,
            "expires_at": None,
            "submitted_at": current.isoformat(),
        }
        transaction.set(attempt_ref, submitted_doc)
        return submitted_doc, True

    attempt, _ = (runner or run_in_transaction)(db, work)

    attempt = _ensure_quiz_merit_awarded(
        db,
        quiz_doc=quiz_doc,
        attempt_ref=attempt_ref,
        attempt=attempt,
        current=current,
        runner=runner,
    )

    revealed = _answers_revealed(quiz_doc, attempt, current)
    review = _build_review(quiz_doc, attempt) if revealed else None
    return QuizSubmitResponse(
        attempt=_attempt_summary(attempt),
        answers_revealed=revealed,
        review=review,
    )


def get_quiz_analytics(
    db: Any,
    *,
    quiz_id: str,
    now: Optional[datetime] = None,
    runner: Optional[Callable[[Any, Callable[[Any], Any]], Any]] = None,
) -> QuizAnalyticsResponse:
    current = now or utcnow()
    quiz_doc = _load_quiz(db, quiz_id)
    raw_attempts = _quiz_attempts(db, quiz_id)
    attempts: List[Dict[str, Any]] = []
    for a in raw_attempts:
        attempt_id = a.get("id") or f"{quiz_id}_{a['user_id']}"
        attempt_ref = db.collection(QUIZ_ATTEMPTS_COLLECTION).document(attempt_id)
        a = _finalize_expired_attempt_if_needed(
            db,
            quiz_doc=quiz_doc,
            attempt_ref=attempt_ref,
            attempt=a,
            current=current,
            runner=runner,
        )
        a = _ensure_quiz_merit_awarded(
            db,
            quiz_doc=quiz_doc,
            attempt_ref=attempt_ref,
            attempt=a,
            current=current,
            runner=runner,
        )
        attempts.append(a)
    questions = list(quiz_doc.get("questions") or [])

    submitted = [
        a for a in attempts if a.get("status") == QuizAttemptStatus.SUBMITTED.value
    ]
    scores = [int(a["score"]) for a in submitted if isinstance(a.get("score"), int)]
    avg_score = round(sum(scores) / len(scores), 2) if scores else None

    question_stats: List[QuizQuestionStat] = []
    for q in questions:
        qid = q["id"]
        correct_idx = q["correct_option_index"]
        answered = 0
        correct = 0
        for a in submitted:
            ans = (a.get("answers") or {}).get(qid)
            if ans is not None:
                answered += 1
                if ans == correct_idx:
                    correct += 1
        pct = round((correct / len(submitted)) * 100.0, 1) if submitted else 0.0
        question_stats.append(
            QuizQuestionStat(
                question_id=qid,
                prompt=q["prompt"],
                correct_count=correct,
                total_answered=answered,
                accuracy_pct=pct,
            )
        )

    # Hydrate participant names from canonical user docs
    participants: List[QuizParticipantResult] = []
    for a in attempts:
        uid = a["user_id"]
        u_snap = db.collection(USERS_COLLECTION).document(uid).get()
        u_data = u_snap.to_dict() if getattr(u_snap, "exists", False) else {}
        participants.append(
            QuizParticipantResult(
                user_id=uid,
                full_name=(u_data or {}).get("full_name") or uid,
                email=(u_data or {}).get("email"),
                avatar_url=(u_data or {}).get("avatar_url"),
                status=QuizAttemptStatus(a["status"]),
                score=a.get("score"),
                max_score=int(a.get("max_score", len(questions))),
                points_awarded=int(a.get("points_awarded", 0)),
                started_at=a["started_at"],
                submitted_at=a.get("submitted_at"),
            )
        )

    participants.sort(
        key=lambda p: (
            0 if p.status == QuizAttemptStatus.SUBMITTED else 1,
            -(p.score or -1),
            p.submitted_at or p.started_at,
        )
    )

    return QuizAnalyticsResponse(
        quiz_id=quiz_id,
        week_number=int(quiz_doc["week_number"]),
        title=quiz_doc["title"],
        topic=quiz_doc["topic"],
        total_attempts=len(attempts),
        submitted_attempts=len(submitted),
        average_score=avg_score,
        max_score=len(questions),
        question_stats=question_stats,
        participants=participants,
    )


def _post_yuvi_quiz_announcement(payload: Dict[str, Any]) -> bool:
    settings = get_settings()
    secret = (settings.bot_internal_secret or "").strip()
    if not secret:
        logger.info("Skipping quiz Discord announcement: BOT_INTERNAL_SECRET not configured")
        return False
    url = settings.bot_endpoint("/quizzes/announce")
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "X-Internal-Secret": secret,
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=5.0) as resp:
        return 200 <= getattr(resp, "status", 200) < 300


def announce_quiz_to_discord(
    db: Any,
    quiz_id: str,
    *,
    force: bool = False,
    now: Optional[datetime] = None,
    runner: Optional[Callable[[Any, Callable[[Any], Any]], Any]] = None,
    sender: Optional[Callable[[Dict[str, Any]], bool]] = None,
) -> Optional[str]:
    """Atomically claim and dispatch a Discord announcement for a live quiz.

    Returns the ISO timestamp of the announcement if sent, or None if skipped.
    """
    current = now or utcnow()
    now_iso = current.isoformat()
    quiz_ref = db.collection(QUIZZES_COLLECTION).document(quiz_id)

    def claim(transaction: Any) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        snap = quiz_ref.get(transaction=transaction)
        if not getattr(snap, "exists", False):
            raise QuizError(404, "Quiz not found")
        data = snap.to_dict() or {}
        data.setdefault("id", quiz_id)
        previous_announced = data.get("announced_at")
        if previous_announced and not force:
            return None, previous_announced
        if data.get("status") != QuizStatus.SCHEDULED.value:
            return None, previous_announced
        transaction.set(quiz_ref, {"announced_at": now_iso}, merge=True)
        return data, previous_announced

    claimed_quiz, previous_announced = (runner or run_in_transaction)(db, claim)
    if claimed_quiz is None:
        return None

    settings = get_settings()
    quiz_url = f"{settings.frontend_url.rstrip('/')}/dashboard/quizzes/{quiz_id}"
    payload = {
        "quiz_id": quiz_id,
        "week_number": int(claimed_quiz["week_number"]),
        "title": claimed_quiz["title"],
        "topic": claimed_quiz["topic"],
        "description": claimed_quiz.get("description") or "",
        "question_count": len(claimed_quiz.get("questions") or []),
        "points_per_question": int(claimed_quiz.get("points_per_question", 1)),
        "starts_at": claimed_quiz["starts_at"],
        "ends_at": claimed_quiz["ends_at"],
        "quiz_url": quiz_url,
    }

    dispatch = sender or _post_yuvi_quiz_announcement
    try:
        sent = dispatch(payload)
    except Exception:
        # Roll back announced_at so the next poll can retry
        if not previous_announced:
            quiz_ref.set({"announced_at": None}, merge=True)
        raise

    if not sent:
        if not previous_announced:
            quiz_ref.set({"announced_at": None}, merge=True)
        return None

    return now_iso


def check_and_announce_live_quizzes(
    db: Any,
    *,
    now: Optional[datetime] = None,
    runner: Optional[Callable[[Any, Callable[[Any], Any]], Any]] = None,
    sender: Optional[Callable[[Dict[str, Any]], bool]] = None,
) -> List[str]:
    """Find scheduled quizzes that just went live and announce them to Discord."""
    current = now or utcnow()
    announced_ids: List[str] = []
    for snap in (
        db.collection(QUIZZES_COLLECTION)
        .where("status", "==", QuizStatus.SCHEDULED.value)
        .stream()
    ):
        data = snap.to_dict() or {}
        data.setdefault("id", snap.id)
        if data.get("announced_at") or data.get("admin_only", False):
            continue
        if compute_quiz_phase(data, current) != "live":
            continue
        try:
            ts = announce_quiz_to_discord(
                db, data["id"], now=current, runner=runner, sender=sender
            )
            if ts:
                announced_ids.append(data["id"])
        except Exception as exc:
            logger.warning("Failed to announce live quiz %s: %s", data["id"], exc)
    return announced_ids


def finalize_expired_quiz_attempts(
    db: Any,
    *,
    now: Optional[datetime] = None,
    runner: Optional[Callable[[Any, Callable[[Any], Any]], Any]] = None,
) -> List[str]:
    """Scheduled server-side sweep that finalizes expired in-progress quiz attempts
    from saved answers and heals any submitted attempts whose merit award failed."""
    current = now or utcnow()
    quiz_cache: Dict[str, Optional[Dict[str, Any]]] = {}
    finalized_ids: List[str] = []

    def _get_quiz_cached(quiz_id: str) -> Optional[Dict[str, Any]]:
        if quiz_id not in quiz_cache:
            snap = db.collection(QUIZZES_COLLECTION).document(quiz_id).get()
            if getattr(snap, "exists", False):
                qdata = snap.to_dict() or {}
                qdata.setdefault("id", quiz_id)
                quiz_cache[quiz_id] = qdata
            else:
                quiz_cache[quiz_id] = None
        return quiz_cache[quiz_id]

    # 1. Finalize any expired in_progress attempts regardless of student activity
    for snap in (
        db.collection(QUIZ_ATTEMPTS_COLLECTION)
        .where("status", "==", QuizAttemptStatus.IN_PROGRESS.value)
        .stream()
    ):
        attempt = snap.to_dict() or {}
        attempt.setdefault("id", snap.id)
        quiz_id = attempt.get("quiz_id")
        if not quiz_id:
            continue
        quiz_doc = _get_quiz_cached(quiz_id)
        if not quiz_doc or not _is_attempt_expired(quiz_doc, attempt, current):
            continue
        try:
            attempt_ref = db.collection(QUIZ_ATTEMPTS_COLLECTION).document(attempt["id"])
            updated = _finalize_expired_attempt_if_needed(
                db,
                quiz_doc=quiz_doc,
                attempt_ref=attempt_ref,
                attempt=attempt,
                current=current,
                runner=runner,
            )
            if updated.get("status") == QuizAttemptStatus.SUBMITTED.value:
                finalized_ids.append(attempt["id"])
        except Exception as exc:
            logger.warning("Failed to finalize expired quiz attempt %s: %s", attempt["id"], exc)

    # 2. Recover any submitted attempts whose merit award previously failed.
    # Uses the sparse `merit_pending == True` flag so idle sweeps read 0 docs.
    for snap in (
        db.collection(QUIZ_ATTEMPTS_COLLECTION)
        .where("merit_pending", "==", True)
        .stream()
    ):
        attempt = snap.to_dict() or {}
        attempt.setdefault("id", snap.id)
        if attempt.get("contribution_id") or int(attempt.get("points_awarded") or 0) <= 0:
            continue
        quiz_id = attempt.get("quiz_id")
        if not quiz_id:
            continue
        quiz_doc = _get_quiz_cached(quiz_id)
        if not quiz_doc:
            continue
        try:
            attempt_ref = db.collection(QUIZ_ATTEMPTS_COLLECTION).document(attempt["id"])
            _ensure_quiz_merit_awarded(
                db,
                quiz_doc=quiz_doc,
                attempt_ref=attempt_ref,
                attempt=attempt,
                current=current,
                runner=runner,
            )
        except Exception as exc:
            logger.warning("Failed to recover merit award for quiz attempt %s: %s", attempt["id"], exc)

    return finalized_ids

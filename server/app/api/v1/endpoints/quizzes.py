"""Weekly Quizzes API endpoints."""

from typing import List

from fastapi import APIRouter, Depends, HTTPException

from app.api.security import get_admin_user, get_current_user
from app.schemas.quizzes import (
    AdminQuizDetail,
    AdminQuizSummary,
    QuizAnalyticsResponse,
    QuizAnnounceResponse,
    QuizBulkImportPreview,
    QuizBulkImportRequest,
    QuizCreate,
    QuizDetailResponse,
    QuizProgressRequest,
    QuizProgressResponse,
    QuizStartResponse,
    QuizSubmitRequest,
    QuizSubmitResponse,
    QuizSummary,
    QuizUpdate,
)
from app.services import quizzes as quiz_service
from app.services.firebase import get_db

router = APIRouter(prefix="/quizzes", tags=["Quizzes"])


def _raise_http(exc: quiz_service.QuizError) -> None:
    raise HTTPException(status_code=exc.status_code, detail=exc.detail)


# ---------------------------------------------------------------------------
# Admin routes (declared before /{quiz_id} so static segments match first)
# ---------------------------------------------------------------------------


@router.get("/admin", response_model=List[AdminQuizSummary])
def admin_list_quizzes(
    _admin: dict = Depends(get_admin_user),
) -> List[AdminQuizSummary]:
    db = get_db()
    return quiz_service.list_quizzes_for_admin(db)


@router.get("/admin/next-week")
def admin_next_week_number(
    _admin: dict = Depends(get_admin_user),
) -> dict:
    db = get_db()
    return {"next_week_number": quiz_service.next_week_number(db)}


@router.post("/parse-import", response_model=QuizBulkImportPreview)
def admin_parse_import(
    payload: QuizBulkImportRequest,
    _admin: dict = Depends(get_admin_user),
) -> QuizBulkImportPreview:
    try:
        questions = quiz_service.parse_bulk_questions(payload.format, payload.content)
        return QuizBulkImportPreview(questions=questions, count=len(questions))
    except quiz_service.QuizError as exc:
        _raise_http(exc)


@router.post("", response_model=AdminQuizDetail, status_code=201)
def admin_create_quiz(
    payload: QuizCreate,
    admin: dict = Depends(get_admin_user),
) -> AdminQuizDetail:
    db = get_db()
    try:
        return quiz_service.create_quiz(db, payload=payload, admin_id=admin["uid"])
    except quiz_service.QuizError as exc:
        _raise_http(exc)


@router.get("/admin/{quiz_id}", response_model=AdminQuizDetail)
def admin_get_quiz(
    quiz_id: str,
    _admin: dict = Depends(get_admin_user),
) -> AdminQuizDetail:
    db = get_db()
    try:
        return quiz_service.get_quiz_for_admin(db, quiz_id=quiz_id)
    except quiz_service.QuizError as exc:
        _raise_http(exc)


@router.patch("/{quiz_id}", response_model=AdminQuizDetail)
def admin_update_quiz(
    quiz_id: str,
    payload: QuizUpdate,
    admin: dict = Depends(get_admin_user),
) -> AdminQuizDetail:
    db = get_db()
    try:
        return quiz_service.update_quiz(
            db, quiz_id=quiz_id, payload=payload, admin_id=admin["uid"]
        )
    except quiz_service.QuizError as exc:
        _raise_http(exc)


@router.delete("/{quiz_id}")
def admin_delete_quiz(
    quiz_id: str,
    _admin: dict = Depends(get_admin_user),
) -> dict:
    db = get_db()
    try:
        return quiz_service.delete_quiz(db, quiz_id=quiz_id)
    except quiz_service.QuizError as exc:
        _raise_http(exc)


@router.get("/{quiz_id}/analytics", response_model=QuizAnalyticsResponse)
def admin_quiz_analytics(
    quiz_id: str,
    _admin: dict = Depends(get_admin_user),
) -> QuizAnalyticsResponse:
    db = get_db()
    try:
        return quiz_service.get_quiz_analytics(db, quiz_id=quiz_id)
    except quiz_service.QuizError as exc:
        _raise_http(exc)


@router.post("/{quiz_id}/announce", response_model=QuizAnnounceResponse)
def admin_announce_quiz(
    quiz_id: str,
    force: bool = True,
    _admin: dict = Depends(get_admin_user),
) -> QuizAnnounceResponse:
    db = get_db()
    try:
        announced_at = quiz_service.announce_quiz_to_discord(
            db, quiz_id, force=force
        )
        if not announced_at:
            return QuizAnnounceResponse(
                success=True,
                announced=False,
                skipped=True,
                detail="Quiz is not scheduled or BOT_INTERNAL_SECRET is not configured.",
            )
        return QuizAnnounceResponse(
            success=True,
            announced=True,
            skipped=False,
            announced_at=announced_at,
        )
    except quiz_service.QuizError as exc:
        _raise_http(exc)
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Failed to deliver Discord announcement: {type(exc).__name__}",
        ) from exc


# ---------------------------------------------------------------------------
# Member / student routes (open to all signed-in @sst.scaler.com accounts)
# ---------------------------------------------------------------------------


@router.get("", response_model=List[QuizSummary])
def list_quizzes(
    current_user: dict = Depends(get_current_user),
) -> List[QuizSummary]:
    db = get_db()
    return quiz_service.list_quizzes_for_user(
        db,
        user_id=current_user["uid"],
        is_admin=bool(current_user.get("admin") is True),
    )


@router.get("/{quiz_id}", response_model=QuizDetailResponse)
def get_quiz(
    quiz_id: str,
    current_user: dict = Depends(get_current_user),
) -> QuizDetailResponse:
    db = get_db()
    try:
        return quiz_service.get_quiz_for_user(
            db,
            quiz_id=quiz_id,
            user_id=current_user["uid"],
            is_admin=bool(current_user.get("admin") is True),
        )
    except quiz_service.QuizError as exc:
        _raise_http(exc)


@router.post("/{quiz_id}/start", response_model=QuizStartResponse)
def start_quiz_attempt(
    quiz_id: str,
    current_user: dict = Depends(get_current_user),
) -> QuizStartResponse:
    db = get_db()
    try:
        return quiz_service.start_attempt(
            db,
            quiz_id=quiz_id,
            user_id=current_user["uid"],
            is_admin=bool(current_user.get("admin") is True),
        )
    except quiz_service.QuizError as exc:
        _raise_http(exc)


@router.patch("/{quiz_id}/progress", response_model=QuizProgressResponse)
def save_quiz_progress(
    quiz_id: str,
    payload: QuizProgressRequest,
    current_user: dict = Depends(get_current_user),
) -> QuizProgressResponse:
    db = get_db()
    try:
        return quiz_service.save_progress(
            db,
            quiz_id=quiz_id,
            user_id=current_user["uid"],
            answers=payload.answers,
            is_admin=bool(current_user.get("admin") is True),
        )
    except quiz_service.QuizError as exc:
        _raise_http(exc)


@router.post("/{quiz_id}/submit", response_model=QuizSubmitResponse)
def submit_quiz_attempt(
    quiz_id: str,
    payload: QuizSubmitRequest,
    current_user: dict = Depends(get_current_user),
) -> QuizSubmitResponse:
    db = get_db()
    try:
        return quiz_service.submit_attempt(
            db,
            quiz_id=quiz_id,
            user_id=current_user["uid"],
            answers=payload.answers,
            is_admin=bool(current_user.get("admin") is True),
        )
    except quiz_service.QuizError as exc:
        _raise_http(exc)

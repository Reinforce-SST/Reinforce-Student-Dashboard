"""Public and member event discovery endpoints."""

from .common import *  # noqa: F401,F403
from .common import (
    _active_registration,
    _check_matrix_access,
    _check_member_eligibility,
    _claim_event_slug,
    _contribution_track,
    _doc_to_event_document,
    _doc_to_event_summary,
    _event_spg_data,
    _get_all_event_summaries,
    _get_event_doc_or_404,
    _hydrate_single_registration_profiles,
    _parse_utc,
    _registrations_for_user,
    _sanitize_csv_cell,
    _spg_track,
    _sync_user_points,
    _user_own_registrations,
    _validate_learning_resource_ids,
)

# --- Public & Member Discovery Endpoints ---


@router.get("", response_model=EventListResponse)
def list_events(
    status_filter: Optional[EventStatus] = Query(None, alias="status"),
    track: Optional[EventTrack] = None,
    event_type: Optional[str] = Query(None, description="Filter by event type string"),
    timeline: Optional[str] = Query(None, pattern="^(upcoming|past)$"),
    search: Optional[str] = None,
    page: int = Query(1, ge=1),
    limit: int = Query(20, ge=1, le=100),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_current_user),
):
    """List events with rich filtering for status, track, type, and timeline."""
    is_admin = is_admin_user(current_user)

    if (
        status_filter
        and not is_admin
        and status_filter in {EventStatus.DRAFT, EventStatus.ARCHIVED}
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="That event status is private.",
        )

    allowed_public_statuses = {
        EventStatus.PUBLISHED.value,
        EventStatus.REGISTRATION_CLOSED.value,
        EventStatus.ONGOING.value,
        EventStatus.COMPLETED.value,
    }

    events: List[EventSummary] = []
    now_str = now_iso()

    for item in _get_all_event_summaries():
        if status_filter:
            if item.status != status_filter.value:
                continue
        elif not is_admin and item.status not in allowed_public_statuses:
            continue

        if track and item.track != track.value:
            continue
        if event_type and item.event_type != event_type:
            continue

        # Timeline filter
        if timeline == "upcoming":
            if (
                status_filter is None
                and item.status in {EventStatus.DRAFT.value, EventStatus.ARCHIVED.value}
            ):
                continue
            if (
                item.schedule.start_time < now_str
                and item.status == EventStatus.COMPLETED.value
            ):
                continue
        elif timeline == "past":
            if (
                status_filter is None
                and item.status in {EventStatus.DRAFT.value, EventStatus.ARCHIVED.value}
            ):
                continue
            if (
                item.status != EventStatus.COMPLETED.value
                and item.schedule.start_time >= now_str
            ):
                continue

        # Search query filter (title or description)
        if search:
            q = search.lower()
            if q not in item.title.lower() and q not in item.description.lower():
                continue

        events.append(item)

    # Sort: upcoming first, then by schedule.start_time
    events.sort(key=lambda e: e.schedule.start_time, reverse=(timeline == "past"))

    total = len(events)
    start_idx = (page - 1) * limit
    paged = events[start_idx : start_idx + limit]

    return EventListResponse(events=paged, total=total)


@router.get("/{id_or_slug}", response_model=EventDocument)
def get_event_detail(
    id_or_slug: str,
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_current_user),
):
    """Get full event details, schedule, eligibility, and resource links."""
    doc = _get_event_doc_or_404(id_or_slug)
    raw_data = doc.to_dict() or {}
    raw_data["id"] = doc.id
    raw_data["can_access_matrix"] = _check_matrix_access(raw_data, current_user)
    if not is_admin_user(current_user):
        raw_data["matrix_access_uids"] = []

    event = EventDocument.model_validate(raw_data)
    if event.status in {
        EventStatus.DRAFT.value,
        EventStatus.ARCHIVED.value,
    } and not is_admin_user(current_user):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Event not found"
        )
    return event


@router.get("/{id}/my-registration", response_model=MyRegistrationResponse)
def get_my_registration(
    id: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Get the current authenticated user's registration status for this event."""
    user_uid = get_user_uid(current_user)
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id

    regs_ref = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
    )

    matches = [
        doc
        for doc in _registrations_for_user(regs_ref, user_uid)
        if _active_registration(doc.to_dict() or {})
    ]
    if matches:
        reg_dict = matches[0].to_dict() or {}
        reg_dict["id"] = matches[0].id
        _hydrate_single_registration_profiles(reg_dict)
        return MyRegistrationResponse(
            is_registered=True,
            registration=RegistrationDocument.model_validate(reg_dict),
        )

    return MyRegistrationResponse(is_registered=False, registration=None)




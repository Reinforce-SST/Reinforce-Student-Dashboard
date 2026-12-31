"""Admin event management, registrations, attendance roll-call, and winners endpoints."""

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
    _slug_ref,
    _spg_track,
    _sync_user_points,
    _user_own_registrations,
    _validate_learning_resource_ids,
)

# --- Admin Management Endpoints ---


@router.post("/media", summary="Upload a public event banner or poster (Admin only)")
def upload_event_media(
    file: UploadFile = File(...),
    current_user: Dict[str, Any] = Depends(get_admin_user),
):
    try:
        payload, extension = read_image(file.file, file.content_type)
    except ImageRejected as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    destination_path = f"events/media/{uuid.uuid4().hex}.{extension}"
    try:
        url = upload_file_to_storage(
            io.BytesIO(payload), destination_path, f"image/{'jpeg' if extension == 'jpg' else extension}", shareable=True
        )
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Image storage is unavailable. Try again later.") from exc
    return {"url": url}


@router.post("", response_model=EventDocument, status_code=status.HTTP_201_CREATED)
def create_event(
    payload: EventCreate,
    current_user: Dict[str, Any] = Depends(get_admin_user),
):
    """Create a new event (Admin only)."""
    admin_uid = get_user_uid(current_user)
    resource_ids = (payload.resources or EventResources()).learning_resource_ids
    _validate_learning_resource_ids(resource_ids)
    now_timestamp = now_iso()
    event_id = f"evt_{uuid.uuid4().hex[:10]}"
    requested_slug = payload.slug or slugify(payload.title)
    slug = requested_slug

    event_data = {
        "id": event_id,
        "slug": slug,
        "title": payload.title,
        "description": payload.description,
        "detailed_info": payload.detailed_info,
        "event_type": payload.event_type,
        "track": payload.track.value,
        "format": payload.format.value,
        "venue_info": (payload.venue_info or VenueInfo()).model_dump(),
        "schedule": payload.schedule.model_dump(),
        "eligibility": (payload.eligibility or EventEligibility()).model_dump(),
        "participation": (
            payload.participation or EventParticipationConfig()
        ).model_dump(),
        "points_reward": (payload.points_reward or PointsRewardConfig()).model_dump(),
        "resources": (payload.resources or EventResources()).model_dump(),
        "stats": EventStats().model_dump(),
        "banner_url": payload.banner_url,
        "banner_badge_text": payload.banner_badge_text,
        "banner_cta_text": payload.banner_cta_text,
        "banner_cta_url": payload.banner_cta_url,
        "custom_registration_fields": [f.model_dump() for f in (payload.custom_registration_fields or [])],
        "event_tracks": [t.model_dump() for t in (payload.event_tracks or [])],
        "allow_open_track_change": bool(payload.allow_open_track_change),
        "team_settings": (payload.team_settings or TeamSettingsSchema()).model_dump(mode="json"),
        "timeline": [t.model_dump(mode="json") for t in sorted(payload.timeline or [], key=lambda x: x.start_time)],
        "winners": None,
        "status": payload.status.value,
        "created_by": admin_uid,
        "created_at": now_timestamp,
        "updated_at": now_timestamp,
    }

    event_ref = db.collection(EVENTS_COLLECTION).document(event_id)
    for attempt in range(5):
        event_data["slug"] = slug

        def create_with_slug(transaction):
            _claim_event_slug(transaction, slug, event_id)
            transaction.set(event_ref, event_data)

        try:
            run_event_transaction(create_with_slug)
            break
        except SlugConflictError:
            if payload.slug is not None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Another event already uses that slug.",
                )
            slug = f"{requested_slug}-{uuid.uuid4().hex[:4]}"
    else:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Could not reserve a unique event slug.",
        )

    invalidate_events_cache()
    return EventDocument.model_validate(event_data)


@router.put("/{id}", response_model=EventDocument)
def update_event(
    id: str,
    payload: EventUpdate,
    current_user: Dict[str, Any] = Depends(get_admin_user),
):
    """Update event configuration, schedule, or details (Admin only)."""
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id

    if "schedule" in payload.model_fields_set and payload.schedule is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="schedule cannot be null",
        )

    update_dict = payload.model_dump(mode="json", exclude_unset=True)
    if not update_dict:
        return _doc_to_event_document(event_doc)

    incoming_resources = update_dict.get("resources")
    if incoming_resources is not None:
        resource_ids = incoming_resources.get("learning_resource_ids")
        if resource_ids is not None:
            _validate_learning_resource_ids(resource_ids)

    update_dict["updated_at"] = now_iso()
    event_ref = db.collection(EVENTS_COLLECTION).document(event_id)

    def update_with_slug(transaction):
        fresh_doc = event_ref.get(transaction=transaction)
        fresh = fresh_doc.to_dict() or {}
        event_update = dict(update_dict)
        if "resources" in event_update and event_update["resources"] is not None:
            # Keep old URL fields and resource references when an older client
            # only sends the fields it knows about.
            event_update["resources"] = {
                **(fresh.get("resources") or {}),
                **event_update["resources"],
            }
        if "timeline" in event_update and isinstance(event_update["timeline"], list):
            event_update["timeline"] = sorted(event_update["timeline"], key=lambda x: x.get("start_time", ""))
        old_slug = fresh.get("slug")
        new_slug = event_update.get("slug", old_slug)
        old_reservation = None
        if old_slug and old_slug != new_slug:
            old_reservation = _slug_ref(old_slug).get(transaction=transaction)
        if new_slug:
            _claim_event_slug(transaction, new_slug, event_id)

        transaction.update(event_ref, event_update)
        if (
            old_reservation is not None
            and old_reservation.exists
            and (old_reservation.to_dict() or {}).get("event_id") == event_id
        ):
            transaction.delete(old_reservation.reference)

    try:
        run_event_transaction(update_with_slug)
    except SlugConflictError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Another event already uses that slug.",
        )

    invalidate_events_cache()
    updated_doc = db.collection(EVENTS_COLLECTION).document(event_id).get()
    return _doc_to_event_document(updated_doc)


@router.patch("/{id}/status", response_model=EventDocument)
def update_event_status(
    id: str,
    payload: EventStatusUpdate,
    current_user: Dict[str, Any] = Depends(get_admin_user),
):
    """Update event lifecycle status (Admin only)."""
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id

    now_timestamp = now_iso()
    db.collection(EVENTS_COLLECTION).document(event_id).update(
        {
            "status": payload.status.value,
            "updated_at": now_timestamp,
        }
    )

    invalidate_events_cache()
    updated_doc = db.collection(EVENTS_COLLECTION).document(event_id).get()
    return _doc_to_event_document(updated_doc)


@router.get("/{id}/registrations", response_model=List[RegistrationDocument])
def list_event_registrations(
    id: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """View list of registered attendees, teams, and waitlist for the event with resolved user profiles."""
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event_raw = event_doc.to_dict() or {}
    viewer_is_admin = is_admin_user(current_user)
    viewer_uid = get_user_uid(current_user)

    if not viewer_is_admin and event_raw.get("status") in {
        EventStatus.DRAFT.value,
        EventStatus.ARCHIVED.value,
    }:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Event '{id}' not found",
        )

    regs = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
        .stream()
    )

    raw_regs: List[Dict[str, Any]] = []
    all_uids: Set[str] = set()

    for r in regs:
        r_dict = r.to_dict() or {}
        r_dict["id"] = r.id
        raw_regs.append(r_dict)
        if r_dict.get("user_id"):
            all_uids.add(r_dict["user_id"])
        for m in r_dict.get("member_uids") or []:
            if m:
                all_uids.add(m)

    user_profiles: Dict[str, Dict[str, Any]] = {}
    if all_uids:
        user_refs = [db.collection(USERS_COLLECTION).document(uid) for uid in all_uids]
        try:
            user_snaps = db.get_all(user_refs)
            for snap in user_snaps:
                if snap.exists:
                    udata = snap.to_dict() or {}
                    user_profiles[snap.id] = {
                        "id": snap.id,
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
            for uid in all_uids:
                snap = db.collection(USERS_COLLECTION).document(uid).get()
                if snap.exists:
                    udata = snap.to_dict() or {}
                    user_profiles[uid] = {
                        "id": uid,
                        "full_name": udata.get("full_name") or "Club Member",
                        "email": udata.get("email") or "",
                        "avatar_url": udata.get("avatar_url"),
                        "batch_year": udata.get("batch_year"),
                        "tier": udata.get("tier") or "beginner",
                        "role_label": udata.get("role_label"),
                        "bio": udata.get("bio"),
                        "points": (udata.get("points") or {}).get("total", 0),
                    }

    # The attendee list is open to every member, but an attendance note is the
    # admin's own record — often the reason for a disqualification — and the
    # For teams with multiple registrations, resolve true leader consistently
    team_leaders: Dict[str, str] = {}
    for r_dict in raw_regs:
        t_id = r_dict.get("team_id") or (r_dict.get("team_name") and f"name_{r_dict['team_name'].strip().lower()}")
        if not t_id:
            continue
        if r_dict.get("is_team_leader") and t_id not in team_leaders:
            team_leaders[t_id] = r_dict.get("user_id") or ""
        elif t_id not in team_leaders and r_dict.get("member_uids"):
            team_leaders[t_id] = r_dict["member_uids"][0]

    results: List[RegistrationDocument] = []
    for r_dict in raw_regs:
        uid = r_dict.get("user_id") or ""
        member_uids = r_dict.get("member_uids") or ([uid] if uid else [])
        is_own_or_team = bool(viewer_uid and (uid == viewer_uid or viewer_uid in member_uids))
        if not viewer_is_admin:
            r_dict.pop("attendance_note", None)
            r_dict.pop("checked_in_by", None)
            if not is_own_or_team:
                r_dict.pop("invite_code", None)
                r_dict.pop("pending_invites", None)
                r_dict.pop("custom_responses", None)
                r_dict.pop("team_custom_responses", None)
                r_dict.pop("member_responses", None)
                r_dict.pop("submission", None)
        t_id = r_dict.get("team_id") or (r_dict.get("team_name") and f"name_{r_dict['team_name'].strip().lower()}")
        if t_id and t_id in team_leaders:
            r_dict["is_team_leader"] = (uid == team_leaders[t_id])

        def _safe_profile(p: Optional[Dict[str, Any]], target_uid: str) -> Optional[Dict[str, Any]]:
            if not p:
                return None
            if viewer_is_admin or target_uid == viewer_uid:
                return p
            sanitized = dict(p)
            sanitized["email"] = ""
            return sanitized

        r_dict["user_profile"] = _safe_profile(user_profiles.get(uid), uid)
        r_dict["member_profiles"] = [
            _safe_profile(user_profiles.get(m), m) or {"id": m, "full_name": m}
            for m in member_uids
            if m
        ]
        results.append(RegistrationDocument.model_validate(r_dict))

    return results


@router.get(
    "/{id}/registrations/csv",
    summary="Download event attendee attendance roster as CSV (Admin only)",
)
def download_event_attendance_csv(
    id: str,
    status_filter: Optional[str] = Query(None, alias="status"),
    current_user: Dict[str, Any] = Depends(get_admin_user),
):
    """Download CSV file of attendees/registrations with their attendance status and notes."""
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event_data = event_doc.to_dict() or {}
    event_slug = event_data.get("slug") or event_data.get("title") or event_id

    regs = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
        .stream()
    )

    raw_regs: List[Dict[str, Any]] = []
    all_uids: Set[str] = set()

    for r in regs:
        r_dict = r.to_dict() or {}
        r_dict["id"] = r.id
        raw_regs.append(r_dict)
        if r_dict.get("user_id"):
            all_uids.add(r_dict["user_id"])
        for m in r_dict.get("member_uids") or []:
            if m:
                all_uids.add(m)

    user_profiles: Dict[str, Dict[str, Any]] = {}
    if all_uids:
        user_refs = [db.collection(USERS_COLLECTION).document(uid) for uid in all_uids]
        try:
            user_snaps = db.get_all(user_refs)
            for snap in user_snaps:
                if snap.exists:
                    udata = snap.to_dict() or {}
                    user_profiles[snap.id] = {
                        "id": snap.id,
                        "full_name": udata.get("full_name") or "Club Member",
                        "email": udata.get("email") or "",
                        "batch_year": udata.get("batch_year"),
                        "tier": udata.get("tier") or "beginner",
                        "role_label": udata.get("role_label"),
                    }
        except Exception:
            for uid in all_uids:
                snap = db.collection(USERS_COLLECTION).document(uid).get()
                if snap.exists:
                    udata = snap.to_dict() or {}
                    user_profiles[uid] = {
                        "id": uid,
                        "full_name": udata.get("full_name") or "Club Member",
                        "email": udata.get("email") or "",
                        "batch_year": udata.get("batch_year"),
                        "tier": udata.get("tier") or "beginner",
                        "role_label": udata.get("role_label"),
                    }

    filtered_regs = raw_regs
    if status_filter:
        sf = status_filter.strip().lower()
        if sf in ("present", "checked_in"):
            filtered_regs = [r for r in raw_regs if r.get("status") == "checked_in"]
        elif sf in ("absent", "disqualified", "excused", "registered", "waitlisted", "cancelled"):
            filtered_regs = [r for r in raw_regs if r.get("status") == sf]

    status_labels: Dict[str, str] = {
        "checked_in": "Present",
        "absent": "Absent",
        "disqualified": "Disqualified",
        "excused": "Excused",
        "registered": "Registered",
        "waitlisted": "Waitlisted",
        "cancelled": "Cancelled",
    }

    output = io.StringIO()
    output.write("\ufeff")
    writer = csv.writer(output)

    writer.writerow([
        "S.No",
        "Name",
        "Email",
        "User ID",
        "Batch",
        "Registration Type",
        "Team Name",
        "Teammates",
        "SPG ID",
        "Attendance Status",
        "Status Code",
        "Attendance Note",
        "Checked In At",
        "Registered At",
    ])

    for idx, r in enumerate(filtered_regs):
        uid = r.get("user_id") or ""
        uprof = user_profiles.get(uid, {})
        lead_name = uprof.get("full_name") or uid
        email = uprof.get("email") or ""
        batch = f"Batch {uprof.get('batch_year')}" if uprof.get("batch_year") else ""
        is_team = bool(r.get("team_name") or (r.get("member_uids") and len(r["member_uids"]) > 1) or r.get("spg_id"))
        reg_type = "Team" if is_team else "Solo"
        team_name = r.get("team_name") or ""

        teammate_names: List[str] = []
        for mid in r.get("member_uids") or []:
            mprof = user_profiles.get(mid, {})
            mname = mprof.get("full_name") or mid
            memail = mprof.get("email")
            teammate_names.append(f"{mname} ({memail})" if memail else mname)
        teammates_str = "; ".join(teammate_names)

        st_code = r.get("status") or "registered"
        st_label = status_labels.get(st_code, st_code)
        note = r.get("attendance_note") or ""
        checked_in = r.get("checked_in_at") or ""
        registered_at = r.get("registered_at") or ""

        writer.writerow([
            _sanitize_csv_cell(str(idx + 1)),
            _sanitize_csv_cell(lead_name),
            _sanitize_csv_cell(email),
            _sanitize_csv_cell(uid),
            _sanitize_csv_cell(batch),
            _sanitize_csv_cell(reg_type),
            _sanitize_csv_cell(team_name),
            _sanitize_csv_cell(teammates_str),
            _sanitize_csv_cell(r.get("spg_id") or ""),
            _sanitize_csv_cell(st_label),
            _sanitize_csv_cell(st_code),
            _sanitize_csv_cell(note),
            _sanitize_csv_cell(checked_in),
            _sanitize_csv_cell(registered_at),
        ])

    csv_data = output.getvalue()
    clean_name = slugify(event_slug) or "event"
    suffix = status_filter.strip().lower() if status_filter else "all"
    filename = f"{clean_name}_attendance_{suffix}.csv"

    return Response(
        content=csv_data,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-cache",
        },
    )




@router.patch(
    "/{id}/registrations/{reg_id}/attendance",
    response_model=RegistrationDocument,
    summary="Update attendee/SPG attendance status (Admin only)",
)
def update_registration_attendance(
    id: str,
    reg_id: str,
    payload: RegistrationAttendanceUpdateRequest,
    current_user: Dict[str, Any] = Depends(get_admin_user),
):
    """Update attendee/SPG attendance status (Admin only).
    Supports: checked_in (present), absent, disqualified, excused, registered, waitlisted, cancelled.
    If status is changed to checked_in and award_points is True, awards attendance merit points.
    """
    admin_uid = get_user_uid(current_user)
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event = _doc_to_event_document(event_doc)

    reg_ref = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
        .document(reg_id)
    )
    reg_snap = reg_ref.get()
    if not reg_snap.exists:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Registration '{reg_id}' not found for this event",
        )

    reg_data = reg_snap.to_dict() or {}
    now_timestamp = now_iso()
    new_status = payload.status.value

    updates: Dict[str, Any] = {
        "status": new_status,
        "updated_at": now_timestamp,
    }
    if payload.attendance_note is not None:
        updates["attendance_note"] = payload.attendance_note

    if new_status == RegistrationStatus.CHECKED_IN.value:
        updates["checked_in_at"] = now_timestamp
        updates["checked_in_by"] = admin_uid

        if payload.award_points:
            pts = event.points_reward.attendance_points
            attendance_title = f"Event attendance: {event.title or event_id}"[:200]
            occurred_at = _parse_utc(event.schedule.start_time)
            target_uids = reg_data.get("member_uids") or (
                [reg_data.get("user_id")] if reg_data.get("user_id") else []
            )
            award_category = getattr(payload, "category", ContributionCategory.PARTICIPATION) or ContributionCategory.PARTICIPATION
            for target_uid in target_uids:
                try:
                    contribution_service.award_user(
                        db,
                        user_id=target_uid,
                        award=AdminAwardUser(
                            category=award_category,
                            track=_contribution_track(event.points_reward.track),
                            title=attendance_title,
                            points=pts,
                            event_id=event_id,
                            occurred_at=occurred_at,
                        ),
                        admin_id=admin_uid,
                    )
                    _sync_user_points(db, target_uid)
                except ContributionError:
                    pass

    reg_ref.update(updates)

    attendance_records = (
        db.collection(CONTRIBUTIONS_COLLECTION)
        .where("event_id", "==", event_id)
        .stream()
    )
    attendance_titles = {
        f"Event attendance: {event_id}"[:200],
        f"Event attendance: {event.title or event_id}"[:200],
    }
    checked_in_count = len(
        {
            (record.to_dict() or {}).get("user_id")
            for record in attendance_records
            if (record.to_dict() or {}).get("title") in attendance_titles
            and (record.to_dict() or {}).get("status") == "approved"
        }
    )
    db.collection(EVENTS_COLLECTION).document(event_id).update(
        {
            "stats.checked_in_count": checked_in_count,
            "updated_at": now_timestamp,
        }
    )

    fresh_reg = reg_ref.get().to_dict() or {}
    fresh_reg["id"] = reg_id
    _hydrate_single_registration_profiles(fresh_reg)
    return RegistrationDocument.model_validate(fresh_reg)


@router.post(
    "/{id}/registrations/manual",
    response_model=RegistrationDocument,
    summary="Add a participant manually / walk-in to attendance (Admin only)",
)
def add_manual_event_registration(
    id: str,
    payload: ManualRegistrationRequest,
    current_user: Dict[str, Any] = Depends(get_admin_user),
):
    """Add a student to attendance directly even if they haven't RSVPed (Admin only)."""
    admin_uid = get_user_uid(current_user)
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event = _doc_to_event_document(event_doc)

    # 1. Resolve user by UID or email
    target_id = payload.user_id.strip()
    user_doc = db.collection("users").document(target_id).get()
    if not user_doc.exists:
        # Try search by email
        by_email = list(db.collection("users").where("email", "==", target_id.lower()).limit(1).stream())
        if by_email:
            user_doc = by_email[0]
        else:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Student '{target_id}' not found in user directory.",
            )

    udata = user_doc.to_dict() or {}
    target_uid = udata.get("id") or user_doc.id

    regs_ref = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
    )

    # Check if already registered
    existing_regs = list(regs_ref.where("user_id", "==", target_uid).stream())
    if not existing_regs:
        existing_regs = list(regs_ref.where("member_uids", "array_contains", target_uid).stream())

    now_timestamp = now_iso()
    new_status = payload.status.value

    if existing_regs:
        reg_doc = existing_regs[0]
        reg_id = reg_doc.id
        reg_ref = regs_ref.document(reg_id)
        reg_data = reg_doc.to_dict() or {}
        reg_data["status"] = new_status
        reg_data["updated_at"] = now_timestamp
        if payload.attendance_note is not None:
            reg_data["attendance_note"] = payload.attendance_note
        if new_status == RegistrationStatus.CHECKED_IN.value:
            reg_data["checked_in_at"] = now_timestamp
            reg_data["checked_in_by"] = admin_uid
        reg_ref.update({
            "status": new_status,
            "updated_at": now_timestamp,
            "attendance_note": reg_data.get("attendance_note"),
            "checked_in_at": reg_data.get("checked_in_at"),
            "checked_in_by": reg_data.get("checked_in_by"),
        })
    else:
        reg_id = f"reg_{uuid.uuid4().hex[:10]}"
        reg_data = {
            "id": reg_id,
            "event_id": event_id,
            "user_id": target_uid,
            "team_name": None,
            "member_uids": [target_uid],
            "spg_id": None,
            "spg_status": None,
            "status": new_status,
            "checked_in_at": now_timestamp if new_status == RegistrationStatus.CHECKED_IN.value else None,
            "checked_in_by": admin_uid if new_status == RegistrationStatus.CHECKED_IN.value else None,
            "attendance_note": payload.attendance_note or "Walk-in registration",
            "registered_at": now_timestamp,
            "updated_at": now_timestamp,
        }
        regs_ref.document(reg_id).set(reg_data)

        # Update event registered_count
        event_ref = db.collection(EVENTS_COLLECTION).document(event_id)
        event_snap = event_ref.get()
        fresh_stats = (event_snap.to_dict() or {}).get("stats", {})
        current_reg_count = int(fresh_stats.get("registered_count", 0))
        event_ref.update({
            "stats.registered_count": current_reg_count + 1,
            "updated_at": now_timestamp,
        })

    # Award points if checked_in and requested
    if new_status == RegistrationStatus.CHECKED_IN.value and payload.award_points:
        pts = event.points_reward.attendance_points
        if pts:
            attendance_title = f"Event attendance: {event.title or event_id}"[:200]
            occurred_at = _parse_utc(event.schedule.start_time)
            award_category = getattr(payload, "category", ContributionCategory.PARTICIPATION) or ContributionCategory.PARTICIPATION
            try:
                contribution_service.award_user(
                    db,
                    user_id=target_uid,
                    award=AdminAwardUser(
                        category=award_category,
                        track=_contribution_track(event.points_reward.track),
                        title=attendance_title,
                        points=pts,
                        event_id=event_id,
                        occurred_at=occurred_at,
                    ),
                    admin_id=admin_uid,
                )
                _sync_user_points(db, target_uid)
            except ContributionError:
                pass

    # Recalculate checked-in count
    attendance_records = (
        db.collection(CONTRIBUTIONS_COLLECTION)
        .where("event_id", "==", event_id)
        .stream()
    )
    attendance_titles = {
        f"Event attendance: {event_id}"[:200],
        f"Event attendance: {event.title or event_id}"[:200],
    }
    checked_in_count = len(
        {
            (record.to_dict() or {}).get("user_id")
            for record in attendance_records
            if (record.to_dict() or {}).get("title") in attendance_titles
            and (record.to_dict() or {}).get("status") == "approved"
        }
    )
    db.collection(EVENTS_COLLECTION).document(event_id).update(
        {
            "stats.checked_in_count": checked_in_count,
            "updated_at": now_timestamp,
        }
    )

    prof = {
        "id": target_uid,
        "full_name": udata.get("full_name") or "Club Member",
        "email": udata.get("email") or "",
        "avatar_url": udata.get("avatar_url"),
        "batch_year": udata.get("batch_year"),
        "tier": udata.get("tier") or "beginner",
        "role_label": udata.get("role_label"),
        "bio": udata.get("bio"),
        "points": (udata.get("points") or {}).get("total", 0),
    }
    reg_data["id"] = reg_id
    reg_data["user_profile"] = prof
    reg_data["member_profiles"] = [prof]
    return RegistrationDocument.model_validate(reg_data)


@router.post("/{id}/attendance/roll-call", response_model=RollCallResponse)
def submit_attendance_roll_call(
    id: str,
    payload: RollCallRequest,
    current_user: Dict[str, Any] = Depends(get_admin_user),
):
    """Roll Call Check-in: marks attendance and awards attendance points via contributions ledger (Admin only)."""
    admin_uid = get_user_uid(current_user)
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event = _doc_to_event_document(event_doc)

    regs_ref = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
    )
    all_regs = list(regs_ref.stream())

    awarded_uids: List[str] = []
    failed_uids: List[str] = []
    now_timestamp = now_iso()
    pts = event.points_reward.attendance_points
    attendance_title = f"Event attendance: {event.title or event_id}"[:200]
    occurred_at = _parse_utc(event.schedule.start_time)
    award_category = getattr(payload, "category", ContributionCategory.PARTICIPATION) or ContributionCategory.PARTICIPATION

    for attendee_uid in payload.attendee_uids:
        matched_reg = None
        for r in all_regs:
            r_data = r.to_dict() or {}
            if r_data.get("status") in {
                RegistrationStatus.REGISTERED.value,
                RegistrationStatus.CHECKED_IN.value,
            } and (
                r_data.get("user_id") == attendee_uid
                or attendee_uid in r_data.get("member_uids", [])
            ):
                matched_reg = r
                break

        if not matched_reg:
            failed_uids.append(attendee_uid)
            continue

        awarded_uids.append(attendee_uid)

        # A zero-point record still provides an idempotent attendance audit trail.
        try:
            contribution_service.award_user(
                db,
                user_id=attendee_uid,
                award=AdminAwardUser(
                    category=award_category,
                    track=_contribution_track(event.points_reward.track),
                    title=attendance_title,
                    points=pts if payload.award_points else 0,
                    event_id=event_id,
                    occurred_at=occurred_at,
                ),
                admin_id=admin_uid,
            )
            _sync_user_points(db, attendee_uid)
        except ContributionError:
            failed_uids.append(attendee_uid)
            awarded_uids.remove(attendee_uid)
            continue

        matched_reg.reference.update(
            {
                "status": RegistrationStatus.CHECKED_IN.value,
                "checked_in_at": now_timestamp,
                "checked_in_by": admin_uid,
            }
        )

    attendance_records = (
        db.collection(CONTRIBUTIONS_COLLECTION)
        .where("event_id", "==", event_id)
        .stream()
    )
    checked_in_count = len(
        {
            (record.to_dict() or {}).get("user_id")
            for record in attendance_records
            if (record.to_dict() or {}).get("title") == attendance_title
            and (record.to_dict() or {}).get("status") == "approved"
        }
    )
    db.collection(EVENTS_COLLECTION).document(event_id).update(
        {
            "stats.checked_in_count": checked_in_count,
            "updated_at": now_timestamp,
        }
    )

    return RollCallResponse(
        event_id=event_id,
        checked_in_count=checked_in_count,
        points_awarded_per_user=pts if payload.award_points else 0,
        awarded_uids=awarded_uids,
        failed_uids=failed_uids,
    )


@router.post("/{id}/winners", response_model=EventDocument)
def set_event_winners(
    id: str,
    payload: EventWinnersUpdateRequest,
    current_user: Dict[str, Any] = Depends(get_admin_user),
):
    """Set or update post-event winners list on the event document (Admin only)."""
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id

    now_timestamp = now_iso()
    winners_data = [w.model_dump() for w in payload.winners]
    db.collection(EVENTS_COLLECTION).document(event_id).update(
        {
            "winners": winners_data,
            "updated_at": now_timestamp,
        }
    )

    invalidate_events_cache()
    updated_doc = db.collection(EVENTS_COLLECTION).document(event_id).get()
    return _doc_to_event_document(updated_doc)


@router.post("/{id}/award-winners", response_model=WinnerAwardResponse)
def award_event_winners(
    id: str,
    payload: WinnerAwardRequest,
    current_user: Dict[str, Any] = Depends(get_admin_user),
):
    """Award competition winner points and recognition via contributions ledger (Admin only)."""
    admin_uid = get_user_uid(current_user)
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event = _doc_to_event_document(event_doc)

    total_points = 0
    occurred_at = _parse_utc(event.schedule.start_time)

    for winner in payload.winners:
        try:
            contribution_service.award_user(
                db,
                user_id=winner.user_uid,
                award=AdminAwardUser(
                    category=ContributionCategory.ACHIEVEMENT,
                    track=_contribution_track(event.points_reward.track),
                    title=f"Event winner rank {winner.rank}: {event.title or event_id}"[:200],
                    description=(
                        f"{event.title}: {winner.note}" if winner.note else event.title
                    )[:2000],
                    points=winner.points,
                    event_id=event_id,
                    occurred_at=occurred_at,
                ),
                admin_id=admin_uid,
            )
            _sync_user_points(db, winner.user_uid)
            total_points += winner.points
        except ContributionError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc

    return WinnerAwardResponse(
        event_id=event_id,
        awarded_count=len(payload.winners),
        total_points=total_points,
    )


@router.get("/{id}/feedback", response_model=FeedbackSummaryResponse)
def get_event_feedback_summary(
    id: str,
    current_user: Dict[str, Any] = Depends(get_admin_user),
):
    """View all feedback records and calculated ratings breakdown (Admin only)."""
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id

    feedbacks_stream = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(FEEDBACK_SUBCOLLECTION)
        .stream()
    )

    fb_list: List[FeedbackDocument] = []
    for f in feedbacks_stream:
        f_data = f.to_dict() or {}
        fb_list.append(FeedbackDocument.model_validate(f_data))

    total = len(fb_list)
    avg_overall = sum(f.rating_overall for f in fb_list) / total if total > 0 else 0.0
    avg_content = sum(f.rating_content for f in fb_list) / total if total > 0 else 0.0
    avg_org = sum(f.rating_organization for f in fb_list) / total if total > 0 else 0.0

    return FeedbackSummaryResponse(
        event_id=event_id,
        total_feedbacks=total,
        average_overall=round(avg_overall, 2),
        average_content=round(avg_content, 2),
        average_organization=round(avg_org, 2),
        feedbacks=fb_list,
    )




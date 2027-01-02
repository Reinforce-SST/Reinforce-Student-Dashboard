"""Hackathon track selection, project submissions, idea attachment, and comprehensive exports."""

import logging

from .common import *  # noqa: F401,F403

logger = logging.getLogger(__name__)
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

# --- Advanced Hackathon Operations Endpoints ---


@router.patch("/{id}/registrations/{reg_id}/track")
def update_registration_track(
    id: str,
    reg_id: str,
    payload: UpdateRegistrationTrackRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Switch track for a registration (Team lead or Admin only, enforcing max_teams in transaction)."""
    user_uid = get_user_uid(current_user)
    is_admin = is_admin_user(current_user)
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event_data = event_doc.to_dict() or {}
    event = EventDocument.model_validate({**event_data, "id": event_id})

    if event.status in {EventStatus.DRAFT.value, EventStatus.ARCHIVED.value} and not is_admin:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Event not found",
        )

    clean_track_id = payload.selected_track_id.strip() if payload.selected_track_id else None
    target_track = None
    if clean_track_id:
        target_track = next((t for t in (event.event_tracks or []) if t.track_id == clean_track_id), None)
        if not target_track:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Track '{clean_track_id}' not found in event tracks.",
            )

    regs_ref = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
    )
    reg_ref = regs_ref.document(reg_id)
    now_timestamp = now_iso()

    def switch_track(transaction):
        r_snap = reg_ref.get(transaction=transaction)
        if not r_snap.exists:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Registration not found")
        r_data = r_snap.to_dict() or {}
        
        is_member = (
            user_uid == r_data.get("user_id")
            or user_uid in (r_data.get("member_uids") or [])
        )
        if not is_admin and not is_member:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only a registered team member or an admin can switch tracks.",
            )

        # Disallow track change only if the event explicitly blocks changes AND a track was already previously chosen
        if not is_admin and not event.allow_open_track_change and r_data.get("selected_track_id"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Track changes are not permitted for this event.",
            )

        # Check deadline if not admin
        if not is_admin and event.schedule.registration_deadline:
            dl = _parse_utc(event.schedule.registration_deadline)
            if datetime.now(timezone.utc) > dl:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Registration deadline has passed; tracks can no longer be changed.",
                )

        if target_track and target_track.max_teams:
            track_regs = list(transaction.get(regs_ref.where("selected_track_id", "==", clean_track_id)))
            active_track_teams = sum(1 for d in track_regs if d.id != reg_id and _active_registration(d.to_dict() or {}))
            if active_track_teams >= target_track.max_teams:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Track '{target_track.name}' has reached its maximum capacity of {target_track.max_teams} teams.",
                )

        transaction.update(reg_ref, {"selected_track_id": clean_track_id, "updated_at": now_timestamp})

    run_event_transaction(switch_track)
    return {"success": True, "selected_track_id": clean_track_id or ""}


@router.post("/{id}/my-registration/submission")
def submit_event_project(
    id: str,
    payload: EventSubmissionRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Submit project deliverables (GitHub repo, slides, demo link, paper link, notes)."""
    user_uid = get_user_uid(current_user)
    is_admin = is_admin_user(current_user)
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event_data = event_doc.to_dict() or {}
    event = EventDocument.model_validate({**event_data, "id": event_id})

    if event.status in {EventStatus.DRAFT.value, EventStatus.ARCHIVED.value} and not is_admin:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Event not found",
        )

    # Check timeline for submission deadlines
    now_dt = datetime.now(timezone.utc)
    if not is_admin and event.timeline:
        for t in event.timeline:
            if t.is_submission_deadline:
                deadline_dt = _parse_utc(t.end_time or t.start_time)
                if now_dt > deadline_dt:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Submission deadline for '{t.title}' has expired.",
                    )

    regs_ref = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
    )
    my_regs = _registrations_for_user(regs_ref, user_uid)

    active_regs = [r for r in my_regs if _active_registration(r.to_dict() or {})]
    if not active_regs:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="You do not have an active registration for this event.",
        )

    reg_doc = active_regs[0]
    reg_data = reg_doc.to_dict() or {}
    now_timestamp = now_iso()

    # Enforce that required team questions must be filled before submitting deliverables
    custom_fields = event.custom_registration_fields or []
    reg_custom_responses = dict(reg_data.get("custom_responses") or {})
    sub_custom_fields = payload.custom_fields or {}
    for cf in custom_fields:
        if cf.applies_to == "team" and cf.required:
            val = sub_custom_fields.get(cf.field_id)
            if val is None or (isinstance(val, str) and not val.strip()):
                val = reg_custom_responses.get(cf.field_id)
            if val is None or (isinstance(val, str) and not val.strip()):
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail=f"'{cf.label}' is required for your team before submitting deliverables. Please provide a value.",
                )
            if val is not None:
                reg_custom_responses[cf.field_id] = val

    sub_dict = {
        "repo_url": payload.repo_url,
        "slides_url": payload.slides_url,
        "demo_url": payload.demo_url,
        "paper_link": payload.paper_link,
        "notes": payload.notes,
        "problem_statement_id": payload.problem_statement_id,
        "custom_fields": payload.custom_fields or {},
        "submitted_at": now_timestamp,
        "submitted_by": user_uid,
    }

    update_payload: Dict[str, Any] = {
        "submission": sub_dict,
        "custom_responses": reg_custom_responses,
        "updated_at": now_timestamp,
    }
    if payload.problem_statement_id is not None:
        update_payload["idea_id"] = payload.problem_statement_id
        update_payload["problem_statement_id"] = payload.problem_statement_id

    reg_doc.reference.update(update_payload)

    # Refinement 3: Sync submission across all registration docs in member_uids
    member_list = reg_data.get("member_uids") or []
    for m_uid in member_list:
        if m_uid != reg_doc.id:
            m_docs = _user_own_registrations(regs_ref, m_uid)
            for m_snap in m_docs:
                if m_snap.id != reg_doc.id:
                    m_snap.reference.update(update_payload)

    # Sync idea to linked SPG if problem_statement_id was provided
    if payload.problem_statement_id is not None:
        spg_id = reg_data.get("spg_id")
        if not spg_id and reg_data.get("team_name"):
            matched_spgs = list(db.collection("spgs").where("event_id", "==", event_id).where("name", "==", reg_data.get("team_name")).limit(1).get())
            if matched_spgs:
                spg_id = matched_spgs[0].id
        if spg_id:
            try:
                db.collection("spgs").document(spg_id).update({
                    "idea_id": payload.problem_statement_id or None,
                    "updated_at": now_timestamp,
                })
            except Exception as e:
                logger.warning("Failed to sync idea to SPG %s: %s", spg_id, e)

    # Auto-update matrix cells for submission and idea columns if they exist
    raw_columns: List[Dict[str, Any]] = event_data.get("matrix_columns") or []
    sub_col = next((c for c in raw_columns if c.get("object_schema_type") == MatrixSchemaType.SUBMISSION.value), None)
    idea_col = next((c for c in raw_columns if c.get("object_schema_type") == MatrixSchemaType.IDEA_JAR_ASSIGNMENT.value), None)
    matrix_cells = event_data.get("matrix_cells") or {}
    matrix_needs_update = False
    all_member_uids = reg_data.get("member_uids") or [reg_data.get("user_id")]

    if sub_col:
        sub_col_id = sub_col.get("column_id")
        cell_val = {
            "schema_type": MatrixSchemaType.SUBMISSION.value,
            "repo_url": payload.repo_url,
            "paper_link": payload.paper_link or payload.demo_url or payload.slides_url,
            "score": None,
        }
        for m_uid in all_member_uids:
            if m_uid:
                matrix_cells.setdefault(m_uid, {})[sub_col_id] = cell_val
        matrix_needs_update = True

    if idea_col and payload.problem_statement_id:
        idea_col_id = idea_col.get("column_id")
        idea_doc = db.collection("ideas").document(payload.problem_statement_id).get()
        if idea_doc.exists:
            idata = idea_doc.to_dict() or {}
            idea_cell_val = {
                "schema_type": MatrixSchemaType.IDEA_JAR_ASSIGNMENT.value,
                "idea_id": payload.problem_statement_id,
                "idea_title": idata.get("title") or "Idea",
                "track": str(idata.get("track") or "general"),
                "spg_id": reg_data.get("spg_id"),
                "spg_name": reg_data.get("team_name"),
            }
            for m_uid in all_member_uids:
                if m_uid:
                    matrix_cells.setdefault(m_uid, {})[idea_col_id] = idea_cell_val
            matrix_needs_update = True

    if matrix_needs_update:
        db.collection(EVENTS_COLLECTION).document(event_id).update({
            "matrix_cells": matrix_cells,
            "updated_at": now_timestamp,
        })

    return {"success": True, "submission": sub_dict}



@router.post("/{id}/my-registration/idea")
def attach_registration_idea(
    id: str,
    payload: AttachRegistrationIdeaRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Attach, change, or remove an Idea Jar problem statement for the member's registered team."""
    user_uid = get_user_uid(current_user)
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event_data = event_doc.to_dict() or {}

    regs_ref = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
    )
    my_regs = _registrations_for_user(regs_ref, user_uid)

    active_regs = [r for r in my_regs if _active_registration(r.to_dict() or {})]
    if not active_regs:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="You do not have an active registration for this event.",
        )

    reg_doc = active_regs[0]
    reg_data = reg_doc.to_dict() or {}
    now_timestamp = now_iso()

    idea_data = {}
    if payload.idea_id:
        idea_doc = db.collection("ideas").document(payload.idea_id).get()
        if not idea_doc.exists:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Idea '{payload.idea_id}' not found.",
            )
        idea_data = idea_doc.to_dict() or {}
        idea_data["id"] = idea_doc.id

    sub_data = reg_data.get("submission") or {}
    if payload.idea_id:
        sub_data["problem_statement_id"] = payload.idea_id
    elif "problem_statement_id" in sub_data:
        sub_data["problem_statement_id"] = None

    reg_doc.reference.update({
        "idea_id": payload.idea_id if payload.idea_id else None,
        "problem_statement_id": payload.idea_id if payload.idea_id else None,
        "submission": sub_data,
        "updated_at": now_timestamp,
    })

    # Sync idea to other squad teammates in member_uids
    member_list = reg_data.get("member_uids") or []
    for m_uid in member_list:
        if m_uid != reg_doc.id:
            m_docs = _user_own_registrations(regs_ref, m_uid)
            for m_snap in m_docs:
                if m_snap.id != reg_doc.id:
                    m_sub = (m_snap.to_dict() or {}).get("submission") or {}
                    if payload.idea_id:
                        m_sub["problem_statement_id"] = payload.idea_id
                    elif "problem_statement_id" in m_sub:
                        m_sub["problem_statement_id"] = None
                    m_snap.reference.update({
                        "idea_id": payload.idea_id if payload.idea_id else None,
                        "problem_statement_id": payload.idea_id if payload.idea_id else None,
                        "submission": m_sub,
                        "updated_at": now_timestamp,
                    })

    # Sync to linked SPG
    spg_id = reg_data.get("spg_id")
    if not spg_id and reg_data.get("team_name"):
        matched_spgs = list(db.collection("spgs").where("event_id", "==", event_id).where("name", "==", reg_data.get("team_name")).limit(1).get())
        if matched_spgs:
            spg_id = matched_spgs[0].id
    if spg_id:
        try:
            db.collection("spgs").document(spg_id).update({
                "idea_id": payload.idea_id if payload.idea_id else None,
                "updated_at": now_timestamp,
            })
        except Exception as e:
            print(f"Warning: Failed to sync idea to SPG {spg_id}: {e}")

    # Sync Event Matrix
    raw_columns: List[Dict[str, Any]] = event_data.get("matrix_columns") or []
    idea_col = next((c for c in raw_columns if c.get("object_schema_type") == MatrixSchemaType.IDEA_JAR_ASSIGNMENT.value), None)
    if idea_col:
        idea_col_id = idea_col.get("column_id")
        matrix_cells = event_data.get("matrix_cells") or {}
        all_member_uids = reg_data.get("member_uids") or [reg_data.get("user_id")]
        for m_uid in all_member_uids:
            if m_uid:
                if payload.idea_id:
                    matrix_cells.setdefault(m_uid, {})[idea_col_id] = {
                        "schema_type": MatrixSchemaType.IDEA_JAR_ASSIGNMENT.value,
                        "idea_id": payload.idea_id,
                        "idea_title": idea_data.get("title") or "Idea",
                        "track": str(idea_data.get("track") or "general"),
                        "spg_id": spg_id,
                        "spg_name": reg_data.get("team_name"),
                    }
                else:
                    if m_uid in matrix_cells and idea_col_id in matrix_cells[m_uid]:
                        matrix_cells[m_uid][idea_col_id] = None
        db.collection(EVENTS_COLLECTION).document(event_id).update({
            "matrix_cells": matrix_cells,
            "updated_at": now_timestamp,
        })

    return {
        "success": True,
        "idea_id": payload.idea_id,
        "idea": idea_data,
    }



@router.patch("/{id}/my-registration/custom-responses")
def update_member_custom_responses(
    id: str,
    payload: UpdateMemberCustomResponsesRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Update individual custom intake responses (e.g. Mess Vendor, T-Shirt) for the authenticated member."""
    user_uid = get_user_uid(current_user)
    is_admin = is_admin_user(current_user)
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event_data = event_doc.to_dict() or {}
    event = EventDocument.model_validate({**event_data, "id": event_id})

    if event.status in {EventStatus.DRAFT.value, EventStatus.ARCHIVED.value} and not is_admin:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Event not found",
        )

    regs_ref = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
    )
    my_regs = _registrations_for_user(regs_ref, user_uid)

    active_regs = [r for r in my_regs if _active_registration(r.to_dict() or {})]
    if not active_regs:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="You do not have an active registration for this event.",
        )

    reg_doc = active_regs[0]
    reg_data = reg_doc.to_dict() or {}
    now_timestamp = now_iso()

    custom_fields = event.custom_registration_fields or []
    custom_responses = reg_data.get("custom_responses") or {}
    member_responses = reg_data.get("member_responses") or {}
    user_responses = member_responses.get(user_uid) or {}

    for k, v in payload.responses.items():
        f_def = next((f for f in custom_fields if f.field_id == k), None)
        if f_def and f_def.field_type == "select" and f_def.options:
            if v is not None and str(v) not in f_def.options:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail=f"Value for '{f_def.label}' must be one of: {', '.join(f_def.options)}",
                )
        user_responses[k] = v
        # If field applies to team or this is a solo registration, also sync into custom_responses
        if (f_def and f_def.applies_to == "team") or event.participation.mode.value == "solo":
            custom_responses[k] = v

    member_responses[user_uid] = user_responses
    update_data = {
        "member_responses": member_responses,
        "custom_responses": custom_responses,
        "updated_at": now_timestamp,
    }
    reg_doc.reference.update(update_data)

    # Sync team custom responses across teammates in member_uids
    member_list = reg_data.get("member_uids") or []
    for m_uid in member_list:
        if m_uid != reg_doc.id:
            m_docs = _user_own_registrations(regs_ref, m_uid)
            for m_snap in m_docs:
                if m_snap.id != reg_doc.id:
                    m_snap.reference.update({
                        "custom_responses": custom_responses,
                        "updated_at": now_timestamp,
                    })

    return {"success": True, "responses": user_responses, "custom_responses": custom_responses}


@router.get("/{id}/export/comprehensive")
def export_comprehensive_event_data(
    id: str,
    format: str = Query("csv", pattern="^(csv|json)$"),
    include_matrix: bool = True,
    only_checked_in: bool = False,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Export complete participant rosters, custom intake responses, submissions, tracks, and matrix scores."""
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event_data = event_doc.to_dict() or {}

    if not _check_matrix_access(event_data, current_user, require_edit=True):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to export this event's operational data.",
        )

    event_title = event_data.get("title") or "Event"
    event_tracks = event_data.get("event_tracks") or []
    track_name_map = {t.get("track_id"): t.get("name") for t in event_tracks if t.get("track_id")}
    custom_fields = event_data.get("custom_registration_fields") or []
    matrix_cells = event_data.get("matrix_cells") or {}
    raw_columns: List[Dict[str, Any]] = event_data.get("matrix_columns") or []

    # Query registrations
    regs = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
        .stream()
    )

    all_uids: Set[str] = set()
    raw_regs: List[Dict[str, Any]] = []
    for r in regs:
        d = r.to_dict() or {}
        d["id"] = r.id
        if d.get("status") == RegistrationStatus.CANCELLED.value:
            continue
        if only_checked_in and d.get("status") != RegistrationStatus.CHECKED_IN.value:
            continue
        raw_regs.append(d)
        if d.get("user_id"):
            all_uids.add(d["user_id"])
        for m in d.get("member_uids") or []:
            if m:
                all_uids.add(m)

    # Batch resolve profiles
    user_profiles: Dict[str, Dict[str, Any]] = {}
    if all_uids:
        user_refs = [db.collection(USERS_COLLECTION).document(uid) for uid in all_uids]
        try:
            for snap in db.get_all(user_refs):
                if snap.exists:
                    udata = snap.to_dict() or {}
                    user_profiles[snap.id] = {
                        "full_name": udata.get("full_name") or "Member",
                        "email": udata.get("email") or "",
                        "batch_year": udata.get("batch_year"),
                    }
        except Exception:
            for uid in all_uids:
                snap = db.collection(USERS_COLLECTION).document(uid).get()
                if snap.exists:
                    udata = snap.to_dict() or {}
                    user_profiles[uid] = {
                        "full_name": udata.get("full_name") or "Member",
                        "email": udata.get("email") or "",
                        "batch_year": udata.get("batch_year"),
                    }

    rows: List[Dict[str, Any]] = []
    for r_dict in raw_regs:
        reg_id = r_dict.get("id")
        team_name = r_dict.get("team_name")
        selected_track = track_name_map.get(r_dict.get("selected_track_id"), r_dict.get("selected_track_id") or "")
        reg_status = r_dict.get("status") or "registered"
        invite_code = r_dict.get("invite_code") or ""
        sub = r_dict.get("submission") or {}
        spg_id = r_dict.get("spg_id") or ""
        custom_responses = r_dict.get("custom_responses") or {}
        member_responses = r_dict.get("member_responses") or {}

        member_list = r_dict.get("member_uids") or []
        if r_dict.get("user_id") and r_dict["user_id"] not in member_list:
            member_list = [r_dict["user_id"]] + member_list
        if not member_list and r_dict.get("user_id"):
            member_list = [r_dict["user_id"]]

        for uid in member_list:
            prof = user_profiles.get(uid, {})
            u_cells = matrix_cells.get(uid) or {}

            row: Dict[str, Any] = {
                "reg_id": reg_id,
                "team_name": team_name or "Solo",
                "user_id": uid,
                "user_name": prof.get("full_name") or f"Member {uid[:6]}",
                "email": prof.get("email") or "",
                "batch_year": prof.get("batch_year") or "",
                "status": reg_status,
                "selected_track": selected_track,
                "invite_code": invite_code,
                "spg_id": spg_id,
                "submission_repo_url": sub.get("repo_url") or "",
                "submission_slides_url": sub.get("slides_url") or "",
                "submission_demo_url": sub.get("demo_url") or "",
                "submission_paper_link": sub.get("paper_link") or "",
                "submission_notes": sub.get("notes") or "",
            }

            for f in custom_fields:
                f_id = f.get("field_id")
                if f.get("applies_to") == "individual":
                    f_val = member_responses.get(uid, {}).get(f_id)
                    if f_val is None:
                        f_val = custom_responses.get(f_id)
                else:
                    f_val = custom_responses.get(f_id)
                row[f"custom_{f_id}"] = f_val if f_val is not None else ""

            if include_matrix:
                for col in raw_columns:
                    c_id = col.get("column_id")
                    c_val = u_cells.get(c_id)
                    if isinstance(c_val, dict):
                        if c_val.get("schema_type") == "submission":
                            c_val = c_val.get("score")
                        elif c_val.get("schema_type") == "feedback":
                            c_val = f"{c_val.get('rating')} stars - {c_val.get('notes') or ''}"
                        elif c_val.get("schema_type") == "role_assignment":
                            c_val = c_val.get("role_title")
                        elif c_val.get("schema_type") == "contribution_assignment":
                            c_val = f"{c_val.get('points')} pts"
                    row[f"matrix_{c_id}"] = c_val if c_val is not None else ""

            rows.append(row)

    if format == "json":
        return JSONResponse(content={"event_id": event_id, "event_title": event_title, "rows": rows, "total": len(rows)})

    output = io.StringIO()
    if rows:
        headers = list(rows[0].keys())
        writer = csv.DictWriter(output, fieldnames=headers)
        writer.writeheader()
        for r in rows:
            sanitized = {k: _sanitize_csv_cell(v) for k, v in r.items()}
            writer.writerow(sanitized)
    else:
        writer = csv.writer(output)
        writer.writerow(["reg_id", "team_name", "user_id", "user_name", "email", "status"])

    output.seek(0)
    filename = f"event-{event_id}-comprehensive.csv"
    return Response(
        content=output.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-cache",
        },
    )


"""Event Matrix grid, column CRUD, batch updates, and attendance endpoints."""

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

# --- Event Matrix Endpoints ---


@router.get("/{id}/matrix", response_model=EventMatrixResponse)
def get_event_matrix(
    id: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Retrieve hydrated Event Matrix (RSVP attendees, columns, and matrix cells)."""
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event_data = event_doc.to_dict() or {}

    if not _check_matrix_access(event_data, current_user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to view this event's matrix.",
        )

    is_admin = is_admin_user(current_user)
    volunteer_uids: List[str] = event_data.get("matrix_access_uids") or []
    raw_columns: List[Dict[str, Any]] = event_data.get("matrix_columns") or []
    matrix_cells: Dict[str, Dict[str, Any]] = event_data.get("matrix_cells") or {}

    has_edit_access = is_admin or (bool(current_user) and get_user_uid(current_user) in volunteer_uids)
    matrix_is_public = bool(event_data.get("matrix_is_public", False))
    matrix_is_pinned = bool(event_data.get("matrix_is_pinned", False))

    # Automatic Default Column for Event Attendance Contribution
    reward_config = event_data.get("points_reward") or {}
    attendance_pts = reward_config.get("attendance_points", 0)
    track = reward_config.get("track", "general")
    event_title = event_data.get("title") or "Event"

    has_attendance_col = any(c.get("column_id") == "col_attendance_points" for c in raw_columns)
    if not has_attendance_col:
        raw_columns.insert(
            0,
            {
                "column_id": "col_attendance_points",
                "title": "Attendance Points",
                "column_type": MatrixColumnType.OBJECT.value,
                "object_schema_type": MatrixSchemaType.CONTRIBUTION_ASSIGNMENT.value,
            },
        )

    # Automatic Track Column
    event_tracks = event_data.get("event_tracks") or []
    track_name_map = {t.get("track_id"): t.get("name") for t in event_tracks if t.get("track_id")}
    if event_tracks and not any(c.get("column_id") == "col_event_track" for c in raw_columns):
        raw_columns.append(
            {
                "column_id": "col_event_track",
                "title": "Track",
                "column_type": MatrixColumnType.TEXT.value,
            }
        )

    # Automatic Custom Intake Columns
    custom_fields = event_data.get("custom_registration_fields") or []
    for f in custom_fields:
        f_id = f.get("field_id")
        if f.get("sync_to_matrix", True) and f_id:
            col_id = f"col_custom_{f_id}"
            if not any(c.get("column_id") == col_id for c in raw_columns):
                raw_columns.append(
                    {
                        "column_id": col_id,
                        "title": f.get("label") or f_id,
                        "column_type": MatrixColumnType.TEXT.value,
                    }
                )

    # Automatic SPG Cluster and Problem Statement Columns for Team Events
    participation_info = event_data.get("participation") or {}
    if participation_info.get("mode") == "team":
        if not any(
            c.get("column_id") == "col_spg_assignment"
            or c.get("object_schema_type") == MatrixSchemaType.SPG_ASSIGNMENT.value
            for c in raw_columns
        ):
            raw_columns.append(
                {
                    "column_id": "col_spg_assignment",
                    "title": "SPG Cluster",
                    "column_type": MatrixColumnType.OBJECT.value,
                    "object_schema_type": MatrixSchemaType.SPG_ASSIGNMENT.value,
                }
            )
        if not any(
            c.get("column_id") == "col_idea_jar_assignment"
            or c.get("object_schema_type") == MatrixSchemaType.IDEA_JAR_ASSIGNMENT.value
            for c in raw_columns
        ):
            raw_columns.append(
                {
                    "column_id": "col_idea_jar_assignment",
                    "title": "Problem Statement",
                    "column_type": MatrixColumnType.OBJECT.value,
                    "object_schema_type": MatrixSchemaType.IDEA_JAR_ASSIGNMENT.value,
                }
            )

    columns = [MatrixColumnDef.model_validate(c) for c in raw_columns]

    # Query all registrations for this event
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

    for v in volunteer_uids:
        if v:
            all_uids.add(v)

    # Batch-fetch user profiles to eliminate N+1 reads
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
                    }

    # Fetch SPGs linked to this event
    event_spgs_raw: List[Dict[str, Any]] = []
    user_to_spg_map: Dict[str, Dict[str, Any]] = {}
    try:
        spg_docs = db.collection(SPGS_COLLECTION).where("event_id", "==", event_id).stream()
        for doc in spg_docs:
            s_data = doc.to_dict() or {}
            s_data["id"] = doc.id
            event_spgs_raw.append(s_data)
            spg_id = doc.id
            spg_name = s_data.get("name") or "SPG"
            spg_status = s_data.get("status") or "active"
            idea_id = s_data.get("idea_id")

            lead_id = s_data.get("lead_id")
            if lead_id:
                user_to_spg_map[lead_id] = {
                    "spg_id": spg_id,
                    "spg_name": spg_name,
                    "spg_status": spg_status,
                    "role": "lead",
                    "idea_id": idea_id,
                }
            for m_id in s_data.get("member_ids") or []:
                if m_id and m_id not in user_to_spg_map:
                    user_to_spg_map[m_id] = {
                        "spg_id": spg_id,
                        "spg_name": spg_name,
                        "spg_status": spg_status,
                        "role": "member",
                        "idea_id": idea_id,
                    }
    except Exception:
        pass

    # Fetch Approved Ideas for Idea Jar assignments
    approved_ideas_raw: List[Dict[str, Any]] = []
    idea_by_id_map: Dict[str, Dict[str, Any]] = {}
    try:
        ideas_by_id: Dict[str, Any] = {}
        for field in ("is_verified", "is_approved"):
            for doc in db.collection(IDEAS_COLLECTION).where(field, "==", True).stream():
                ideas_by_id[doc.id] = doc
        if not ideas_by_id:
            for doc in db.collection(IDEAS_COLLECTION).limit(50).stream():
                ideas_by_id[doc.id] = doc
        for i_id, doc in ideas_by_id.items():
            idata = doc.to_dict() or {}
            idea_obj = {
                "id": i_id,
                "title": idata.get("title") or "Idea",
                "track": str(idata.get("track") or "misc"),
                "description": idata.get("description") or "",
            }
            approved_ideas_raw.append(idea_obj)
            idea_by_id_map[i_id] = idea_obj
    except Exception:
        pass

    # Hydrate attendee rows
    rows: List[MatrixRowHydrated] = []
    seen_uids: Set[str] = set()

    for r_dict in raw_regs:
        if r_dict.get("status") == RegistrationStatus.CANCELLED.value:
            continue
        reg_status = r_dict.get("status", RegistrationStatus.REGISTERED.value)
        team_name = r_dict.get("team_name")
        member_list = r_dict.get("member_uids") or []
        if r_dict.get("user_id") and r_dict["user_id"] not in member_list:
            member_list = [r_dict["user_id"]] + member_list
        if not member_list and r_dict.get("user_id"):
            member_list = [r_dict["user_id"]]

        for uid in member_list:
            if not uid or uid in seen_uids:
                continue
            seen_uids.add(uid)
            prof = user_profiles.get(uid, {})
            u_cells = matrix_cells.get(uid) or {}
            hydrated_cells: Dict[str, Any] = {}
            for col in columns:
                val = u_cells.get(col.column_id, None)
                if col.column_id == "col_attendance_points" and val is None:
                    if reg_status == RegistrationStatus.CHECKED_IN.value and attendance_pts > 0:
                        val = {
                            "schema_type": MatrixSchemaType.CONTRIBUTION_ASSIGNMENT.value,
                            "category": ContributionCategory.PARTICIPATION.value,
                            "track": track,
                            "points": attendance_pts,
                            "title": f"Event Attendance: {event_title}"[:200],
                            "description": f"Standard attendance contribution for {event_title}",
                        }
                elif col.object_schema_type == MatrixSchemaType.SPG_ASSIGNMENT.value and val is None:
                    spg_info = user_to_spg_map.get(uid)
                    if not spg_info and team_name:
                        matching = next((s for s in event_spgs_raw if (s.get("name") or "").lower() == team_name.lower()), None)
                        if matching:
                            spg_info = {
                                "spg_id": matching["id"],
                                "spg_name": matching.get("name") or team_name,
                                "spg_status": matching.get("status") or "active",
                                "role": "member",
                                "idea_id": matching.get("idea_id"),
                            }
                        else:
                            spg_info = {
                                "spg_id": None,
                                "spg_name": team_name,
                                "spg_status": "registered",
                                "role": "member",
                                "idea_id": None,
                            }
                    if spg_info:
                        val = {
                            "schema_type": MatrixSchemaType.SPG_ASSIGNMENT.value,
                            "spg_id": spg_info.get("spg_id"),
                            "spg_name": spg_info.get("spg_name") or team_name or "Event SPG",
                            "spg_status": spg_info.get("spg_status", "active"),
                            "role": spg_info.get("role", "member"),
                        }
                elif col.object_schema_type == MatrixSchemaType.IDEA_JAR_ASSIGNMENT.value and val is None:
                    spg_info = user_to_spg_map.get(uid)
                    target_idea_id = (spg_info and spg_info.get("idea_id")) or r_dict.get("idea_id") or r_dict.get("problem_statement_id")
                    if not target_idea_id and r_dict.get("submission"):
                        target_idea_id = r_dict["submission"].get("problem_statement_id")
                    if target_idea_id:
                        idea = idea_by_id_map.get(target_idea_id)
                        if idea:
                            val = {
                                "schema_type": MatrixSchemaType.IDEA_JAR_ASSIGNMENT.value,
                                "idea_id": idea["id"],
                                "idea_title": idea["title"],
                                "track": idea.get("track", "general"),
                                "spg_id": spg_info.get("spg_id") if spg_info else r_dict.get("spg_id"),
                                "spg_name": (spg_info.get("spg_name") if spg_info else None) or r_dict.get("team_name"),
                            }
                elif col.column_id == "col_event_track" and val is None:
                    sel_id = r_dict.get("selected_track_id")
                    val = track_name_map.get(sel_id, sel_id)
                elif col.column_id.startswith("col_custom_") and val is None:
                    target_f_id = col.column_id.replace("col_custom_", "", 1)
                    f_def = next((cf for cf in custom_fields if cf.get("field_id") == target_f_id), None)
                    if f_def and f_def.get("applies_to") == "individual":
                        val = (r_dict.get("member_responses") or {}).get(uid, {}).get(target_f_id)
                        if val is None:
                            val = (r_dict.get("custom_responses") or {}).get(target_f_id)
                    else:
                        val = (r_dict.get("custom_responses") or {}).get(target_f_id)
                elif col.object_schema_type == MatrixSchemaType.SUBMISSION.value and val is None:
                    sub_data = r_dict.get("submission")
                    if sub_data and (sub_data.get("repo_url") or sub_data.get("paper_link") or sub_data.get("demo_url") or sub_data.get("slides_url") or sub_data.get("submitted_at")):
                        val = {
                            "schema_type": MatrixSchemaType.SUBMISSION.value,
                            "repo_url": sub_data.get("repo_url"),
                            "paper_link": sub_data.get("paper_link") or sub_data.get("demo_url") or sub_data.get("slides_url"),
                            "score": None,
                        }
                hydrated_cells[col.column_id] = val

            rows.append(
                MatrixRowHydrated(
                    user_id=uid,
                    user_name=prof.get("full_name") or f"Member {uid[:6]}",
                    email=prof.get("email") or "",
                    avatar_url=prof.get("avatar_url"),
                    batch_year=prof.get("batch_year"),
                    team_name=team_name,
                    rsvp_status=reg_status,
                    attendance=reg_status,
                    cells=hydrated_cells,
                )
            )

    rows.sort(key=lambda r: r.user_name.lower())

    volunteer_profiles = [
        user_profiles[v] for v in volunteer_uids if v in user_profiles
    ]

    return EventMatrixResponse(
        event_id=event_id,
        event_title=event_data.get("title") or "Event",
        is_admin=is_admin,
        has_edit_access=has_edit_access,
        matrix_is_public=matrix_is_public,
        matrix_is_pinned=matrix_is_pinned,
        volunteer_uids=volunteer_uids,
        volunteer_profiles=volunteer_profiles,
        event_spgs=event_spgs_raw,
        approved_ideas=approved_ideas_raw,
        columns=columns,
        rows=rows,
    )


@router.post("/{id}/matrix/columns", response_model=MatrixColumnDef)
def create_matrix_column(
    id: str,
    payload: CreateMatrixColumnRequest,
    current_user: Dict[str, Any] = Depends(get_admin_user),
):
    """Add a new custom column to the event matrix (Admin only)."""
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event_data = event_doc.to_dict() or {}

    if payload.column_type == MatrixColumnType.OBJECT and not payload.object_schema_type:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Object columns must specify an object_schema_type.",
        )

    column_id = f"col_{uuid.uuid4().hex[:8]}"
    new_col = MatrixColumnDef(
        column_id=column_id,
        title=payload.title,
        column_type=payload.column_type,
        object_schema_type=payload.object_schema_type,
    )

    raw_columns = event_data.get("matrix_columns") or []
    raw_columns.append(new_col.model_dump())

    db.collection(EVENTS_COLLECTION).document(event_id).update(
        {
            "matrix_columns": raw_columns,
            "updated_at": now_iso(),
        }
    )

    return new_col


@router.delete("/{id}/matrix/columns/{column_id}")
def delete_matrix_column(
    id: str,
    column_id: str,
    current_user: Dict[str, Any] = Depends(get_admin_user),
):
    """Remove a custom column and clean up associated cell values (Admin only)."""
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event_data = event_doc.to_dict() or {}

    raw_columns: List[Dict[str, Any]] = event_data.get("matrix_columns") or []
    updated_columns = [c for c in raw_columns if c.get("column_id") != column_id]
    if len(updated_columns) == len(raw_columns):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Column '{column_id}' not found",
        )

    # Safely clean cell keys across all users in matrix_cells
    raw_cells: Dict[str, Dict[str, Any]] = event_data.get("matrix_cells") or {}
    cleaned_cells: Dict[str, Dict[str, Any]] = {}
    for uid, ucells in raw_cells.items():
        if isinstance(ucells, dict):
            cleaned_cells[uid] = {k: v for k, v in ucells.items() if k != column_id}

    db.collection(EVENTS_COLLECTION).document(event_id).update(
        {
            "matrix_columns": updated_columns,
            "matrix_cells": cleaned_cells,
            "updated_at": now_iso(),
        }
    )

    return {"success": True, "deleted_column_id": column_id}


def _validate_cell_value(col: Dict[str, Any], raw_value: Any) -> Any:
    """Validate cell value according to column type (text, number, object)."""
    if raw_value is None or raw_value == "":
        return None
    col_type = col.get("column_type")
    if col_type == MatrixColumnType.TEXT.value:
        return str(raw_value).strip()
    elif col_type == MatrixColumnType.NUMBER.value:
        try:
            num = float(raw_value)
            return int(num) if num.is_integer() else num
        except (ValueError, TypeError) as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Column '{col.get('title')}' requires a valid numeric value.",
            ) from exc
    elif col_type == MatrixColumnType.OBJECT.value:
        schema_type = col.get("object_schema_type")
        try:
            st_enum = MatrixSchemaType(schema_type)
        except (ValueError, TypeError):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Unknown object schema type '{schema_type}'",
            )
        adapter = MATRIX_ADAPTERS.get(st_enum)
        if not adapter:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"No validator for schema '{schema_type}'",
            )
        try:
            validated_obj = adapter.validate_python(raw_value)
            return validated_obj.model_dump()
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Validation failed for schema '{schema_type}': {exc}",
            ) from exc
    return raw_value


def _apply_matrix_attendance(
    event_id: str,
    event_data: Dict[str, Any],
    payload: MatrixAttendanceUpdateRequest,
    current_user: Dict[str, Any],
) -> Dict[str, Any]:
    regs_ref = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
    )

    matched_doc = None
    for q in (
        regs_ref.where("user_id", "==", payload.user_id).limit(1),
        regs_ref.where("member_uids", "array_contains", payload.user_id).limit(1),
    ):
        res = q.get()
        if res:
            matched_doc = res[0]
            break

    now_timestamp = now_iso()
    admin_uid = get_user_uid(current_user)

    if matched_doc:
        update_fields: Dict[str, Any] = {
            "status": payload.status.value,
            "updated_at": now_timestamp,
        }
        if payload.attendance_note is not None:
            update_fields["attendance_note"] = payload.attendance_note
        if payload.status == RegistrationStatus.CHECKED_IN:
            update_fields["checked_in_at"] = now_timestamp
            update_fields["checked_in_by"] = admin_uid

        regs_ref.document(matched_doc.id).update(update_fields)
    else:
        reg_id = f"reg_{uuid.uuid4().hex[:12]}"
        new_reg = {
            "id": reg_id,
            "event_id": event_id,
            "user_id": payload.user_id,
            "member_uids": [payload.user_id],
            "status": payload.status.value,
            "registered_at": now_timestamp,
            "updated_at": now_timestamp,
            "checked_in_at": now_timestamp if payload.status == RegistrationStatus.CHECKED_IN else None,
            "checked_in_by": admin_uid if payload.status == RegistrationStatus.CHECKED_IN else None,
            "attendance_note": payload.attendance_note,
        }
        regs_ref.document(reg_id).set(new_reg)

    if payload.award_points and payload.status == RegistrationStatus.CHECKED_IN and is_admin_user(current_user):
        reward_config = event_data.get("points_reward") or {}
        attendance_pts = reward_config.get("attendance_points", 0)
        track = reward_config.get("track", "general")
        event_title = event_data.get("title", "Club Event")
        start_time_raw = (event_data.get("schedule") or {}).get("start_time")
        occurred_at = _parse_utc(start_time_raw) if start_time_raw else now_timestamp

        if attendance_pts > 0:
            try:
                contribution_service.award_user(
                    db,
                    user_id=payload.user_id,
                    award=AdminAwardUser(
                        category=payload.category,
                        track=_contribution_track(track),
                        title=f"Event attendance: {event_title}"[:200],
                        description=f"Attended {event_title}",
                        points=attendance_pts,
                        event_id=event_id,
                        occurred_at=occurred_at,
                    ),
                    admin_id=admin_uid,
                )
                contribution_service.sync_user_points(db, payload.user_id)
                from app.api.v1.endpoints.users import invalidate_users_cache
                invalidate_users_cache()
            except ContributionError as exc:
                logger.warning("Matrix attendance award failed for event=%s user=%s: %s", event_id, payload.user_id, exc)

    return {
        "success": True,
        "user_id": payload.user_id,
        "status": payload.status.value,
    }


MAX_MATRIX_CONTRIBUTION_POINTS = 1000


def _is_merit_matrix_column(column_id: str, col: Dict[str, Any], val: Any = None) -> bool:
    col_schema_type = col.get("object_schema_type")
    is_contrib_col = (
        col_schema_type == MatrixSchemaType.CONTRIBUTION_ASSIGNMENT.value
        or (isinstance(val, dict) and val.get("schema_type") == MatrixSchemaType.CONTRIBUTION_ASSIGNMENT.value)
        or column_id == "col_attendance_points"
    )
    is_numeric_pts_col = (
        col.get("column_type") == MatrixColumnType.NUMBER.value
        and "point" in (col.get("title") or "").lower()
    )
    return is_contrib_col or is_numeric_pts_col


def _validate_merit_matrix_permission_and_bounds(
    column_id: str,
    col: Dict[str, Any],
    val: Any,
    current_user: Dict[str, Any],
) -> None:
    if not _is_merit_matrix_column(column_id, col, val):
        return
    if not is_admin_user(current_user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only admins can assign merit or contribution points in the event matrix.",
        )
    if val is None:
        return
    points_val: Optional[int] = None
    if isinstance(val, dict):
        raw_pts = val.get("points")
        if raw_pts is not None:
            try:
                points_val = int(raw_pts)
            except (ValueError, TypeError):
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="Contribution points must be an integer.",
                )
    else:
        try:
            points_val = int(float(val))
        except (ValueError, TypeError):
            points_val = 0
    if points_val is not None and (points_val < 0 or points_val > MAX_MATRIX_CONTRIBUTION_POINTS):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Matrix contribution points must be between 0 and {MAX_MATRIX_CONTRIBUTION_POINTS}.",
        )


def _sync_matrix_contribution_award(
    event_id: str,
    event_title: str,
    event_track: str,
    user_id: str,
    column_id: str,
    col: Dict[str, Any],
    val: Any,
    admin_uid: str,
) -> None:
    """Sync matrix cell updates to the recipient's contributions and points."""
    col_schema_type = col.get("object_schema_type")
    is_contrib_col = (
        col_schema_type == MatrixSchemaType.CONTRIBUTION_ASSIGNMENT.value
        or (isinstance(val, dict) and val.get("schema_type") == MatrixSchemaType.CONTRIBUTION_ASSIGNMENT.value)
        or column_id == "col_attendance_points"
    )
    is_numeric_pts_col = (
        col.get("column_type") == MatrixColumnType.NUMBER.value
        and "point" in (col.get("title") or "").lower()
    )

    if not is_contrib_col and not is_numeric_pts_col:
        return

    matrix_rec_id = hashlib.sha256(f"matrix_{event_id}_{column_id}_{user_id}".encode("utf-8")).hexdigest()
    ref = db.collection(CONTRIBUTIONS_COLLECTION).document(matrix_rec_id)

    points = 0
    track_str = event_track or "general"
    cat_str = "participation"
    col_title = col.get("title") or "Contribution Points"
    title_str = f"{col_title}: {event_title}"
    desc_str = f"Awarded via Event Matrix ({col_title}) for {event_title}"

    if is_contrib_col and isinstance(val, dict):
        points = int(val.get("points") or 0)
        track_str = val.get("track") or track_str
        cat_str = val.get("category") or cat_str
        if val.get("title"):
            title_str = str(val.get("title")).strip()
        if val.get("description"):
            desc_str = str(val.get("description")).strip()
    elif is_numeric_pts_col and val is not None:
        try:
            points = int(float(val))
        except (ValueError, TypeError):
            points = 0

    if points > MAX_MATRIX_CONTRIBUTION_POINTS:
        points = MAX_MATRIX_CONTRIBUTION_POINTS

    if points <= 0 or val is None:
        try:
            snap = ref.get()
            if snap.exists:
                ref.delete()
                contribution_service.sync_user_points(db, user_id)
                _sync_user_points(db, user_id)
                from app.api.v1.endpoints.users import invalidate_users_cache
                invalidate_users_cache()
        except Exception as exc:
            logger.warning("Failed to remove matrix contribution for event=%s user=%s col=%s: %s", event_id, user_id, column_id, exc)
        return

    track_enum = _contribution_track(track_str)
    try:
        category_enum = ContributionCategory(cat_str)
    except (ValueError, TypeError):
        category_enum = ContributionCategory.PARTICIPATION

    now = datetime.now(timezone.utc)
    try:
        snap = ref.get()
        if snap.exists:
            ref.update({
                "points": points,
                "track": track_enum.value,
                "category": category_enum.value,
                "title": title_str[:200],
                "description": desc_str[:2000] if desc_str else None,
                "reviewed_by": admin_uid,
                "reviewed_at": now,
                "status": ContributionStatus.APPROVED.value,
                "updated_at": now.isoformat(),
            })
        else:
            rec = ContributionRecord(
                id=matrix_rec_id,
                user_id=user_id,
                track=track_enum,
                category=category_enum,
                title=title_str[:200],
                description=desc_str[:2000] if desc_str else None,
                points=points,
                event_id=event_id,
                occurred_at=now,
                status=ContributionStatus.APPROVED,
                recorded_by=admin_uid,
                created_at=now,
                reviewed_by=admin_uid,
                reviewed_at=now,
                deduplication_key=matrix_rec_id,
            )
            ref.set(rec.model_dump())

        contribution_service.sync_user_points(db, user_id)
        from app.api.v1.endpoints.users import invalidate_users_cache
        invalidate_users_cache()
    except Exception as exc:
        logger.warning("Failed to sync matrix contribution for event=%s user=%s col=%s: %s", event_id, user_id, column_id, exc)


@router.patch("/{id}/matrix/cell")
def update_matrix_cell(
    id: str,
    payload: UpdateMatrixCellRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Upsert a single cell value with schema validation (Admin & Volunteers)."""
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event_data = event_doc.to_dict() or {}

    if not _check_matrix_access(event_data, current_user, require_edit=True):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to edit this event's matrix.",
        )

    raw_columns: List[Dict[str, Any]] = event_data.get("matrix_columns") or []
    col = next((c for c in raw_columns if c.get("column_id") == payload.column_id), None)
    if not col:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Column '{payload.column_id}' not found on event",
        )

    validated_val = _validate_cell_value(col, payload.value)
    _validate_merit_matrix_permission_and_bounds(payload.column_id, col, validated_val, current_user)

    matrix_cells = event_data.get("matrix_cells") or {}
    user_cells = matrix_cells.setdefault(payload.user_id, {})
    user_cells[payload.column_id] = validated_val

    db.collection(EVENTS_COLLECTION).document(event_id).update(
        {
            "matrix_cells": matrix_cells,
            "updated_at": now_iso(),
        }
    )

    admin_uid = get_user_uid(current_user)
    if is_admin_user(current_user):
        _sync_matrix_contribution_award(
            event_id=event_id,
            event_title=event_data.get("title", "Event"),
            event_track=event_data.get("points_reward", {}).get("track", "general"),
            user_id=payload.user_id,
            column_id=payload.column_id,
            col=col,
            val=validated_val,
            admin_uid=admin_uid,
        )

    return {
        "success": True,
        "user_id": payload.user_id,
        "column_id": payload.column_id,
        "value": validated_val,
    }


@router.post("/{id}/matrix/batch")
def batch_update_matrix(
    id: str,
    payload: BatchUpdateMatrixRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Batch apply matrix cell updates and attendance updates in one atomic request."""
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event_data = event_doc.to_dict() or {}

    if not _check_matrix_access(event_data, current_user, require_edit=True):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to edit this event's matrix.",
        )

    raw_columns: List[Dict[str, Any]] = event_data.get("matrix_columns") or []
    col_map = {c.get("column_id"): c for c in raw_columns}

    # Validate all cells and permissions before mutating state
    validated_items: List[tuple[Any, Dict[str, Any], Any]] = []
    for cell in payload.cells:
        col = col_map.get(cell.column_id)
        if not col:
            continue
        validated_val = _validate_cell_value(col, cell.value)
        _validate_merit_matrix_permission_and_bounds(cell.column_id, col, validated_val, current_user)
        validated_items.append((cell, col, validated_val))

    matrix_cells = event_data.get("matrix_cells") or {}
    updated_cells_count = 0
    admin_uid = get_user_uid(current_user)
    caller_is_admin = is_admin_user(current_user)

    for cell, col, validated_val in validated_items:
        user_cells = matrix_cells.setdefault(cell.user_id, {})
        user_cells[cell.column_id] = validated_val
        updated_cells_count += 1

        if caller_is_admin:
            _sync_matrix_contribution_award(
                event_id=event_id,
                event_title=event_data.get("title", "Event"),
                event_track=event_data.get("points_reward", {}).get("track", "general"),
                user_id=cell.user_id,
                column_id=cell.column_id,
                col=col,
                val=validated_val,
                admin_uid=admin_uid,
            )

    if updated_cells_count > 0:
        db.collection(EVENTS_COLLECTION).document(event_id).update(
            {
                "matrix_cells": matrix_cells,
                "updated_at": now_iso(),
            }
        )

    updated_attendance_count = 0
    for att in payload.attendance:
        _apply_matrix_attendance(event_id, event_data, att, current_user)
        updated_attendance_count += 1

    return {
        "success": True,
        "updated_cells": updated_cells_count,
        "updated_attendance": updated_attendance_count,
    }


@router.post("/{id}/matrix/columns/{column_id}/assign-all")
def assign_all_matrix_column(
    id: str,
    column_id: str,
    payload: AssignAllColumnRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Assign a value to all registered attendees for a specific column."""
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event_data = event_doc.to_dict() or {}

    if not _check_matrix_access(event_data, current_user, require_edit=True):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to edit this event's matrix.",
        )

    raw_columns: List[Dict[str, Any]] = event_data.get("matrix_columns") or []
    col = next((c for c in raw_columns if c.get("column_id") == column_id), None)
    if not col:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Column '{column_id}' not found on event",
        )

    validated_val = _validate_cell_value(col, payload.value)
    _validate_merit_matrix_permission_and_bounds(column_id, col, validated_val, current_user)

    regs_ref = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
    )
    reg_docs = regs_ref.stream()

    attendee_uids: Set[str] = set()
    for doc in reg_docs:
        d = doc.to_dict() or {}
        if not _active_registration(d):
            continue
        uid = d.get("user_id")
        if uid:
            attendee_uids.add(uid)
        for m_uid in d.get("member_uids") or []:
            if m_uid:
                attendee_uids.add(m_uid)

    admin_uid = get_user_uid(current_user)
    caller_is_admin = is_admin_user(current_user)
    matrix_cells = event_data.get("matrix_cells") or {}
    for uid in attendee_uids:
        user_cells = matrix_cells.setdefault(uid, {})
        user_cells[column_id] = validated_val

        if caller_is_admin:
            _sync_matrix_contribution_award(
                event_id=event_id,
                event_title=event_data.get("title", "Event"),
                event_track=event_data.get("points_reward", {}).get("track", "general"),
                user_id=uid,
                column_id=column_id,
                col=col,
                val=validated_val,
                admin_uid=admin_uid,
            )

    db.collection(EVENTS_COLLECTION).document(event_id).update(
        {
            "matrix_cells": matrix_cells,
            "updated_at": now_iso(),
        }
    )

    return {
        "success": True,
        "column_id": column_id,
        "updated_count": len(attendee_uids),
        "value": validated_val,
    }


@router.patch("/{id}/matrix/attendance")
def update_matrix_attendance(
    id: str,
    payload: MatrixAttendanceUpdateRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Directly update attendee registration/attendance status from the matrix table."""
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event_data = event_doc.to_dict() or {}

    if not _check_matrix_access(event_data, current_user, require_edit=True):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to edit this event's attendance.",
        )

    return _apply_matrix_attendance(event_id, event_data, payload, current_user)


@router.put("/{id}/matrix/access")
def update_matrix_access(
    id: str,
    payload: MatrixAccessUpdateRequest,
    current_user: Dict[str, Any] = Depends(get_admin_user),
):
    """Grant or revoke volunteer access to this event's matrix (Admin only)."""
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id

    deduped_uids = list(dict.fromkeys(payload.volunteer_uids))

    db.collection(EVENTS_COLLECTION).document(event_id).update(
        {
            "matrix_access_uids": deduped_uids,
            "updated_at": now_iso(),
        }
    )

    return {
        "success": True,
        "volunteer_uids": deduped_uids,
    }


@router.patch("/{id}/matrix/settings")
def update_matrix_settings(
    id: str,
    payload: MatrixSettingsUpdateRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Update matrix settings such as public visibility and pinned status."""
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event_data = event_doc.to_dict() or {}

    if not _check_matrix_access(event_data, current_user, require_edit=True):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to change this event's matrix settings.",
        )

    update_fields: Dict[str, Any] = {"updated_at": now_iso()}
    if payload.matrix_is_public is not None:
        update_fields["matrix_is_public"] = payload.matrix_is_public
    if payload.matrix_is_pinned is not None:
        update_fields["matrix_is_pinned"] = payload.matrix_is_pinned

    db.collection(EVENTS_COLLECTION).document(event_id).update(update_fields)

    return {
        "success": True,
        "matrix_is_public": update_fields.get("matrix_is_public", event_data.get("matrix_is_public", False)),
        "matrix_is_pinned": update_fields.get("matrix_is_pinned", event_data.get("matrix_is_pinned", False)),
    }




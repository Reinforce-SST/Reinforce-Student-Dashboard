"""Team formation, invitations, squad merging, and roster locking endpoints."""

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

# --- Team Formation & Squad Merging Endpoints ---


@router.get("/{id}/team-pool", response_model=TeamPoolResponse)
def get_team_pool(
    id: str,
    q: Optional[str] = None,
    only_looking: bool = False,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Query registered participants for this event who can be invited/merged into teams."""
    user_uid = get_user_uid(current_user)
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event = _doc_to_event_document(event_doc)

    if not is_admin_user(current_user) and event.status in {
        EventStatus.DRAFT.value,
        EventStatus.ARCHIVED.value,
    }:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Event '{id}' not found",
        )

    regs_ref = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
    )

    caller_regs = _registrations_for_user(regs_ref, user_uid)
    caller_reg = next((r.to_dict() or {} for r in caller_regs if _active_registration(r.to_dict() or {})), None)
    caller_team_id = caller_reg.get("team_id") if caller_reg else None
    caller_team_members = set(caller_reg.get("member_uids") or [user_uid]) if caller_reg else {user_uid}

    all_regs = regs_ref.stream()
    candidate_regs: List[Dict[str, Any]] = []
    uids_to_fetch: Set[str] = set()

    for doc in all_regs:
        rdata = doc.to_dict() or {}
        r_status = rdata.get("status")
        if r_status not in {RegistrationStatus.REGISTERED.value, RegistrationStatus.CHECKED_IN.value}:
            continue
        r_uid = rdata.get("uid") or rdata.get("user_id") or doc.id
        if r_uid == user_uid or r_uid in caller_team_members:
            continue
        if caller_team_id and rdata.get("team_id") == caller_team_id:
            continue

        m_uids = rdata.get("member_uids") or [r_uid]
        team_size = len(m_uids) if rdata.get("team_id") else 1
        if team_size >= event.participation.max_team_size:
            continue

        is_looking = bool(rdata.get("looking_for_team", True))
        if only_looking and not is_looking:
            continue

        rdata["_uid"] = r_uid
        rdata["_team_size"] = team_size
        candidate_regs.append(rdata)
        uids_to_fetch.add(r_uid)

    profiles_map: Dict[str, Dict[str, Any]] = {}
    if uids_to_fetch:
        refs = [db.collection(USERS_COLLECTION).document(u) for u in uids_to_fetch]
        try:
            snaps = db.get_all(refs)
            for snap in snaps:
                if snap.exists:
                    profiles_map[snap.id] = snap.to_dict() or {}
        except Exception:
            for u in uids_to_fetch:
                snap = db.collection(USERS_COLLECTION).document(u).get()
                if snap.exists:
                    profiles_map[u] = snap.to_dict() or {}

    query_str = (q or "").strip().lower()
    results: List[TeamPoolMemberSummary] = []

    for rdata in candidate_regs:
        r_uid = rdata["_uid"]
        prof = profiles_map.get(r_uid, {})
        full_name = prof.get("full_name") or prof.get("display_name") or "Club Member"
        email = prof.get("email") or ""
        batch_year = prof.get("batch_year")

        if query_str:
            match = (
                query_str in full_name.lower()
                or query_str in email.lower()
                or query_str in str(batch_year or "")
                or query_str in (rdata.get("team_name") or "").lower()
            )
            if not match:
                continue

        results.append(
            TeamPoolMemberSummary(
                uid=r_uid,
                full_name=full_name,
                email=email,
                avatar_url=prof.get("avatar_url"),
                batch_year=batch_year,
                team_id=rdata.get("team_id"),
                team_name=rdata.get("team_name"),
                current_team_size=rdata["_team_size"],
                is_team_leader=bool(rdata.get("is_team_leader", False)),
                looking_for_team=bool(rdata.get("looking_for_team", True)),
            )
        )

    return TeamPoolResponse(members=results, total=len(results))


@router.post("/{id}/team", response_model=RegistrationDocument)
def create_or_update_team(
    id: str,
    payload: CreateOrUpdateTeamRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Create a squad (if solo) or update team settings (name, track, custom fields) if team leader."""
    user_uid = get_user_uid(current_user)
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event = _doc_to_event_document(event_doc)

    if not is_admin_user(current_user) and event.status in {
        EventStatus.DRAFT.value,
        EventStatus.ARCHIVED.value,
    }:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Event '{id}' not found",
        )

    if event.participation.mode.value != "team":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Team management is only available for team events.",
        )

    if event.team_settings and event.team_settings.lock_rosters_at:
        lock_dt = _parse_utc(str(event.team_settings.lock_rosters_at))
        if lock_dt <= datetime.now(timezone.utc) and not is_admin_user(current_user):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Team rosters and configuration are locked for this event.",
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
            detail="You must register for this event before managing a squad.",
        )

    my_reg_doc = active_regs[0]
    reg_data = my_reg_doc.to_dict() or {}
    now_ts = now_iso()

    if payload.selected_track_id:
        track_exists = any(t.track_id == payload.selected_track_id for t in (event.event_tracks or []))
        if not track_exists:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Track '{payload.selected_track_id}' is not a valid track for this event.",
            )

    custom_fields = event.custom_registration_fields or []
    cleaned_team_responses: Dict[str, Any] = dict(payload.team_custom_responses or {})
    for cf in custom_fields:
        if cf.applies_to == "team":
            val = cleaned_team_responses.get(cf.field_id)
            if (val is None or (isinstance(val, str) and not val.strip())) and payload.team_name:
                if cf.label.strip().lower() in ("team name", "team_name", "squad name", "squad"):
                    val = payload.team_name.strip()
                    cleaned_team_responses[cf.field_id] = val
            if cf.required and (val is None or (isinstance(val, str) and not val.strip())):
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail=f"'{cf.label}' is required. Please provide a value.",
                )
            if val is not None and cf.field_type == "select" and cf.options:
                if str(val) not in cf.options:
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                        detail=f"Please select a valid option for '{cf.label}'.",
                    )

    current_team_id = reg_data.get("team_id")
    current_members = reg_data.get("member_uids") or [user_uid]

    if current_team_id:
        if user_uid not in current_members:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You are not a member of this squad.",
            )
        if len(current_members) > 1 and not reg_data.get("is_team_leader") and not is_admin_user(current_user):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only the squad leader can update squad settings.",
            )
        team_id = current_team_id
        invite_code = reg_data.get("invite_code") or secrets.token_hex(3).upper()
    else:
        team_id = f"team_{uuid.uuid4().hex[:8]}"
        invite_code = secrets.token_hex(3).upper()

    update_payload = {
        "team_id": team_id,
        "team_name": payload.team_name.strip(),
        "invite_code": invite_code,
        "selected_track_id": payload.selected_track_id,
        "team_custom_responses": cleaned_team_responses,
        "looking_for_team": payload.looking_for_team,
        "updated_at": now_ts,
    }

    # Update SPG name if team_name changed
    spg_id = reg_data.get("spg_id")
    if spg_id and payload.team_name.strip():
        try:
            spg_doc = db.collection(SPGS_COLLECTION).document(spg_id).get()
            if spg_doc.exists:
                db.collection(SPGS_COLLECTION).document(spg_id).update({
                    "name": payload.team_name.strip(),
                    "updated_at": now_ts,
                })
        except Exception:
            pass

    for m_uid in current_members:
        m_docs = _user_own_registrations(regs_ref, m_uid)
        for m_snap in m_docs:
            m_update = dict(update_payload)
            m_doc_data = m_snap.to_dict() or {}
            m_owner = m_doc_data.get("user_id") or m_doc_data.get("uid") or m_snap.id
            if not current_team_id:
                m_update["is_team_leader"] = (m_owner == user_uid)
            else:
                m_update["is_team_leader"] = m_doc_data.get("is_team_leader", False)
            m_snap.reference.update(m_update)

    fresh_caller = regs_ref.document(my_reg_doc.id).get().to_dict() or {}
    fresh_caller["id"] = my_reg_doc.id
    _hydrate_single_registration_profiles(fresh_caller)
    return RegistrationDocument.model_validate(fresh_caller)


@router.post("/{id}/team/invite")
def invite_team_member(
    id: str,
    payload: TeamInviteMemberRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Send an invitation to another registered participant (or their team leader) to merge squads."""
    user_uid = get_user_uid(current_user)
    target_uid = payload.target_uid
    if user_uid == target_uid:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot invite yourself.",
        )

    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event = _doc_to_event_document(event_doc)

    regs_ref = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
    )

    caller_regs = [r for r in _registrations_for_user(regs_ref, user_uid) if _active_registration(r.to_dict() or {})]
    if not caller_regs:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="You must be registered for this event to invite teammates.",
        )
    caller_reg_doc = caller_regs[0]
    caller_reg = caller_reg_doc.to_dict() or {}
    caller_members = caller_reg.get("member_uids") or [user_uid]
    if len(caller_members) > 1 and not caller_reg.get("is_team_leader"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the team leader can send invitations.",
        )

    caller_team_id = caller_reg.get("team_id")
    caller_team_name = caller_reg.get("team_name")
    if not caller_team_id or not caller_team_name:
        caller_team_id = f"team_{uuid.uuid4().hex[:8]}"
        caller_team_name = f"Team {user_uid[:5]}"
        caller_code = secrets.token_hex(3).upper()
        caller_reg_doc.reference.update({
            "team_id": caller_team_id,
            "team_name": caller_team_name,
            "invite_code": caller_code,
            "is_team_leader": True,
            "member_uids": [user_uid],
            "updated_at": now_iso(),
        })
        caller_members = [user_uid]

    target_regs = [r for r in _registrations_for_user(regs_ref, target_uid) if _active_registration(r.to_dict() or {})]
    if not target_regs:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Target user is not registered for this event.",
        )
    target_reg_doc = target_regs[0]
    target_data = target_reg_doc.to_dict() or {}
    target_members = target_data.get("member_uids") or [target_uid]

    combined_size = len(caller_members) + (len(target_members) if target_data.get("team_id") else 1)
    if combined_size > event.participation.max_team_size:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Combined squad size ({combined_size}) would exceed event maximum ({event.participation.max_team_size}).",
        )

    dest_doc = target_reg_doc
    if target_data.get("team_id") and not target_data.get("is_team_leader") and len(target_members) > 1:
        for m_uid in target_members:
            m_snap = regs_ref.document(m_uid).get()
            if m_snap.exists and (m_snap.to_dict() or {}).get("is_team_leader"):
                dest_doc = m_snap
                break

    dest_data = dest_doc.to_dict() or {}
    existing_invites = dest_data.get("pending_invites") or []
    if any(inv.get("from_team_id") == caller_team_id for inv in existing_invites):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An invitation from your team has already been sent to this participant/squad.",
        )

    caller_user_doc = db.collection(USERS_COLLECTION).document(user_uid).get()
    caller_profile = caller_user_doc.to_dict() if caller_user_doc.exists else {}

    new_invite = {
        "invite_id": f"tinv_{uuid.uuid4().hex[:10]}",
        "from_team_id": caller_team_id,
        "from_team_name": caller_team_name,
        "from_leader_uid": user_uid,
        "from_leader_name": caller_profile.get("full_name") or "Team Leader",
        "created_at": now_iso(),
    }
    existing_invites.append(new_invite)
    dest_doc.reference.update({
        "pending_invites": existing_invites,
        "updated_at": now_iso(),
    })

    return {"message": "Merge invitation sent successfully.", "invite_id": new_invite["invite_id"]}


@router.delete("/{id}/team/invite/{invite_id}")
def decline_team_invite(
    id: str,
    invite_id: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Decline and remove an incoming team merge invitation."""
    user_uid = get_user_uid(current_user)
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    regs_ref = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
    )
    my_regs = [r for r in _registrations_for_user(regs_ref, user_uid) if _active_registration(r.to_dict() or {})]
    if not my_regs:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Registration not found.")

    reg_doc = my_regs[0]
    reg_data = reg_doc.to_dict() or {}
    invites = reg_data.get("pending_invites") or []
    filtered = [i for i in invites if i.get("invite_id") != invite_id]
    reg_doc.reference.update({
        "pending_invites": filtered,
        "updated_at": now_iso(),
    })
    return {"message": "Invitation dismissed."}


@router.post("/{id}/team/merge", response_model=RegistrationDocument)
def merge_team(
    id: str,
    payload: TeamMergeByCodeRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Merge current user (or their squad) into another team via invite_code or invite_id."""
    user_uid = get_user_uid(current_user)
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event = _doc_to_event_document(event_doc)

    if not is_admin_user(current_user) and event.status in {
        EventStatus.DRAFT.value,
        EventStatus.ARCHIVED.value,
    }:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Event '{id}' not found",
        )

    if event.team_settings and event.team_settings.lock_rosters_at:
        lock_dt = _parse_utc(str(event.team_settings.lock_rosters_at))
        if lock_dt <= datetime.now(timezone.utc) and not is_admin_user(current_user):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Team rosters are locked for this event.",
            )

    regs_ref = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
    )

    my_regs = [r for r in _registrations_for_user(regs_ref, user_uid) if _active_registration(r.to_dict() or {})]
    if not my_regs:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="You must be registered for this event to join or merge teams.",
        )

    caller_reg_doc = my_regs[0]
    caller_data = caller_reg_doc.to_dict() or {}
    caller_members = caller_data.get("member_uids") or [user_uid]

    if len(caller_members) > 1 and not caller_data.get("is_team_leader"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the team leader can merge this squad into another team. Non-leaders must leave their current squad first to join another team solo.",
        )

    target_reg_doc = None
    target_data = None
    matching_invite_id = None

    if payload.invite_code:
        code = payload.invite_code.strip().upper()
        matches = list(regs_ref.where("invite_code", "==", code).get())
        active_matches = [m for m in matches if _active_registration(m.to_dict() or {})]
        if not active_matches:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Invalid team invite code. No matching active squad found.",
            )
        target_reg_doc = active_matches[0]
        target_data = target_reg_doc.to_dict() or {}
    elif payload.invite_id:
        matching_invite_id = payload.invite_id
        pending = caller_data.get("pending_invites") or []
        invite_obj = next((inv for inv in pending if inv.get("invite_id") == matching_invite_id), None)
        if not invite_obj:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Invitation not found or expired.",
            )
        from_team_id = invite_obj.get("from_team_id")
        matches = list(regs_ref.where("team_id", "==", from_team_id).get())
        active_matches = [m for m in matches if _active_registration(m.to_dict() or {})]
        if not active_matches:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Host team no longer exists or is inactive.",
            )
        target_reg_doc = active_matches[0]
        target_data = target_reg_doc.to_dict() or {}
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Either invite_code or invite_id must be provided to merge teams.",
        )

    target_team_id = target_data.get("team_id")
    if caller_data.get("team_id") and caller_data.get("team_id") == target_team_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You are already in this squad.",
        )

    if (caller_data.get("roster_locked") or target_data.get("roster_locked")) and not is_admin_user(current_user):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="One of the squads has locked its roster. Squads cannot be merged while rosters are locked.",
        )

    target_members = target_data.get("member_uids") or [target_data.get("user_id") or target_reg_doc.id]
    combined_members = list(dict.fromkeys(target_members + caller_members))
    combined_size = len(combined_members)

    if combined_size > event.participation.max_team_size:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Combined squad size ({combined_size}) exceeds the maximum allowed team size ({event.participation.max_team_size}).",
        )

    now_ts = now_iso()
    host_team_name = target_data.get("team_name")
    host_track_id = target_data.get("selected_track_id") or caller_data.get("selected_track_id")
    host_code = target_data.get("invite_code")
    host_team_responses = target_data.get("team_custom_responses") or caller_data.get("team_custom_responses") or {}
    target_leader = target_data.get("user_id") or target_data.get("uid") or target_reg_doc.id
    host_leader_uid = target_leader if target_data.get("is_team_leader") else (target_members[0] if target_members else target_leader)

    is_now_full = combined_size >= event.participation.max_team_size
    next_looking_for_team = False if is_now_full else bool(target_data.get("looking_for_team", True))

    host_spg_id = target_data.get("spg_id") or caller_data.get("spg_id")
    shared_update = {
        "team_id": target_team_id,
        "team_name": host_team_name,
        "invite_code": host_code,
        "selected_track_id": host_track_id,
        "team_custom_responses": host_team_responses,
        "member_uids": combined_members,
        "spg_id": host_spg_id,
        "looking_for_team": next_looking_for_team,
        "updated_at": now_ts,
    }

    caller_old_spg = caller_data.get("spg_id")
    if caller_old_spg and caller_old_spg != host_spg_id:
        try:
            db.collection(SPGS_COLLECTION).document(caller_old_spg).update({
                "status": "disbanded",
                "updated_at": now_ts,
            })
        except Exception:
            pass

    if host_spg_id:
        try:
            spg_doc = db.collection(SPGS_COLLECTION).document(host_spg_id).get()
            if spg_doc.exists:
                db.collection(SPGS_COLLECTION).document(host_spg_id).update({
                    "name": host_team_name,
                    "member_ids": combined_members,
                    "lead_id": host_leader_uid,
                    "updated_at": now_ts,
                })
        except Exception:
            pass

    for m_uid in combined_members:
        m_docs = _user_own_registrations(regs_ref, m_uid)
        for m_snap in m_docs:
            m_dict = dict(shared_update)
            doc_data = m_snap.to_dict() or {}
            doc_owner = doc_data.get("user_id") or doc_data.get("uid") or m_snap.id
            is_leader = (doc_owner == host_leader_uid) if doc_owner in combined_members else (m_uid == host_leader_uid)
            m_dict["is_team_leader"] = is_leader
            if m_uid == user_uid and matching_invite_id:
                curr_invites = doc_data.get("pending_invites") or []
                m_dict["pending_invites"] = [i for i in curr_invites if i.get("invite_id") != matching_invite_id]
            m_snap.reference.update(m_dict)

    fresh_caller = regs_ref.document(caller_reg_doc.id).get().to_dict() or {}
    fresh_caller["id"] = caller_reg_doc.id
    _hydrate_single_registration_profiles(fresh_caller)
    return RegistrationDocument.model_validate(fresh_caller)


@router.post("/{id}/team/leave", response_model=RegistrationDocument)
def leave_team(
    id: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Leave current squad back to solo registered state without cancelling event RSVP."""
    user_uid = get_user_uid(current_user)
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event = _doc_to_event_document(event_doc)

    if not is_admin_user(current_user) and event.status in {
        EventStatus.DRAFT.value,
        EventStatus.ARCHIVED.value,
    }:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Event '{id}' not found",
        )

    if event.team_settings and event.team_settings.lock_rosters_at:
        lock_dt = _parse_utc(str(event.team_settings.lock_rosters_at))
        if lock_dt <= datetime.now(timezone.utc) and not is_admin_user(current_user):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Team rosters are locked for this event. Leaving squads is not permitted.",
            )

    regs_ref = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
    )

    my_regs = [r for r in _registrations_for_user(regs_ref, user_uid) if _active_registration(r.to_dict() or {})]
    if not my_regs:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Registration not found.",
        )

    own_regs = _user_own_registrations(regs_ref, user_uid)
    caller_doc = own_regs[0] if own_regs else my_regs[0]
    caller_data = caller_doc.to_dict() or {}

    if caller_data.get("roster_locked") and not is_admin_user(current_user):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Your squad roster has been confirmed and locked. Leaving is not permitted unless unlocked by the team leader.",
        )

    if not caller_data.get("team_id"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You are not currently in a team.",
        )

    now_ts = now_iso()
    curr_members = caller_data.get("member_uids") or [user_uid]
    remaining = [m for m in curr_members if m != user_uid]

    if remaining:
        for rem_uid in remaining:
            rem_docs = _user_own_registrations(regs_ref, rem_uid)
            for r_snap in rem_docs:
                r_update: Dict[str, Any] = {
                    "member_uids": remaining,
                    "updated_at": now_ts,
                    "looking_for_team": True,
                }
                r_owner = (r_snap.to_dict() or {}).get("user_id") or (r_snap.to_dict() or {}).get("uid") or r_snap.id
                if caller_data.get("is_team_leader") and r_owner == remaining[0]:
                    r_update["is_team_leader"] = True
                r_snap.reference.update(r_update)

    caller_spg_id = caller_data.get("spg_id")
    if caller_spg_id:
        try:
            spg_doc = db.collection(SPGS_COLLECTION).document(caller_spg_id).get()
            if spg_doc.exists:
                spg_dict = spg_doc.to_dict() or {}
                new_spg_members = [m for m in (spg_dict.get("member_ids") or []) if m != user_uid]
                spg_update: Dict[str, Any] = {
                    "member_ids": new_spg_members,
                    "updated_at": now_ts,
                }
                if caller_data.get("is_team_leader") and remaining:
                    spg_update["lead_id"] = remaining[0]
                elif not remaining:
                    spg_update["status"] = "disbanded"
                db.collection(SPGS_COLLECTION).document(caller_spg_id).update(spg_update)
        except Exception:
            pass

    caller_doc.reference.update({
        "team_id": None,
        "team_name": None,
        "invite_code": None,
        "is_team_leader": False,
        "member_uids": [user_uid],
        "team_custom_responses": {},
        "looking_for_team": True,
        "spg_id": None,
        "roster_locked": False,
        "updated_at": now_ts,
    })

    fresh_caller = regs_ref.document(caller_doc.id).get().to_dict() or {}
    fresh_caller["id"] = caller_doc.id
    _hydrate_single_registration_profiles(fresh_caller)
    return RegistrationDocument.model_validate(fresh_caller)


@router.post("/{id}/team/lock", response_model=RegistrationDocument)
def lock_team_roster(
    id: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Lock team roster and automatically mint an SPG for the squad."""
    user_uid = get_user_uid(current_user)
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event = _doc_to_event_document(event_doc)

    if not is_admin_user(current_user) and event.status in {
        EventStatus.DRAFT.value,
        EventStatus.ARCHIVED.value,
    }:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Event '{id}' not found",
        )

    regs_ref = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
    )

    my_regs = [r for r in _registrations_for_user(regs_ref, user_uid) if _active_registration(r.to_dict() or {})]
    if not my_regs:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="You must register for this event before locking a squad roster.",
        )

    my_reg_doc = my_regs[0]
    reg_data = my_reg_doc.to_dict() or {}

    team_id = reg_data.get("team_id")
    team_name = reg_data.get("team_name")
    if not team_id or not team_name:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You must create a named squad before locking the roster.",
        )

    member_uids = reg_data.get("member_uids") or [user_uid]
    if user_uid not in member_uids:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not a member of this squad.",
        )

    is_admin = is_admin_user(current_user)
    # Determine the true squad leader
    leader_uid = None
    if reg_data.get("is_team_leader"):
        leader_uid = user_uid
    else:
        for m_uid in member_uids:
            for m_doc in _user_own_registrations(regs_ref, m_uid):
                if (m_doc.to_dict() or {}).get("is_team_leader"):
                    leader_uid = m_uid
                    break
            if leader_uid:
                break
        if not leader_uid:
            leader_uid = member_uids[0]

    if user_uid != leader_uid and not is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the squad leader or an admin can lock the squad roster.",
        )

    min_size = event.participation.min_team_size or 1
    if len(member_uids) < min_size:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Squad has {len(member_uids)} members, but at least {min_size} are required before locking roster.",
        )

    now_ts = now_iso()
    spg_id = reg_data.get("spg_id")

    # If SPG does not exist yet, automatically mint one!
    if not spg_id:
        spg_id, spg_data = _event_spg_data(
            event, event_id, leader_uid, member_uids, team_name
        )
        db.collection(SPGS_COLLECTION).document(spg_id).set(spg_data)
    else:
        # Keep SPG members synced
        try:
            spg_doc = db.collection(SPGS_COLLECTION).document(spg_id).get()
            if spg_doc.exists:
                db.collection(SPGS_COLLECTION).document(spg_id).update({
                    "name": team_name,
                    "member_ids": member_uids,
                    "lead_id": leader_uid,
                    "updated_at": now_ts,
                })
        except Exception:
            pass

    # Lock roster and associate SPG for all squad members
    for m_uid in member_uids:
        m_docs = _user_own_registrations(regs_ref, m_uid)
        for m_doc in m_docs:
            m_doc.reference.update({
                "roster_locked": True,
                "locked_at": now_ts,
                "spg_id": spg_id,
                "looking_for_team": False,
                "updated_at": now_ts,
            })

    fresh_caller = regs_ref.document(my_reg_doc.id).get().to_dict() or {}
    fresh_caller["id"] = my_reg_doc.id
    _hydrate_single_registration_profiles(fresh_caller)
    return RegistrationDocument.model_validate(fresh_caller)


@router.post("/{id}/team/unlock", response_model=RegistrationDocument)
def unlock_team_roster(
    id: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Unlock team roster so teammates can join or leave."""
    user_uid = get_user_uid(current_user)
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event = _doc_to_event_document(event_doc)

    if not is_admin_user(current_user) and event.status in {
        EventStatus.DRAFT.value,
        EventStatus.ARCHIVED.value,
    }:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Event '{id}' not found",
        )

    regs_ref = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
    )

    my_regs = [r for r in _registrations_for_user(regs_ref, user_uid) if _active_registration(r.to_dict() or {})]
    if not my_regs:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Registration not found.",
        )

    my_reg_doc = my_regs[0]
    reg_data = my_reg_doc.to_dict() or {}

    member_uids = reg_data.get("member_uids") or [user_uid]
    if user_uid not in member_uids:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not a member of this squad.",
        )

    is_admin = is_admin_user(current_user)
    if event.team_settings and event.team_settings.lock_rosters_at:
        lock_dt = _parse_utc(str(event.team_settings.lock_rosters_at))
        if lock_dt <= datetime.now(timezone.utc) and not is_admin:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="The event roster lock deadline has passed. Roster modifications are no longer permitted.",
            )

    if not reg_data.get("is_team_leader") and not is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the squad leader or an admin can unlock the squad roster.",
        )

    now_ts = now_iso()
    for m_uid in member_uids:
        m_docs = _user_own_registrations(regs_ref, m_uid)
        for m_doc in m_docs:
            m_doc.reference.update({
                "roster_locked": False,
                "looking_for_team": True,
                "updated_at": now_ts,
            })

    fresh_caller = regs_ref.document(my_reg_doc.id).get().to_dict() or {}
    fresh_caller["id"] = my_reg_doc.id
    _hydrate_single_registration_profiles(fresh_caller)
    return RegistrationDocument.model_validate(fresh_caller)


@router.patch("/{id}/teams/{team_id}/roster")
def admin_update_team_roster(
    id: str,
    team_id: str,
    payload: AdminUpdateTeamRosterRequest,
    admin: Dict[str, Any] = Depends(get_admin_user),
):
    """Admin updates squad members, team lead, and team name.
    
    Bypasses deadline and lock checks, and automatically syncs the linked Event SPG.
    """
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event = _doc_to_event_document(event_doc)

    regs_ref = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
    )

    now_ts = now_iso()
    new_members = list(dict.fromkeys([m.strip() for m in payload.member_uids if m and m.strip()]))
    if not new_members:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A team must have at least one member.",
        )
    if payload.leader_uid not in new_members:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Team leader must be one of the members.",
        )

    # Locate existing registrations matching team_id, spg_id, user_id, or team_name
    matching_docs = []
    clean_id = team_id
    for prefix in ("name_", "team_", "spg_"):
        if team_id.startswith(prefix):
            clean_id = team_id[len(prefix):]
            break

    for search_term in (team_id, clean_id):
        if not matching_docs:
            t_docs = list(regs_ref.where("team_id", "==", search_term).stream())
            if t_docs:
                matching_docs = t_docs
        if not matching_docs:
            s_docs = list(regs_ref.where("spg_id", "==", search_term).stream())
            if s_docs:
                matching_docs = s_docs
        if not matching_docs:
            u_docs = list(regs_ref.where("user_id", "==", search_term).stream())
            if u_docs:
                matching_docs = u_docs
        if not matching_docs:
            n_docs = list(regs_ref.where("team_name", "==", search_term).stream())
            if n_docs:
                matching_docs = n_docs

    existing_team_id = None
    existing_spg_id = None
    existing_team_name = None
    old_member_uids = set()

    for d in matching_docs:
        d_dict = d.to_dict() or {}
        if not existing_team_id and d_dict.get("team_id"):
            existing_team_id = d_dict.get("team_id")
        if not existing_spg_id and d_dict.get("spg_id"):
            existing_spg_id = d_dict.get("spg_id")
        if not existing_team_name and d_dict.get("team_name"):
            existing_team_name = d_dict.get("team_name")
        for m in d_dict.get("member_uids") or []:
            old_member_uids.add(m)
        if d_dict.get("user_id"):
            old_member_uids.add(d_dict.get("user_id"))

    canonical_team_id = existing_team_id or f"team_{uuid.uuid4().hex[:8]}"
    final_team_name = (payload.team_name or existing_team_name or f"Team {payload.leader_uid[:5]}").strip()

    # Detach removed members
    removed_uids = old_member_uids - set(new_members)
    for r_uid in removed_uids:
        r_docs = _user_own_registrations(regs_ref, r_uid)
        for rd in r_docs:
            rd.reference.update({
                "team_id": None,
                "team_name": None,
                "spg_id": None,
                "is_team_leader": False,
                "member_uids": [r_uid],
                "looking_for_team": True,
                "roster_locked": False,
                "updated_at": now_ts,
            })

    # Ensure SPG exists and is updated
    final_spg_id = existing_spg_id
    if final_spg_id:
        try:
            spg_doc = db.collection(SPGS_COLLECTION).document(final_spg_id).get()
            if spg_doc.exists:
                db.collection(SPGS_COLLECTION).document(final_spg_id).update({
                    "name": final_team_name,
                    "member_ids": new_members,
                    "lead_id": payload.leader_uid,
                    "updated_at": now_ts,
                })
        except Exception:
            pass
    else:
        # Mint SPG for this squad
        final_spg_id, spg_data = _event_spg_data(
            event, event_id, payload.leader_uid, new_members, final_team_name
        )
        db.collection(SPGS_COLLECTION).document(final_spg_id).set(spg_data)

    # Update or create registration documents for each new member
    for m_uid in new_members:
        m_docs = _user_own_registrations(regs_ref, m_uid)
        shared_fields = {
            "team_id": canonical_team_id,
            "team_name": final_team_name,
            "spg_id": final_spg_id,
            "member_uids": new_members,
            "looking_for_team": False,
            "roster_locked": True,
            "updated_at": now_ts,
        }
        if m_docs:
            for md in m_docs:
                m_owner = (md.to_dict() or {}).get("user_id") or (md.to_dict() or {}).get("uid") or md.id
                m_update = dict(shared_fields)
                m_update["is_team_leader"] = (m_owner == payload.leader_uid)
                md.reference.update(m_update)
        else:
            new_reg = {
                "id": m_uid,
                "uid": m_uid,
                "event_id": event_id,
                "user_id": m_uid,
                "is_team_leader": (m_uid == payload.leader_uid),
                "custom_responses": {},
                "team_custom_responses": {},
                "member_responses": {},
                "pending_invites": [],
                "selected_track_id": None,
                "invite_code": None,
                "submission": None,
                "status": RegistrationStatus.REGISTERED.value,
                "checked_in_at": None,
                "checked_in_by": None,
                "registered_at": now_ts,
                **shared_fields,
            }
            regs_ref.document(m_uid).set(new_reg)
            try:
                from google.cloud.firestore import Increment
                db.collection(EVENTS_COLLECTION).document(event_id).update({
                    "stats.registered_count": Increment(1),
                })
            except Exception:
                try:
                    edoc = db.collection(EVENTS_COLLECTION).document(event_id).get()
                    if edoc.exists:
                        curr_c = int(((edoc.to_dict() or {}).get("stats") or {}).get("registered_count", 0))
                        db.collection(EVENTS_COLLECTION).document(event_id).update({
                            "stats.registered_count": curr_c + 1,
                        })
                except Exception:
                    pass

    return {
        "success": True,
        "message": f"Squad '{final_team_name}' updated with {len(new_members)} members.",
        "team_id": canonical_team_id,
        "spg_id": final_spg_id,
    }




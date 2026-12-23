"""Event RSVP registration and cancellation endpoints."""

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

# --- RSVP / Registration Endpoints ---


@router.post(
    "/{id}/register",
    response_model=RegistrationDocument,
    status_code=status.HTTP_201_CREATED,
)
def register_for_event(
    id: str,
    payload: EventRegisterRequest,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """RSVP solo or register a team for an event.

    Enforces eligibility checks, capacity/waitlist limits, and event SPG spawning.
    """
    user_uid = get_user_uid(current_user)
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    event = _doc_to_event_document(event_doc)

    # 1. Check Event Status & Deadline
    if (
        event.status != EventStatus.PUBLISHED.value
        and event.status != EventStatus.ONGOING.value
    ):
        if not (event.status == EventStatus.DRAFT.value and is_admin_user(current_user)):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Registration is not open for this event (status: {event.status})",
            )
    if event.schedule.registration_deadline and _parse_utc(
        event.schedule.registration_deadline
    ) < datetime.now(timezone.utc):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Registration deadline for this event has passed",
        )

    # 2. Check Team vs Solo Participation Rules
    payload_members = list(dict.fromkeys(payload.member_uids or []))
    member_uids = [user_uid] + [m for m in payload_members if m != user_uid]
    if event.participation.mode.value == "solo":
        confirmed_member_uids = [user_uid]
        invited_uids: List[str] = []
        team_name = None
    else:
        # Team mode: under Register-First, individual RSVP does not require upfront team_name
        team_name = payload.team_name.strip() if payload.team_name else None
        invited_uids = [m for m in payload_members if m and m != user_uid]
        total_intended = 1 + len(invited_uids)
        if total_intended > event.participation.max_team_size:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Maximum team size is {event.participation.max_team_size}",
            )
        confirmed_member_uids = [user_uid]

    # 3. Check every participant's profile and event eligibility.
    member_profiles = {}
    user_doc = db.collection(USERS_COLLECTION).document(user_uid).get()
    user_profile = user_doc.to_dict() if user_doc.exists else {}
    member_profiles[user_uid] = user_profile
    _check_member_eligibility(event, user_uid, user_profile)

    invitee_profiles: Dict[str, Dict[str, Any]] = {}
    for inv_uid in invited_uids:
        i_doc = db.collection(USERS_COLLECTION).document(inv_uid).get()
        if not i_doc.exists:
            matches = list(db.collection(USERS_COLLECTION).where("email", "==", inv_uid).limit(1).stream())
            if not matches:
                matches = list(db.collection(USERS_COLLECTION).where("firebase_uid", "==", inv_uid).limit(1).stream())
            if matches:
                i_doc = matches[0]
        i_data = i_doc.to_dict() if i_doc and i_doc.exists else {}
        actual_inv_uid = i_doc.id if i_doc and i_doc.exists else inv_uid
        _check_member_eligibility(event, actual_inv_uid, i_data)
        invitee_profiles[actual_inv_uid] = i_data
        member_profiles[actual_inv_uid] = i_data

    # 4. Validate custom intake fields (individual vs team applies_to)
    custom_fields = event.custom_registration_fields or []
    cleaned_custom_responses: Dict[str, Any] = dict(payload.custom_responses or {})
    cleaned_member_responses: Dict[str, Dict[str, Any]] = {
        m_uid: dict(res) for m_uid, res in (payload.member_responses or {}).items()
    }

    for cf in custom_fields:
        f_id = cf.field_id
        if cf.applies_to == "team":
            # Team fields are answered on the Team Page / Hub after registration
            continue
        else:
            # Individual field
            if event.participation.mode.value == "solo" or member_uids == [user_uid]:
                val = cleaned_custom_responses.get(f_id)
                if val is None:
                    val = cleaned_member_responses.get(user_uid, {}).get(f_id)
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
                cleaned_custom_responses[f_id] = val
                cleaned_member_responses.setdefault(user_uid, {})[f_id] = val
            else:
                for m_uid in member_uids:
                    m_val = cleaned_member_responses.get(m_uid, {}).get(f_id)
                    if m_val is None:
                        m_val = cleaned_custom_responses.get(f_id)
                    if cf.required and (m_val is None or (isinstance(m_val, str) and not m_val.strip())):
                        member_label = "for yourself" if m_uid == user_uid else f"for teammate ({member_profiles.get(m_uid, {}).get('display_name') or m_uid})"
                        detail = f"'{cf.label}' is required {member_label}. Please provide a value." if len(member_uids) > 1 else f"'{cf.label}' is required. Please provide a value."
                        raise HTTPException(
                            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                            detail=detail,
                        )
                    if m_val is not None and cf.field_type == "select" and cf.options:
                        if str(m_val) not in cf.options:
                            raise HTTPException(
                                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                                detail=f"Please select a valid option for '{cf.label}'.",
                            )
                    cleaned_member_responses.setdefault(m_uid, {})[f_id] = m_val

    # 5. Validate track choice
    selected_track_id = payload.selected_track_id
    if selected_track_id:
        track_exists = any(t.track_id == selected_track_id for t in (event.event_tracks or []))
        if not track_exists:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Track '{selected_track_id}' is not a valid track for this event.",
            )

    # 6. Reserve capacity and create the registration/SPG in one transaction.
    regs_ref = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
    )
    reg_id = user_uid
    now_timestamp = now_iso()
    event_ref = db.collection(EVENTS_COLLECTION).document(event_id)
    reg_ref = regs_ref.document(reg_id)

    def reserve(transaction):
        fresh = event_ref.get(transaction=transaction).to_dict() or {}
        fresh_event = EventDocument.model_validate({**fresh, "id": event_id})
        if fresh_event.status not in {
            EventStatus.PUBLISHED.value,
            EventStatus.ONGOING.value,
        }:
            if not (fresh_event.status == EventStatus.DRAFT.value and is_admin_user(current_user)):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Registration is not open for this event (status: {fresh_event.status})",
                )
        if fresh_event.schedule.registration_deadline and _parse_utc(
            fresh_event.schedule.registration_deadline
        ) < datetime.now(timezone.utc):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Registration deadline for this event has passed",
            )
        if fresh_event.participation.mode.value == "solo" and member_uids != [user_uid]:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Event participation changed; submit a solo registration.",
            )
        if fresh_event.participation.mode.value == "team":
            if team_name and len(member_uids) > 1:
                if not (
                    fresh_event.participation.min_team_size
                    <= len(member_uids)
                    <= fresh_event.participation.max_team_size
                ):
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail="Event team-size rules changed; review the registration.",
                    )
            if fresh_event.team_settings and fresh_event.team_settings.lock_rosters_at:
                lock_dt = _parse_utc(str(fresh_event.team_settings.lock_rosters_at))
                if lock_dt <= datetime.now(timezone.utc) and not is_admin_user(current_user):
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Team registrations are locked for this event.",
                    )

        if selected_track_id:
            fresh_track = next((t for t in (fresh_event.event_tracks or []) if t.track_id == selected_track_id), None)
            if fresh_track and fresh_track.max_teams:
                track_regs = list(
                    transaction.get(regs_ref.where("selected_track_id", "==", selected_track_id))
                )
                active_track_teams = sum(1 for d in track_regs if _active_registration(d.to_dict() or {}))
                if active_track_teams >= fresh_track.max_teams:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Track '{fresh_track.name}' has reached its maximum capacity of {fresh_track.max_teams} teams.",
                    )

        for member_uid in confirmed_member_uids:
            _check_member_eligibility(
                fresh_event, member_uid, member_profiles[member_uid]
            )
        for member_uid in confirmed_member_uids:
            if any(
                _active_registration(doc.to_dict() or {})
                for doc in _registrations_for_user(
                    regs_ref, member_uid, transaction=transaction
                )
            ):
                detail = (
                    "You are already registered for this event."
                    if member_uid == user_uid
                    else f"{member_profiles.get(member_uid, {}).get('display_name') or member_uid} is already registered for this event."
                )
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=detail,
                )

        registered = int((fresh.get("stats") or {}).get("registered_count", 0))
        maximum = fresh_event.participation.max_participants
        fits = maximum is None or registered + len(confirmed_member_uids) <= maximum
        reg_status = (
            RegistrationStatus.REGISTERED.value
            if fits
            else RegistrationStatus.WAITLISTED.value
        )
        spg_id = None
        should_spawn_spg = (
            fresh_event.participation.requires_event_spg
            or (fresh_event.team_settings and fresh_event.team_settings.auto_convert_to_spg)
        ) and fits
        if should_spawn_spg and team_name:
            spg_id, spg_data = _event_spg_data(
                fresh_event, event_id, user_uid, confirmed_member_uids, team_name
            )
            transaction.set(db.collection(SPGS_COLLECTION).document(spg_id), spg_data)

        team_id = f"team_{uuid.uuid4().hex[:8]}" if team_name else None
        is_team_leader = bool(team_name)
        invite_code = secrets.token_hex(3).upper() if team_name else None
        looking_for_team = True if fresh_event.participation.mode.value == "team" else False

        registration_data = {
            "id": user_uid,
            "uid": user_uid,
            "event_id": event_id,
            "user_id": user_uid,
            "team_id": team_id,
            "team_name": team_name,
            "is_team_leader": is_team_leader,
            "looking_for_team": looking_for_team,
            "member_uids": confirmed_member_uids,
            "spg_id": spg_id,
            "spg_status": None,
            "custom_responses": cleaned_custom_responses,
            "team_custom_responses": {},
            "member_responses": cleaned_member_responses,
            "pending_invites": [],
            "selected_track_id": selected_track_id,
            "invite_code": invite_code,
            "submission": None,
            "status": reg_status,
            "checked_in_at": None,
            "checked_in_by": None,
            "registered_at": now_timestamp,
        }
        transaction.set(reg_ref, registration_data)
        if fits:
            transaction.update(
                event_ref,
                {
                    "stats.registered_count": registered + len(confirmed_member_uids),
                    "updated_at": now_timestamp,
                },
            )
        return registration_data

    registration_data = run_event_transaction(reserve)

    # Issue formal pending invitations for each invited squad teammate
    if invited_uids:
        now_ts = now_iso()
        inviter_name = user_profile.get("full_name") or "Team Lead"
        inviter_email = user_profile.get("email") or ""
        spawned_spg_id = registration_data.get("spg_id")

        for inv_uid in invited_uids:
            inv_p = invitee_profiles.get(inv_uid, {})
            inv_id = f"inv_{uuid.uuid4().hex[:12]}"
            inv_doc = {
                "id": inv_id,
                "type": "event_spg" if spawned_spg_id else "event_team",
                "target_id": spawned_spg_id if spawned_spg_id else event_id,
                "target_name": team_name or event.title,
                "event_id": event_id,
                "spg_id": spawned_spg_id,
                "team_name": team_name,
                "inviter_uid": user_uid,
                "inviter_name": inviter_name,
                "inviter_email": inviter_email,
                "invitee_uid": inv_uid,
                "invitee_name": inv_p.get("full_name") or "Club Member",
                "invitee_email": inv_p.get("email") or "",
                "status": "pending",
                "role": "member",
                "created_at": now_ts,
                "updated_at": now_ts,
            }
            db.collection("invitations").document(inv_id).set(inv_doc)

    _hydrate_single_registration_profiles(registration_data)

    return RegistrationDocument.model_validate(registration_data)


@router.delete("/{id}/register")
def cancel_registration(
    id: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Cancel current user's registration and promote next waitlisted team if any."""
    user_uid = get_user_uid(current_user)
    event_doc = _get_event_doc_or_404(id)
    event_id = event_doc.id
    regs_ref = (
        db.collection(EVENTS_COLLECTION)
        .document(event_id)
        .collection(REGISTRATIONS_SUBCOLLECTION)
    )
    now_timestamp = now_iso()

    def cancel_and_promote(transaction):
        # --- Reads phase (must precede all transaction writes) ---
        all_user_regs = _registrations_for_user(
            regs_ref, user_uid, transaction=transaction
        )
        active_regs = [
            doc for doc in all_user_regs if _active_registration(doc.to_dict() or {})
        ]
        if not active_regs:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="No registration found where you are registered",
            )

        reg_doc = active_regs[0]
        reg_data = reg_doc.to_dict() or {}
        prev_status = reg_data.get("status")
        event_ref = db.collection(EVENTS_COLLECTION).document(event_id)
        event_snap = event_ref.get(transaction=transaction)
        fresh = event_snap.to_dict() or {}
        fresh_event = _doc_to_event_document(event_snap)

        if reg_data.get("team_name") and fresh_event.team_settings and fresh_event.team_settings.lock_rosters_at:
            lock_dt = _parse_utc(str(fresh_event.team_settings.lock_rosters_at))
            if lock_dt <= datetime.now(timezone.utc) and not is_admin_user(current_user):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Team rosters are locked for this event. Cancellations and modifications are not permitted.",
                )

        current_count = int((fresh.get("stats") or {}).get("registered_count", 0))

        spg_ref = None
        spg_snap = None
        if reg_data.get("spg_id"):
            spg_ref = db.collection(SPGS_COLLECTION).document(reg_data["spg_id"])
            spg_snap = spg_ref.get(transaction=transaction)

        curr_members = reg_data.get("member_uids") or [user_uid]
        remaining = [m for m in curr_members if m != user_uid]
        is_owner = (reg_doc.id == user_uid or reg_data.get("user_id") == user_uid)
        was_lead = is_owner and bool(reg_data.get("is_team_leader"))

        remaining_docs_by_uid: Dict[str, List[Any]] = {}
        if remaining:
            remaining_docs_by_uid = {
                rem_uid: [
                    doc
                    for doc in _user_own_registrations(regs_ref, rem_uid, transaction=transaction)
                    if doc.id == rem_uid or (doc.to_dict() or {}).get("user_id") == rem_uid
                ]
                for rem_uid in remaining
            }

        own_regs = [
            doc
            for doc in _user_own_registrations(regs_ref, user_uid, transaction=transaction)
            if doc.id == user_uid or (doc.to_dict() or {}).get("user_id") == user_uid
        ]

        should_promote = prev_status in {
            RegistrationStatus.REGISTERED.value,
            RegistrationStatus.CHECKED_IN.value,
        }
        waitlist: List[Any] = []
        if should_promote:
            try:
                waitlist_query = (
                    regs_ref.where(filter=FieldFilter("status", "==", RegistrationStatus.WAITLISTED.value))
                    if FieldFilter
                    else regs_ref.where("status", "==", RegistrationStatus.WAITLISTED.value)
                )
            except Exception:
                waitlist_query = regs_ref.where("status", "==", RegistrationStatus.WAITLISTED.value)
            waitlist_docs = list(transaction.get(waitlist_query))
            waitlist = sorted(
                waitlist_docs,
                key=lambda d: (d.to_dict() or {}).get("registered_at") or "",
            )[:1]

        # --- Writes phase ---
        if remaining:
            new_lead_uid = remaining[0] if was_lead else None
            updated_reg_ids = set()
            for rem_uid in remaining:
                for r_doc in remaining_docs_by_uid.get(rem_uid, []):
                    r_update: Dict[str, Any] = {
                        "member_uids": remaining,
                        "looking_for_team": True,
                        "updated_at": now_timestamp,
                    }
                    if was_lead and rem_uid == new_lead_uid:
                        r_update["is_team_leader"] = True
                    transaction.update(r_doc.reference, r_update)
                    updated_reg_ids.add(r_doc.id)

            # If reg_doc is a shared team document owned by another user (e.g. Lead), update its members without cancelling it
            if not is_owner and reg_doc.id not in updated_reg_ids:
                transaction.update(
                    reg_doc.reference,
                    {
                        "member_uids": remaining,
                        "updated_at": now_timestamp,
                    },
                )

            if spg_ref and spg_snap and spg_snap.exists:
                spg_data = spg_snap.to_dict() or {}
                new_spg_members = [m for m in (spg_data.get("member_ids") or []) if m != user_uid]
                spg_update: Dict[str, Any] = {
                    "member_ids": new_spg_members,
                    "updated_at": now_timestamp,
                }
                if was_lead and new_lead_uid:
                    spg_update["lead_id"] = new_lead_uid
                transaction.update(spg_ref, spg_update)
        else:
            if spg_ref and spg_snap and spg_snap.exists:
                transaction.update(
                    spg_ref,
                    {"status": "disbanded", "updated_at": now_timestamp},
                )

        # Cancel caller's own registration document(s)
        if own_regs:
            for o_doc in own_regs:
                transaction.update(
                    o_doc.reference,
                    {
                        "status": RegistrationStatus.CANCELLED.value,
                        "team_id": None,
                        "team_name": None,
                        "spg_id": None,
                        "is_team_leader": False,
                        "member_uids": [user_uid],
                        "looking_for_team": False,
                        "updated_at": now_timestamp,
                    },
                )
        elif is_owner:
            transaction.update(
                reg_doc.reference,
                {
                    "status": RegistrationStatus.CANCELLED.value,
                    "team_id": None,
                    "team_name": None,
                    "spg_id": None,
                    "is_team_leader": False,
                    "member_uids": [user_uid],
                    "looking_for_team": False,
                    "updated_at": now_timestamp,
                },
            )

        if not should_promote:
            return

        updated_count = max(0, current_count - 1)
        if waitlist:
            next_reg = waitlist[0]
            next_data = next_reg.to_dict() or {}
            next_member_uids = next_data.get("member_uids") or [
                next_data.get("user_id")
            ]
            next_members = len(next_member_uids)
            maximum = fresh_event.participation.max_participants
            if maximum is None or updated_count + next_members <= maximum:
                promotion = {
                    "status": RegistrationStatus.REGISTERED.value,
                    "updated_at": now_timestamp,
                }
                if (
                    fresh_event.participation.requires_event_spg
                    and next_data.get("team_name")
                    and not next_data.get("spg_id")
                ):
                    spg_id, spg_data = _event_spg_data(
                        fresh_event,
                        event_id,
                        next_data.get("user_id") or "",
                        next_member_uids,
                        next_data.get("team_name"),
                    )
                    transaction.set(
                        db.collection(SPGS_COLLECTION).document(spg_id), spg_data
                    )
                    promotion.update(
                        {
                            "spg_id": spg_id,
                        }
                    )
                transaction.update(next_reg.reference, promotion)
                updated_count += next_members

        transaction.update(
            event_ref,
            {
                "stats.registered_count": updated_count,
                "updated_at": now_timestamp,
            },
        )

    run_event_transaction(cancel_and_promote)

    # Cancel any invitations associated with this action
    try:
        inv_col = db.collection("invitations")
        try:
            inv_query = (
                inv_col.where(filter=FieldFilter("event_id", "==", event_id))
                if FieldFilter
                else inv_col.where("event_id", "==", event_id)
            )
        except Exception:
            inv_query = inv_col.where("event_id", "==", event_id)
        for pinv in inv_query.stream():
            p_data = pinv.to_dict() or {}
            # Lead cancels all pending invitations they sent
            if p_data.get("inviter_uid") == user_uid and p_data.get("status") == "pending":
                pinv.reference.update({"status": "cancelled", "updated_at": now_timestamp})
            # Member leaving cancels their invitation for this event
            elif p_data.get("invitee_uid") == user_uid and p_data.get("status") in ("accepted", "pending"):
                pinv.reference.update({"status": "cancelled", "updated_at": now_timestamp})
    except Exception:
        pass

    return {"message": "Registration cancelled successfully"}




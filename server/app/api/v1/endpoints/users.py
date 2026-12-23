try:
    from google.cloud.firestore_v1.base_query import FieldFilter
except Exception:
    FieldFilter = None
"""Unified Users & Students API endpoints.

Implements the specification in server/plan.md (Single Source of Truth: users/{uid}).
"""

import csv
import io
import json
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple
import logging
import urllib.error
import urllib.request

from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File, status
from fastapi.responses import Response
from firebase_admin import auth, firestore
from google.api_core.exceptions import AlreadyExists

from app.api.security import get_admin_user, get_current_user, get_optional_current_user
from app.services.discord_link import consume_link, unlink_member
from app.services.firebase import db, upload_file_to_storage
from app.services.images import ImageRejected, read_image
from app.services.config import get_settings
from app.schemas.users import (
    AdminBulkResolveEmailsRequest,
    AdminBulkResolveEmailsResponse,
    AdminBulkSkippedItem,
    AdminBulkUserUpdateRequest,
    AdminBulkUserUpdateResponse,
    AdminUserUpdateRequest,
    AdminMemberListResponse,
    BatchUserProfilesRequest,
    BatchUserProfilesResponse,
    DiscordVerifyRequest,
    LeaderboardEntry,
    LeaderboardResponse,
    MemberTier,
    SocialLinks,
    TrackPoints,
    UserListResponse,
    UserMeResponse,
    UserPublicResponse,
    UserUpdateRequest,
)

router = APIRouter(prefix="/users", tags=["Users"])
settings = get_settings()

USERS_COLLECTION = "users"
VALID_TRACKS = {"total", "kaggle", "product", "research", "misc"}

logger = logging.getLogger(__name__)


from app.utils import now_iso, resolve_batch_year


def _normalize_tier(raw_tier: Any) -> MemberTier:
    if isinstance(raw_tier, MemberTier):
        return raw_tier
    if str(raw_tier or "").lower().strip() == "advanced":
        return MemberTier.ADVANCED
    return MemberTier.BEGINNER


def _normalize_points(points_raw: Any) -> TrackPoints:
    if not isinstance(points_raw, dict):
        return TrackPoints()

    def _safe_int(val: Any) -> int:
        try:
            return max(0, int(val or 0))
        except (ValueError, TypeError):
            return 0

    return TrackPoints(
        total=_safe_int(points_raw.get("total")),
        kaggle=_safe_int(points_raw.get("kaggle")),
        product=_safe_int(points_raw.get("product")),
        research=_safe_int(points_raw.get("research")),
        misc=_safe_int(points_raw.get("misc")),
    )


def _get_user_live_points(uid: str) -> Optional[TrackPoints]:
    try:
        query = db.collection("contributions")
        if FieldFilter is not None:
            query = query.where(filter=FieldFilter("user_id", "==", uid)).where(filter=FieldFilter("status", "==", "approved"))
        else:
            query = query.where("user_id", "==", uid).where("status", "==", "approved")
        docs = query.stream()
        totals = {"total": 0, "research": 0, "product": 0, "kaggle": 0, "misc": 0}
        valid_tracks = ("research", "product", "kaggle", "misc")
        has_contrib = False
        for doc in docs:
            d = doc.to_dict() or {}
            pts = d.get("points")
            if isinstance(pts, int):
                has_contrib = True
                trk = d.get("track") if d.get("track") in valid_tracks else "misc"
                totals["total"] += pts
                totals[trk] += pts
        if has_contrib and totals["total"] > 0:
            return TrackPoints(**totals)
    except Exception as exc:
        logger.warning("Could not fetch user live points: %s", exc)
    return None


import time

_CACHE_TTL_SECONDS = 30.0

_live_points_cache: Dict[str, Any] = {"timestamp": 0.0, "data": {}}
_users_list_cache: Dict[str, Any] = {"timestamp": 0.0, "data": []}


def invalidate_users_cache():
    _live_points_cache["timestamp"] = 0.0
    _users_list_cache["timestamp"] = 0.0


def _get_live_contributions_points_map() -> Dict[str, Dict[str, int]]:
    now = time.time()
    if now - _live_points_cache["timestamp"] < _CACHE_TTL_SECONDS and _live_points_cache["data"]:
        return _live_points_cache["data"]

    totals: Dict[str, Dict[str, int]] = {}
    valid_tracks = ("research", "product", "kaggle", "misc")
    try:
        docs = (
            db.collection("contributions")
            .where("status", "==", "approved")
            .stream()
        )
        for doc in docs:
            d = doc.to_dict() or {}
            uid = d.get("user_id")
            pts = d.get("points")
            if not isinstance(uid, str) or not isinstance(pts, int):
                continue
            trk = d.get("track") if d.get("track") in valid_tracks else "misc"
            if uid not in totals:
                totals[uid] = {"total": 0, "research": 0, "product": 0, "kaggle": 0, "misc": 0}
            totals[uid]["total"] += pts
            totals[uid][trk] += pts
        _live_points_cache["timestamp"] = now
        _live_points_cache["data"] = totals
    except Exception as exc:
        logger.warning("Could not fetch live contribution points: %s", exc)
        return _live_points_cache.get("data") or {}
    return totals


def _get_all_users_raw() -> List[Dict[str, Any]]:
    now = time.time()
    if now - _users_list_cache["timestamp"] < _CACHE_TTL_SECONDS and _users_list_cache["data"]:
        return _users_list_cache["data"]

    items: List[Dict[str, Any]] = []
    try:
        docs = db.collection(USERS_COLLECTION).stream()
        for doc in docs:
            d = doc.to_dict() or {}
            d["_id"] = doc.id
            items.append(d)
        _users_list_cache["timestamp"] = now
        _users_list_cache["data"] = items
    except Exception as exc:
        logger.warning("Could not fetch users list: %s", exc)
        return _users_list_cache.get("data") or []
    return items


def _resolve_social_links(data: Dict[str, Any]) -> SocialLinks:
    social_raw = dict(data.get("social_links") or {})
    discord_username = data.get("discord_username")
    discord_id = data.get("discord_id")
    current_discord = str(social_raw.get("discord") or "").strip()

    # If current value is missing or a raw numeric snowflake ID, prefer real username
    if discord_username and (not current_discord or current_discord.isdigit()):
        social_raw["discord"] = str(discord_username).strip()
    elif not current_discord and (discord_username or discord_id):
        discord_val = discord_username or discord_id
        if discord_val:
            social_raw["discord"] = str(discord_val).strip()
    return SocialLinks(**social_raw) if isinstance(social_raw, dict) else SocialLinks()


def _to_user_me(
    uid: str,
    data: Dict[str, Any],
    live_points: Optional[TrackPoints] = None,
    allow_fetch: bool = True,
) -> UserMeResponse:
    if live_points is not None:
        points = live_points
    elif allow_fetch:
        live = _get_user_live_points(uid)
        points = live if live is not None else _normalize_points(data.get("points"))
    else:
        points = _normalize_points(data.get("points"))
    social_links = _resolve_social_links(data)

    raw_tier = data.get("tier")
    tier = _normalize_tier(raw_tier)

    role_label = data.get("role_label")
    if not role_label and str(raw_tier or "").lower().strip() in {"core", "custom"}:
        role_label = str(raw_tier).strip().lower()

    raw_skills = data.get("skills")
    if isinstance(raw_skills, list):
        skills = [str(s).strip() for s in raw_skills if str(s).strip()]
    elif isinstance(raw_skills, str) and raw_skills.strip():
        skills = [s.strip() for s in raw_skills.split(",") if s.strip()]
    else:
        skills = []

    return UserMeResponse(
        id=uid,
        email=data.get("email") or "",
        full_name=data.get("full_name") or "Club Member",
        avatar_url=data.get("avatar_url"),
        discord_id=data.get("discord_id"),
        discord_username=data.get("discord_username"),
        discord_link_version=data.get("discord_link_version"),
        is_admin=bool(data.get("is_admin", False)),
        is_member=bool(data.get("is_member", False)),
        tier=tier,
        role_label=role_label,
        batch_year=resolve_batch_year(data.get("batch_year"), data.get("email") or ""),
        is_verified=bool(data.get("is_verified") and data.get("discord_link_version") == 1),
        verified_at=data.get("verified_at"),
        points=points,
        bio=data.get("bio"),
        skills=skills,
        social_links=social_links,
        created_at=data.get("created_at"),
        updated_at=data.get("updated_at"),
        last_login=data.get("last_login"),
    )


def _to_user_public(
    uid: str,
    data: Dict[str, Any],
    live_points: Optional[TrackPoints] = None,
    allow_fetch: bool = False,
) -> UserPublicResponse:
    if live_points is not None:
        points = live_points
    elif allow_fetch:
        live = _get_user_live_points(uid)
        points = live if live is not None else _normalize_points(data.get("points"))
    else:
        points = _normalize_points(data.get("points"))
    social_links = _resolve_social_links(data)

    raw_tier = data.get("tier")
    tier = _normalize_tier(raw_tier)

    role_label = data.get("role_label")
    if not role_label and str(raw_tier or "").lower().strip() in {"core", "custom"}:
        role_label = str(raw_tier).strip().lower()

    raw_skills = data.get("skills")
    if isinstance(raw_skills, list):
        skills = [str(s).strip() for s in raw_skills if str(s).strip()]
    elif isinstance(raw_skills, str) and raw_skills.strip():
        skills = [s.strip() for s in raw_skills.split(",") if s.strip()]
    else:
        skills = []

    return UserPublicResponse(
        id=uid,
        full_name=data.get("full_name") or "Club Member",
        avatar_url=data.get("avatar_url"),
        bio=data.get("bio"),
        is_member=bool(data.get("is_member", False)),
        tier=tier,
        role_label=role_label,
        batch_year=resolve_batch_year(data.get("batch_year"), data.get("email") or ""),
        is_verified=bool(data.get("is_verified") and data.get("discord_link_version") == 1),
        skills=skills,
        social_links=social_links,
        points=points,
    )


def _cached_live_points_for_user(uid: str, email: Optional[str] = None) -> Optional[TrackPoints]:
    live_points_map = _get_live_contributions_points_map()
    live_pts_dict = live_points_map.get(uid) or (live_points_map.get(email) if email else None)
    if live_pts_dict is not None:
        return TrackPoints(**live_pts_dict)
    if live_points_map:
        return TrackPoints(total=0, kaggle=0, product=0, research=0, misc=0)
    return None


def _should_refresh_last_login(last_login: Any, min_interval_seconds: int = 900) -> bool:
    if not isinstance(last_login, str) or not last_login.strip():
        return True
    try:
        parsed = datetime.fromisoformat(last_login.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        age = (datetime.now(timezone.utc) - parsed.astimezone(timezone.utc)).total_seconds()
        return age >= min_interval_seconds
    except Exception:
        return True


def _get_or_create_user(user_token: dict) -> UserMeResponse:
    uid = user_token["uid"]
    email = (user_token.get("email") or "").lower().strip()
    name = user_token.get("name") or (email.split("@")[0] if email else "Club Member")
    picture = user_token.get("picture")
    has_admin_claim = user_token.get("admin") is True

    doc_ref = db.collection(USERS_COLLECTION).document(uid)
    doc = doc_ref.get()

    now = now_iso()
    if doc.exists:
        data = doc.to_dict() or {}
        # Keep last login fresh (throttled to 15m) and backfill missing or legacy batch values.
        updates: Dict[str, Any] = {}
        if bool(data.get("is_admin")) != has_admin_claim:
            updates["is_admin"] = has_admin_claim
            data["is_admin"] = has_admin_claim
        resolved_batch = resolve_batch_year(data.get("batch_year"), email)
        if resolved_batch is not None and resolved_batch != data.get("batch_year"):
            updates["batch_year"] = resolved_batch
            data["batch_year"] = resolved_batch
        # Backfill social_links.discord if missing for verified members with discord_id or discord_username
        is_verified = bool(data.get("is_verified") and data.get("discord_link_version") == 1)
        discord_val = data.get("discord_username") or data.get("discord_id")
        current_socials = dict(data.get("social_links") or {})
        if (is_verified or data.get("discord_id")) and discord_val and not current_socials.get("discord"):
            current_socials["discord"] = str(discord_val).strip()
            updates["social_links"] = current_socials
            data["social_links"] = current_socials
        if updates or _should_refresh_last_login(data.get("last_login")):
            updates["last_login"] = now
            updates["updated_at"] = now
            doc_ref.set(updates, merge=True)
            data["last_login"] = now
            data["updated_at"] = now
        live_pts = _cached_live_points_for_user(uid, data.get("email") or email)
        return _to_user_me(uid, data, live_points=live_pts, allow_fetch=False)
    else:
        # Keep an existing member's profile when the site moves from
        # email-keyed records to UID-keyed records. A raw legacy Discord ID is
        # never copied as proof of ownership.
        legacy = db.collection(USERS_COLLECTION).document(email).get().to_dict() or {}
        owned_legacy = legacy if legacy.get("email") == email and legacy.get("firebase_uid") in (None, uid) else {}
        discord_id = str(owned_legacy.get("discord_id") or "")
        proven_link = False
        if owned_legacy.get("discord_link_version") == 1 and discord_id.isdecimal():
            alias = db.collection(USERS_COLLECTION).document(discord_id).get().to_dict() or {}
            proven_link = (alias.get("firebase_uid") == uid and alias.get("email") == email
                           and str(alias.get("discord_id")) == discord_id
                           and alias.get("discord_link_version") == 1)
        new_user = {
            "id": uid,
            "email": email,
            "full_name": owned_legacy.get("full_name") or name,
            "avatar_url": owned_legacy.get("avatar_url") or picture,
            "discord_id": discord_id if proven_link else None,
            "discord_link_version": 1 if proven_link else None,
            "is_admin": has_admin_claim,
            "is_member": bool(owned_legacy.get("is_member", False)),
            "tier": owned_legacy.get("tier") or MemberTier.BEGINNER.value,
            "role_label": owned_legacy.get("role_label"),
            "batch_year": resolve_batch_year(owned_legacy.get("batch_year"), email),
            "is_verified": bool(proven_link and owned_legacy.get("is_verified")),
            "verified_at": owned_legacy.get("verified_at") if proven_link else None,
            "points": owned_legacy.get("points") or {"total": 0, "kaggle": 0, "product": 0, "research": 0, "misc": 0},
            "bio": owned_legacy.get("bio"),
            "skills": owned_legacy.get("skills") or [],
            "social_links": owned_legacy.get("social_links") or {"github": None, "kaggle": None, "linkedin": None, "discord": None},
            "created_at": owned_legacy.get("created_at") or now,
            "updated_at": now,
            "last_login": now,
        }
        try:
            doc_ref.create(new_user)
        except AlreadyExists:
            # A concurrent Discord-link transaction may have created it.
            return _to_user_me(uid, doc_ref.get().to_dict() or {})
        return _to_user_me(uid, new_user)


# ---------------------------------------------------------------------------
# Current Authenticated User Endpoints
# ---------------------------------------------------------------------------

@router.get("/me", response_model=UserMeResponse, summary="Get current authenticated user profile")
def get_me(current_user: dict = Depends(get_current_user)) -> UserMeResponse:
    """Returns the authenticated member's complete profile and cached points."""
    return _get_or_create_user(current_user)


@router.patch("/me", response_model=UserMeResponse, summary="Update own profile details")
def update_me(
    payload: UserUpdateRequest,
    current_user: dict = Depends(get_current_user),
) -> UserMeResponse:
    """Allows a member to update their bio, skills, full_name, avatar, and social links."""
    uid = current_user["uid"]
    doc_ref = db.collection(USERS_COLLECTION).document(uid)
    doc = doc_ref.get()

    if not doc.exists:
        _get_or_create_user(current_user)

    now = now_iso()
    updates: Dict[str, Any] = {"updated_at": now}

    if payload.full_name is not None:
        updates["full_name"] = payload.full_name.strip()
    if "avatar_url" in payload.model_fields_set:
        updates["avatar_url"] = payload.avatar_url.strip() if payload.avatar_url else None
    if payload.bio is not None:
        updates["bio"] = payload.bio.strip()
    if payload.skills is not None:
        updates["skills"] = [s.strip() for s in payload.skills if s.strip()]
    if payload.social_links is not None:
        updates["social_links"] = payload.social_links.model_dump()

    doc_ref.set(updates, merge=True)
    invalidate_users_cache()
    updated = doc_ref.get().to_dict() or {}
    return _to_user_me(uid, updated)


@router.post("/sync", response_model=UserMeResponse, summary="Synchronize OAuth token with Firestore")
def sync_user(current_user: dict = Depends(get_current_user)) -> UserMeResponse:
    """Triggered on login to ensure the student's record is initialized or refreshed."""
    return _get_or_create_user(current_user)


@router.post("/verify-discord", summary="Link Discord ID and notify YUVI bot")
def verify_discord(
    payload: DiscordVerifyRequest,
    current_user: dict = Depends(get_current_user),
):
    """Consume YUVI's private proof, then ask the bot to grant the role."""
    uid = current_user["uid"]
    member = firestore.transactional(consume_link)(db.transaction(), db, payload.link_token, current_user)
    discord_id = member["discord_id"]
    email = member["email"]
    name = member["full_name"]

    # Call YUVI Bot Server to assign Discord role & send DM
    bot_payload = {"discord_id": discord_id, "email": email, "name": name}
    bot_response_data = {"status": "bot_warning", "detail": "Discord role assignment is not configured. Contact a club admin."}

    if settings.bot_internal_secret:
        try:
            req = urllib.request.Request(
                settings.bot_endpoint("/internal/verify-success"),
                data=json.dumps(bot_payload).encode("utf-8"),
                headers={
                    "Content-Type": "application/json",
                    "X-Internal-Secret": settings.bot_internal_secret,
                },
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=10.0) as response:
                bot_res_body = response.read().decode("utf-8")
                bot_response_data = json.loads(bot_res_body)
            if not bot_response_data.get("role_assigned"):
                bot_response_data = {"status": "bot_warning", "detail": "Your account is linked, but the Discord role is pending. Run /auth again to retry."}

            bot_discord_user = bot_response_data.get("discord_username") or bot_response_data.get("username")
            if bot_discord_user and isinstance(bot_discord_user, str) and bot_discord_user.strip():
                clean_bot_user = bot_discord_user.strip()
                current_socials = dict(member.get("social_links") or {})
                current_socials["discord"] = clean_bot_user
                db.collection(USERS_COLLECTION).document(uid).set({
                    "discord_username": clean_bot_user,
                    "social_links": current_socials,
                    "updated_at": now_iso(),
                }, merge=True)
                member["discord_username"] = clean_bot_user
                member["social_links"] = current_socials
        except urllib.error.HTTPError as e:
            error_detail = e.read().decode("utf-8")
            try:
                parsed = json.loads(error_detail)
                detail = parsed.get("detail", error_detail)
            except Exception:
                detail = error_detail
            bot_response_data = {"status": "bot_warning", "detail": str(detail)}
        except (urllib.error.URLError, ValueError, TimeoutError, OSError):
            bot_response_data = {"status": "bot_unreachable", "detail": "The bot could not confirm your role. Run /auth in Discord again to retry."}

    invalidate_users_cache()
    return {
        "success": True,
        "message": "Discord account successfully linked & verified!",
        "discord_id": discord_id,
        "email": email,
        "role_granted": bot_response_data.get("role_granted") if bot_response_data.get("role_assigned") else None,
        "bot_response": bot_response_data,
        "user": _to_user_me(uid, member),
    }


@router.post("/unlink-discord", summary="Unlink Discord account")
def unlink_discord(current_user: dict = Depends(get_current_user)):
    """Unlink Discord ID from the current member profile and revoke Discord roles via YUVI."""
    uid = current_user["uid"]
    existing_doc = db.collection(USERS_COLLECTION).document(uid).get().to_dict() or {}
    old_discord_id = str(existing_doc.get("discord_id") or "")

    updated_doc = firestore.transactional(unlink_member)(db.transaction(), db, current_user)
    invalidate_users_cache()

    if old_discord_id.isdigit() and settings.yuvi_bot_url and settings.bot_internal_secret:
        try:
            bot_url = settings.bot_endpoint("/internal/unlink-discord")
            req = urllib.request.Request(
                bot_url,
                data=json.dumps({"discord_id": old_discord_id}).encode("utf-8"),
                headers={
                    "Content-Type": "application/json",
                    "X-Internal-Secret": settings.bot_internal_secret,
                },
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=5.0):
                pass
        except Exception as exc:
            logger.warning("Failed to notify YUVI to revoke Discord roles for uid=%s: %s", uid, type(exc).__name__)

    return {
        "success": True,
        "message": "Discord account successfully unlinked.",
        "user": _to_user_me(uid, updated_doc),
    }


@router.post("/me/avatar", summary="Upload avatar image")
def upload_avatar(
    file: UploadFile = File(...),
    current_user: dict = Depends(get_current_user),
):
    """Upload custom avatar image to storage and update profile."""
    uid = current_user["uid"]
    try:
        payload, extension = read_image(file.file, file.content_type)
    except ImageRejected as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    destination_path = f"users/{uid}/avatars/{uuid.uuid4().hex}.{extension}"
    try:
        avatar_url = upload_file_to_storage(io.BytesIO(payload), destination_path, file.content_type, shareable=True)
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Image storage is unavailable. Try again later.") from exc

    db.collection(USERS_COLLECTION).document(uid).set({
        "avatar_url": avatar_url,
        "updated_at": now_iso(),
    }, merge=True)
    invalidate_users_cache()

    return {"message": "Avatar updated successfully", "avatar_url": avatar_url}


# ---------------------------------------------------------------------------
# Admin Management Endpoints
# ---------------------------------------------------------------------------

def _apply_user_status_update(
    user_id: str,
    doc_ref: Any,
    *,
    is_member: Optional[bool],
    is_admin: Optional[bool],
    tier: Optional[MemberTier],
    role_label: Optional[str] = None,
    set_role_label: bool = False,
    admin: dict,
    now: str,
) -> None:
    """Apply membership, admin claim, tier, and role_label updates to one canonical user."""
    updates: Dict[str, Any] = {"updated_at": now}

    if is_member is not None:
        updates["is_member"] = is_member
    if is_admin is not None:
        if user_id == admin.get("uid") and not is_admin:
            raise HTTPException(status_code=400, detail="You cannot remove your own admin access.")
        try:
            firebase_user = auth.get_user(user_id)
            claims = dict(firebase_user.custom_claims or {})
            if is_admin:
                claims["admin"] = True
            else:
                claims.pop("admin", None)
            auth.set_custom_user_claims(user_id, claims)
        except auth.UserNotFoundError as exc:
            raise HTTPException(status_code=404, detail="Firebase account not found") from exc
        updates["is_admin"] = is_admin
    if tier is not None:
        updates["tier"] = tier.value
    if set_role_label:
        updates["role_label"] = role_label

    doc_ref.set(updates, merge=True)


def _build_canonical_email_map() -> Dict[str, Tuple[str, Dict[str, Any]]]:
    """Map lowercased email -> (uid, data) for canonical users/{uid} documents."""
    email_map: Dict[str, Tuple[str, Dict[str, Any]]] = {}
    for doc in db.collection(USERS_COLLECTION).stream():
        data = doc.to_dict() or {}
        if data.get("id") != doc.id:
            continue
        email_val = str(data.get("email") or "").strip().lower()
        if email_val:
            email_map[email_val] = (doc.id, data)
    return email_map


@router.post(
    "/bulk-resolve",
    response_model=AdminBulkResolveEmailsResponse,
    summary="Bulk resolve canonical user profiles by email (Admin only)",
)
def bulk_resolve_users_by_email(
    payload: AdminBulkResolveEmailsRequest,
    admin: dict = Depends(get_admin_user),
) -> AdminBulkResolveEmailsResponse:
    """Resolve a list of student emails into canonical public user profiles."""
    email_map = _build_canonical_email_map()
    resolved_users: List[UserPublicResponse] = []
    not_found_emails: List[str] = []

    for email in payload.emails:
        entry = email_map.get(email)
        if not entry:
            not_found_emails.append(email)
            continue
        uid, data = entry
        resolved_users.append(_to_user_public(uid, data))

    return AdminBulkResolveEmailsResponse(
        users=resolved_users,
        not_found_emails=not_found_emails,
    )


@router.patch(
    "/bulk-status",
    response_model=AdminBulkUserUpdateResponse,
    summary="Bulk update member status, admin role, or tier by email (Admin only)",
)
def bulk_update_user_status(
    payload: AdminBulkUserUpdateRequest,
    admin: dict = Depends(get_admin_user),
) -> AdminBulkUserUpdateResponse:
    """Allow admins to bulk-update is_member, is_admin, and/or tier for a list of emails."""
    email_map = _build_canonical_email_map()

    now = now_iso()
    updated_emails: List[str] = []
    not_found_emails: List[str] = []
    skipped: List[AdminBulkSkippedItem] = []

    for email in payload.emails:
        entry = email_map.get(email)
        if not entry:
            not_found_emails.append(email)
            continue
        user_id, _ = entry

        doc_ref = db.collection(USERS_COLLECTION).document(user_id)
        try:
            _apply_user_status_update(
                user_id,
                doc_ref,
                is_member=payload.is_member,
                is_admin=payload.is_admin,
                tier=payload.tier,
                admin=admin,
                now=now,
            )
            updated_emails.append(email)
        except HTTPException as exc:
            skipped.append(AdminBulkSkippedItem(email=email, reason=str(exc.detail)))

    if updated_emails:
        invalidate_users_cache()

    return AdminBulkUserUpdateResponse(
        updated_count=len(updated_emails),
        updated_emails=updated_emails,
        not_found_emails=not_found_emails,
        skipped=skipped,
    )


@router.patch("/{user_id}/status", response_model=UserMeResponse, summary="Update member status, admin role, or tier (Admin only)")
def update_user_status(
    user_id: str,
    payload: AdminUserUpdateRequest,
    admin: dict = Depends(get_admin_user),
) -> UserMeResponse:
    """Allows admins to update is_member, is_admin, and tier for any user."""
    doc_ref = db.collection(USERS_COLLECTION).document(user_id)
    doc = doc_ref.get()

    if not doc.exists:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    data = doc.to_dict() or {}
    if data.get("id") != user_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    _apply_user_status_update(
        user_id,
        doc_ref,
        is_member=payload.is_member,
        is_admin=payload.is_admin,
        tier=payload.tier,
        role_label=payload.role_label,
        set_role_label="role_label" in payload.model_fields_set,
        admin=admin,
        now=now_iso(),
    )
    invalidate_users_cache()
    updated = doc_ref.get().to_dict() or {}
    return _to_user_me(user_id, updated)


def _sanitize_csv_cell(value: Any) -> str:
    """Escape leading formula symbols to protect against CSV formula injection."""
    if value is None:
        return ""
    if isinstance(value, (dict, list)):
        s = json.dumps(value)
    else:
        s = str(value)
    if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + s
    return s


def _query_admin_directory(
    search: str = "",
    is_member: Optional[bool] = None,
    is_admin: Optional[bool] = None,
    tier: Optional[MemberTier] = None,
    is_verified: Optional[bool] = None,
    batch_year: Optional[int] = None,
    track: Optional[str] = None,
    min_points: Optional[int] = None,
    max_points: Optional[int] = None,
    skill: Optional[str] = None,
    has_github: Optional[bool] = None,
    has_linkedin: Optional[bool] = None,
    has_kaggle: Optional[bool] = None,
    sort_by: str = "name_asc",
) -> Tuple[List[UserMeResponse], List[int]]:
    """Filter and sort canonical user documents using cached live points (no N+1 queries)."""
    query = search.strip().lower()
    skill_query = (skill or "").strip().lower()
    track_clean = (track or "").strip().lower()
    live_points_map = _get_live_contributions_points_map()

    members: List[UserMeResponse] = []
    batches_set = set()

    for data in _get_all_users_raw():
        doc_id = data.get("_id", "")
        if data.get("id") != doc_id:
            continue

        live_pts_dict = live_points_map.get(doc_id) or (
            live_points_map.get(data.get("email")) if data.get("email") else None
        )
        if live_pts_dict is not None:
            live_pts = TrackPoints(**live_pts_dict)
        elif live_points_map:
            live_pts = TrackPoints(total=0, kaggle=0, product=0, research=0, misc=0)
        else:
            live_pts = None

        try:
            member = _to_user_me(doc_id, data, live_points=live_pts, allow_fetch=False)
        except Exception as exc:
            logger.warning("Skipping invalid member document %s: %s", doc_id, exc)
            continue

        if member.batch_year is not None:
            batches_set.add(member.batch_year)

        if query:
            matches_search = (
                query in (member.full_name or "").lower()
                or query in (member.email or "").lower()
                or query in (member.id or "").lower()
                or query in (member.discord_username or "").lower()
                or query in (member.discord_id or "").lower()
                or any(query in sk.lower() for sk in member.skills)
            )
            if not matches_search:
                continue

        if is_member is not None and member.is_member != is_member:
            continue
        if is_admin is not None and member.is_admin != is_admin:
            continue
        if tier is not None and member.tier != tier:
            continue
        if is_verified is not None and member.is_verified != is_verified:
            continue
        if batch_year is not None and member.batch_year != batch_year:
            continue
        if track_clean and track_clean in VALID_TRACKS:
            if getattr(member.points, track_clean, 0) <= 0:
                continue
        if min_points is not None and member.points.total < min_points:
            continue
        if max_points is not None and member.points.total > max_points:
            continue
        if skill_query and not any(skill_query in sk.lower() for sk in member.skills):
            continue
        if has_github is not None and bool((member.social_links.github or "").strip()) != has_github:
            continue
        if has_linkedin is not None and bool((member.social_links.linkedin or "").strip()) != has_linkedin:
            continue
        if has_kaggle is not None and bool((member.social_links.kaggle or "").strip()) != has_kaggle:
            continue

        members.append(member)

    sort_key = (sort_by or "name_asc").strip().lower()
    if sort_key == "name_desc":
        members.sort(key=lambda m: ((m.full_name or "").lower(), m.id or ""), reverse=True)
    elif sort_key == "points_desc":
        members.sort(key=lambda m: (m.points.total, (m.full_name or "").lower()), reverse=True)
    elif sort_key == "points_asc":
        members.sort(key=lambda m: (m.points.total, (m.full_name or "").lower()))
    elif sort_key == "batch_desc":
        members.sort(key=lambda m: (m.batch_year or 0, (m.full_name or "").lower()), reverse=True)
    elif sort_key == "batch_asc":
        members.sort(key=lambda m: (m.batch_year or 9999, (m.full_name or "").lower()))
    elif sort_key == "newest":
        members.sort(key=lambda m: (m.created_at or "", m.id or ""), reverse=True)
    elif sort_key == "last_login":
        members.sort(key=lambda m: (m.last_login or "", m.id or ""), reverse=True)
    else:
        members.sort(key=lambda m: ((m.full_name or "").lower(), m.id or ""))

    return members, sorted(batches_set)


@router.get("/admin-directory", response_model=AdminMemberListResponse, summary="Search and filter members for admin management (Admin only)")
def admin_directory(
    search: str = Query("", max_length=100),
    is_member: Optional[bool] = Query(None),
    is_admin: Optional[bool] = Query(None),
    tier: Optional[MemberTier] = Query(None),
    is_verified: Optional[bool] = Query(None),
    batch_year: Optional[int] = Query(None, ge=2000, le=2100),
    track: Optional[str] = Query(None),
    min_points: Optional[int] = Query(None, ge=0),
    max_points: Optional[int] = Query(None, ge=0),
    skill: Optional[str] = Query(None, max_length=60),
    has_github: Optional[bool] = Query(None),
    has_linkedin: Optional[bool] = Query(None),
    has_kaggle: Optional[bool] = Query(None),
    sort_by: str = Query("name_asc"),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    admin: dict = Depends(get_admin_user),
) -> AdminMemberListResponse:
    members, available_batches = _query_admin_directory(
        search=search,
        is_member=is_member,
        is_admin=is_admin,
        tier=tier,
        is_verified=is_verified,
        batch_year=batch_year,
        track=track,
        min_points=min_points,
        max_points=max_points,
        skill=skill,
        has_github=has_github,
        has_linkedin=has_linkedin,
        has_kaggle=has_kaggle,
        sort_by=sort_by,
    )
    start = (page - 1) * page_size
    return AdminMemberListResponse(
        items=members[start:start + page_size],
        total=len(members),
        page=page,
        page_size=page_size,
        has_more=start + page_size < len(members),
        available_batches=available_batches,
    )


@router.get("/admin-directory/export", summary="Export filtered admin member directory as CSV (Admin only)")
def export_admin_directory_csv(
    search: str = Query("", max_length=100),
    is_member: Optional[bool] = Query(None),
    is_admin: Optional[bool] = Query(None),
    tier: Optional[MemberTier] = Query(None),
    is_verified: Optional[bool] = Query(None),
    batch_year: Optional[int] = Query(None, ge=2000, le=2100),
    track: Optional[str] = Query(None),
    min_points: Optional[int] = Query(None, ge=0),
    max_points: Optional[int] = Query(None, ge=0),
    skill: Optional[str] = Query(None, max_length=60),
    has_github: Optional[bool] = Query(None),
    has_linkedin: Optional[bool] = Query(None),
    has_kaggle: Optional[bool] = Query(None),
    sort_by: str = Query("name_asc"),
    admin: dict = Depends(get_admin_user),
):
    members, _ = _query_admin_directory(
        search=search,
        is_member=is_member,
        is_admin=is_admin,
        tier=tier,
        is_verified=is_verified,
        batch_year=batch_year,
        track=track,
        min_points=min_points,
        max_points=max_points,
        skill=skill,
        has_github=has_github,
        has_linkedin=has_linkedin,
        has_kaggle=has_kaggle,
        sort_by=sort_by,
    )

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "UID",
        "Full Name",
        "Email",
        "Batch Year",
        "Club Member",
        "Admin",
        "Tier",
        "Role Label",
        "Discord Verified",
        "Discord Username",
        "Discord ID",
        "Total Points",
        "Research Points",
        "Product Points",
        "Kaggle Points",
        "Misc Points",
        "Skills",
        "GitHub",
        "LinkedIn",
        "Kaggle",
        "Bio",
        "Created At",
        "Last Login",
    ])
    for m in members:
        writer.writerow([
            _sanitize_csv_cell(m.id),
            _sanitize_csv_cell(m.full_name),
            _sanitize_csv_cell(m.email),
            _sanitize_csv_cell(m.batch_year),
            _sanitize_csv_cell("Yes" if m.is_member else "No"),
            _sanitize_csv_cell("Yes" if m.is_admin else "No"),
            _sanitize_csv_cell(m.tier.value if isinstance(m.tier, MemberTier) else m.tier),
            _sanitize_csv_cell(m.role_label),
            _sanitize_csv_cell("Yes" if m.is_verified else "No"),
            _sanitize_csv_cell(m.discord_username),
            _sanitize_csv_cell(m.discord_id),
            _sanitize_csv_cell(m.points.total),
            _sanitize_csv_cell(m.points.research),
            _sanitize_csv_cell(m.points.product),
            _sanitize_csv_cell(m.points.kaggle),
            _sanitize_csv_cell(m.points.misc),
            _sanitize_csv_cell(", ".join(m.skills)),
            _sanitize_csv_cell(m.social_links.github),
            _sanitize_csv_cell(m.social_links.linkedin),
            _sanitize_csv_cell(m.social_links.kaggle),
            _sanitize_csv_cell(m.bio),
            _sanitize_csv_cell(m.created_at),
            _sanitize_csv_cell(m.last_login),
        ])

    return Response(
        content=output.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="reinforce-members-directory.csv"',
            "Cache-Control": "no-cache",
        },
    )


# ---------------------------------------------------------------------------
# Public Member & Leaderboard Endpoints
# ---------------------------------------------------------------------------

@router.get("/leaderboard", response_model=LeaderboardResponse, summary="Get fast cached leaderboard")
def get_leaderboard(
    track: str = Query("total", description="total, kaggle, product, research, misc"),
    is_member: Optional[bool] = Query(None, description="Filter by club member status"),
    limit: int = Query(50, ge=1, le=100, description="Top N members"),
) -> LeaderboardResponse:
    """Fetch leaderboard sorted by cached points for the selected track."""
    track_clean = track.lower().strip()
    if track_clean not in VALID_TRACKS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid track '{track}'. Must be one of: {', '.join(sorted(VALID_TRACKS))}",
        )

    docs = _get_all_users_raw()
    candidates: List[LeaderboardEntry] = []
    live_points_map = _get_live_contributions_points_map()

    for data in docs:
        doc_id = data.get("_id", "")
        if data.get("firebase_uid") and data["firebase_uid"] != doc_id:
            continue
        if doc_id.isdigit() and not data.get("full_name"):
            continue

        doc_is_member = bool(data.get("is_member", False))
        if is_member is not None and doc_is_member != is_member:
            continue

        points_raw = data.get("points") or {}
        points = TrackPoints(
            total=int(points_raw.get("total", 0)),
            kaggle=int(points_raw.get("kaggle", 0)),
            product=int(points_raw.get("product", 0)),
            research=int(points_raw.get("research", 0)),
            misc=int(points_raw.get("misc", 0)),
        )

        live_pts = live_points_map.get(doc_id) or (live_points_map.get(data.get("email")) if data.get("email") else None)
        if live_pts is not None:
            points = TrackPoints(**live_pts)
        elif live_points_map:
            points = TrackPoints(total=0, kaggle=0, product=0, research=0, misc=0)

        track_score = getattr(points, track_clean, 0)
        if track_score > 0 or track_clean == "total":
            candidates.append(
                LeaderboardEntry(
                    id=doc_id,
                    full_name=data.get("full_name") or "Club Member",
                    avatar_url=data.get("avatar_url"),
                    is_member=doc_is_member,
                    tier=data.get("tier") or MemberTier.BEGINNER,
                    points=points,
                    rank=1,
                )
            )

    candidates.sort(key=lambda x: getattr(x.points, track_clean, 0), reverse=True)

    for idx, entry in enumerate(candidates[:limit], start=1):
        entry.rank = idx

    entries = candidates[:limit]
    return LeaderboardResponse(
        track=track_clean,
        total=len(entries),
        entries=entries,
    )


@router.post("/batch", response_model=BatchUserProfilesResponse, summary="Batch-fetch public member profiles by UID")
def batch_get_user_profiles(
    payload: BatchUserProfilesRequest,
    user: dict = Depends(get_current_user),
) -> BatchUserProfilesResponse:
    """Resolve up to 100 public member profiles in a single Firestore batch read."""
    clean_ids = list(dict.fromkeys(uid.strip() for uid in payload.ids if uid and uid.strip()))[:100]
    if not clean_ids:
        return BatchUserProfilesResponse(profiles={})

    refs = [db.collection(USERS_COLLECTION).document(uid) for uid in clean_ids]
    try:
        snaps = list(db.get_all(refs))
    except Exception:
        snaps = [ref.get() for ref in refs]

    profiles: Dict[str, UserPublicResponse] = {}
    for snap in snaps:
        if not getattr(snap, "exists", False):
            continue
        data = snap.to_dict() or {}
        if data.get("firebase_uid") and data["firebase_uid"] != snap.id:
            canonical = db.collection(USERS_COLLECTION).document(data["firebase_uid"]).get()
            if getattr(canonical, "exists", False):
                c_data = canonical.to_dict() or {}
                live_pts = _cached_live_points_for_user(canonical.id, c_data.get("email"))
                profiles[snap.id] = _to_user_public(canonical.id, c_data, live_points=live_pts, allow_fetch=False)
                continue
        live_pts = _cached_live_points_for_user(snap.id, data.get("email"))
        profiles[snap.id] = _to_user_public(snap.id, data, live_points=live_pts, allow_fetch=False)

    return BatchUserProfilesResponse(profiles=profiles)


@router.get("/{id_or_email}", response_model=UserPublicResponse, summary="Get public member profile")
def get_user_profile(
    id_or_email: str,
    user: Optional[dict] = Depends(get_optional_current_user),
) -> UserPublicResponse:
    """Fetch public member profile by UID, or by email/linked Discord ID when signed in.

    Resolving a bare string to "member exists" via a 200/404 split is an email
    enumeration oracle against an anonymous caller, so the email and Discord-ID
    fallbacks only run for an authenticated request.
    """
    clean_target = id_or_email.strip()

    # Discord linking also writes users/{email} and users/{discord_id} alias
    # docs (see AGENTS.md), so an email- or Discord-ID-shaped target can resolve
    # straight through the plain doc lookup below for any already-linked
    # member, bypassing the email/Discord-ID gate further down. A real Firebase
    # UID is never "@"-shaped and never purely numeric, so refuse both shapes
    # up front for an anonymous caller before touching Firestore at all.
    if ("@" in clean_target or clean_target.isdigit()) and user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Member profile not found")

    # 1. Try UID direct lookup or compatibility alias
    doc = db.collection(USERS_COLLECTION).document(clean_target).get()
    if doc.exists:
        data = doc.to_dict() or {}
        # If it's a legacy or alias doc pointing to a canonical UID
        if data.get("firebase_uid"):
            canonical = db.collection(USERS_COLLECTION).document(data["firebase_uid"]).get()
            if canonical.exists:
                c_data = canonical.to_dict() or {}
                live_pts = _cached_live_points_for_user(canonical.id, c_data.get("email"))
                return _to_user_public(canonical.id, c_data, live_points=live_pts, allow_fetch=False)
        live_pts = _cached_live_points_for_user(doc.id, data.get("email"))
        return _to_user_public(doc.id, data, live_points=live_pts, allow_fetch=False)

    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Member profile not found")

    # 2. Try email query
    query_email = (
        db.collection(USERS_COLLECTION)
        .where("email", "==", clean_target.lower())
        .limit(1)
        .stream()
    )
    for match in query_email:
        data = match.to_dict() or {}
        if data.get("firebase_uid"):
            canonical = db.collection(USERS_COLLECTION).document(data["firebase_uid"]).get()
            if canonical.exists:
                return _to_user_public(canonical.id, canonical.to_dict() or {}, allow_fetch=True)
        return _to_user_public(match.id, data, allow_fetch=True)

    # 3. Try discord_id query if numeric
    if clean_target.isdigit():
        query_discord = (
            db.collection(USERS_COLLECTION)
            .where("discord_id", "==", clean_target)
            .limit(1)
            .stream()
        )
        for match in query_discord:
            data = match.to_dict() or {}
            if data.get("firebase_uid"):
                canonical = db.collection(USERS_COLLECTION).document(data["firebase_uid"]).get()
                if canonical.exists:
                    return _to_user_public(canonical.id, canonical.to_dict() or {}, allow_fetch=True)
            return _to_user_public(match.id, data, allow_fetch=True)

    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Member profile not found")


@router.get("", response_model=UserListResponse, summary="Browse member directory")
def list_users(
    discord_id: Optional[str] = Query(None, description="Lookup user by linked Discord ID"),
    search: Optional[str] = Query(None, description="Search by name, email, or skill"),
    track: Optional[str] = Query(None, description="Filter by active track points > 0"),
    tier: Optional[MemberTier] = Query(None, description="Filter by tier"),
    is_member: Optional[bool] = Query(None, description="Filter by club member status"),
    page: int = Query(1, ge=1, description="Page number"),
    page_size: int = Query(20, ge=1, le=100, description="Items per page"),
    user: Optional[dict] = Depends(get_optional_current_user),
) -> UserListResponse:
    """Search and browse member directory with filters."""
    docs = _get_all_users_raw()
    all_users: List[UserPublicResponse] = []
    live_points_map = _get_live_contributions_points_map()

    for data in docs:
        doc_id = data.get("_id", "")
        if data.get("firebase_uid") and data["firebase_uid"] != doc_id:
            continue
        if doc_id.isdigit() and not data.get("full_name"):
            continue

        # Same oracle as the email search below: an anonymous caller could map a
        # Discord ID to a member. Neither the web app nor YUVI sends this filter.
        if discord_id and (user is None or str(data.get("discord_id")) != str(discord_id).strip()):
            continue

        live_pts_dict = live_points_map.get(doc_id) or (live_points_map.get(data.get("email")) if data.get("email") else None)
        live_pts = TrackPoints(**live_pts_dict) if live_pts_dict is not None else (TrackPoints(total=0, kaggle=0, product=0, research=0, misc=0) if live_points_map else None)
        public_user = _to_user_public(doc_id, data, live_points=live_pts, allow_fetch=False)

        if is_member is not None and public_user.is_member != is_member:
            continue

        if tier and public_user.tier != tier:
            continue

        if track and track.lower().strip() in VALID_TRACKS:
            track_val = getattr(public_user.points, track.lower().strip(), 0)
            if track_val <= 0:
                continue

        if search:
            s = search.lower().strip()
            name_match = s in public_user.full_name.lower()
            # Matching the hidden email field for an anonymous caller turns this
            # into an email-enumeration oracle (the response itself omits email,
            # but presence in the result set confirms a guessed address exists).
            email_match = user is not None and s in (data.get("email") or "").lower()
            id_match = s in public_user.id.lower()
            skill_match = any(s in sk.lower() for sk in public_user.skills)
            bio_match = s in (public_user.bio or "").lower()
            if not (name_match or email_match or id_match or skill_match or bio_match):
                continue

        all_users.append(public_user)

    if track and track.lower().strip() in VALID_TRACKS:
        t_key = track.lower().strip()
        all_users.sort(key=lambda u: getattr(u.points, t_key, 0), reverse=True)
    else:
        all_users.sort(key=lambda u: u.points.total, reverse=True)

    total = len(all_users)
    start = (page - 1) * page_size
    end = start + page_size
    items = all_users[start:end]

    return UserListResponse(
        items=items,
        total=total,
        page=page,
        page_size=page_size,
        has_more=end < total,
    )

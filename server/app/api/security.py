import secrets
from typing import Optional
from fastapi import Depends, Header, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from firebase_admin import auth

from app.services.config import get_settings
from app.services.firebase import ensure_app

security = HTTPBearer(auto_error=False)

ALLOWED_DOMAINS = ("@sst.scaler.com", "@scaler.com")


def is_sst_email(email: Optional[str]) -> bool:
    """Return True if the email belongs to an allowed SST / Scaler domain."""
    normalized = (email or "").lower().strip()
    return bool(normalized) and any(normalized.endswith(domain) for domain in ALLOWED_DOMAINS)


def _secret_matches(provided: Optional[str], expected: Optional[str]) -> bool:
    if not provided or not expected:
        return False
    expected_clean = expected.strip()
    if not expected_clean:
        return False
    return secrets.compare_digest(
        provided.encode("utf-8"),
        expected_clean.encode("utf-8"),
    )


def _verify_credential(
    cred: HTTPAuthorizationCredentials,
    *,
    require_sst_domain: bool = True,
) -> dict:
    if not cred:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication credentials",
        )

    ensure_app()
    try:
        # Verifies the token, revocation status, and decodes the user payload (allowing 60s clock skew)
        decoded_token = auth.verify_id_token(
            cred.credentials,
            check_revoked=True,
            clock_skew_seconds=60,
        )

        email = (decoded_token.get("email") or "").lower().strip()
        sst_member = is_sst_email(email)

        if require_sst_domain and not sst_member:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="An SST/Scaler email (@sst.scaler.com or @scaler.com) is required for club access.",
            )
        if decoded_token.get("email_verified") is not True:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Verify your email address before signing in.",
            )

        decoded_token["is_sst_member"] = sst_member
        # Defense in depth: a non-SST reader account can never carry club admin privileges.
        if not sst_member:
            decoded_token["admin"] = False
        return decoded_token

    except auth.UserDisabledError:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account has been disabled.",
        )
    except (auth.RevokedIdTokenError, auth.InvalidIdTokenError, ValueError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired token",
        )
    except auth.CertificateFetchError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication service is temporarily unavailable.",
        )


def get_current_user(
    cred: Optional[HTTPAuthorizationCredentials] = Depends(security),
    x_internal_secret: Optional[str] = Header(None, alias="X-Internal-Secret"),
) -> dict:
    """Authenticate via Firebase ID token or internal bot secret.

    Fails closed: requires either a valid bot secret or verified SST Firebase credential.
    Note: Internal bot identity does NOT grant global human admin privileges.
    """
    settings = get_settings()
    if x_internal_secret and settings.bot_internal_secret:
        if _secret_matches(x_internal_secret, settings.bot_internal_secret):
            return {
                "uid": "yuvi-bot",
                "email": "bot@sst.scaler.com",
                "is_bot": True,
                "is_sst_member": True,
                "admin": False,
            }
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unauthorized internal request",
        )

    if cred:
        user = _verify_credential(cred, require_sst_domain=True)
        user["is_bot"] = False
        return user

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid authentication credentials",
    )


def get_optional_current_user(
    cred: Optional[HTTPAuthorizationCredentials] = Depends(security),
    x_internal_secret: Optional[str] = Header(None, alias="X-Internal-Secret"),
) -> dict | None:
    """Return a verified SST user when supplied, otherwise allow public access."""
    if cred is None and not x_internal_secret:
        return None
    return get_current_user(cred=cred, x_internal_secret=x_internal_secret)


def get_reader_user(
    cred: Optional[HTTPAuthorizationCredentials] = Depends(security),
) -> dict:
    """Authenticate any verified Google/Firebase user for public reader interactions
    (likes and comments on public articles and research papers).

    Never grants club membership or admin access to non-SST accounts.
    """
    if not cred:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sign in with Google to interact with publications.",
        )
    user = _verify_credential(cred, require_sst_domain=False)
    user["is_bot"] = False
    return user


def get_optional_reader_user(
    cred: Optional[HTTPAuthorizationCredentials] = Depends(security),
) -> dict | None:
    """Return any verified Google/Firebase user when supplied, else None."""
    if cred is None:
        return None
    return get_reader_user(cred=cred)


def verify_internal_bot_secret(
    x_internal_secret: Optional[str] = Header(None, alias="X-Internal-Secret"),
) -> bool:
    """Dependency that strictly validates internal service calls from YUVI bot."""
    settings = get_settings()
    if not settings.bot_internal_secret or not x_internal_secret:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid bot secret",
        )
    if not _secret_matches(x_internal_secret, settings.bot_internal_secret):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unauthorized internal request",
        )
    return True


def require_admin(user: dict = Depends(get_current_user)) -> dict:
    """Admin access, from the Firebase custom claim `admin`.

    The one authorization rule in the API. It fails closed: only the exact
    boolean True passes, so a missing claim, a false one or a truthy string is
    rejected. Nothing is read from Firestore, so `UserDocument.is_admin` can
    exist for display without ever granting API privileges. Provisioning the
    claim on an account is an environment setup step.
    """
    if user.get("admin") is not True:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator privileges are required.",
        )
    return user


def get_admin_user(user: dict = Depends(require_admin)) -> dict:
    """Compatibility wrapper for modules that already import this name.

    Delegates to `require_admin`, so there is only one authorization rule.
    """
    return user


def get_user_or_bot(user: dict = Depends(get_current_user)) -> dict:
    """Compatibility wrapper that resolves to get_current_user."""
    return user


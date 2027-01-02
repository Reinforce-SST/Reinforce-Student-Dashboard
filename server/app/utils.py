"""Common utility functions for time formatting, string manipulation, and helpers."""

from datetime import datetime, timezone
import json
import re
from typing import Any, Optional


def utcnow() -> datetime:
    """Return current UTC datetime."""
    return datetime.now(timezone.utc)


def now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 string format."""
    return utcnow().isoformat()


def parse_utc(value: Any) -> Optional[datetime]:
    """Parse an ISO-8601 string or datetime into a timezone-aware UTC datetime."""
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.astimezone(timezone.utc) if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, str):
        cleaned = value.strip()
        if not cleaned:
            return None
        parsed = datetime.fromisoformat(cleaned.replace("Z", "+00:00"))
        return parsed.astimezone(timezone.utc) if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    return None


def sanitize_csv_cell(value: Any) -> str:
    """Neutralize spreadsheet formula-injection prefixes in CSV cells."""
    if value is None:
        return ""
    s = json.dumps(value) if isinstance(value, (dict, list)) else str(value)
    if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + s
    return s


def apply_field_filter(query: Any, field: str, op: str, value: Any) -> Any:
    """Apply a Firestore FieldFilter with fallback to positional .where() for test doubles."""
    try:
        from google.cloud.firestore_v1.base_query import FieldFilter

        return query.where(filter=FieldFilter(field, op, value))
    except (ImportError, TypeError):
        return query.where(field, op, value)


def iso_str(value: Any) -> Optional[str]:
    """Normalise Firestore timestamp, datetime, or string to an ISO-8601 string."""
    if value is None:
        return None
    if isinstance(value, str):
        return value
    isoformat = getattr(value, "isoformat", None)
    return isoformat() if callable(isoformat) else str(value)


def batch_year_from_email(email: str) -> Optional[int]:
    """Derive a graduation batch from an SST enrollment-year email prefix."""
    match = re.search(r"(?:^|\.)(\d{2})[a-zA-Z]", (email or "").lower())
    if match:
        start_year = int(match.group(1))
        if 20 <= start_year <= 40:
            return 2000 + start_year + 4
    return None


def resolve_batch_year(stored: Any, email: str) -> Optional[int]:
    """Prefer a stored graduation year; repair old study-year values when possible."""
    if type(stored) is int and 2000 <= stored <= 2100:
        return stored
    derived = batch_year_from_email(email)
    if derived is not None:
        return derived
    # Preserve an unresolvable legacy value; never guess its graduation year.
    return stored if type(stored) is int and 1 <= stored <= 5 else None


def slugify(text: str) -> str:
    """Generate a clean URL-friendly slug from text."""
    s = text.lower().strip()
    s = re.sub(r"[^\w\s-]", "", s)
    s = re.sub(r"[\s_-]+", "-", s).strip("-")
    return s or "untitled"


def is_admin_user(user: dict) -> bool:
    """Use the verified Firebase custom claim as the sole admin authority."""
    return bool(user and user.get("admin") is True)


def get_user_uid(user: dict) -> str:
    """Safely extract the user UID from token payload."""
    return user.get("uid") or ""

"""Constrained string types shared by the API schemas.

Primitives only. Domain models, enums and validators live in their own modules.
"""

from datetime import timezone
from typing import Annotated, Optional
from urllib.parse import urlparse

from pydantic import AfterValidator, AwareDatetime, PlainSerializer, StringConstraints

# Trimmed and never blank. Identifiers typed this way are opaque: nothing
# assumes an email, Firebase UID or Discord snowflake.
NonBlankStr = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
TitleStr = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
DescriptionStr = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)
]
UtcDatetime = Annotated[
    AwareDatetime,
    AfterValidator(lambda value: value.astimezone(timezone.utc)),
    PlainSerializer(lambda value: value.isoformat(), return_type=str, when_used="json"),
]

_DANGEROUS_SCHEMES = ("javascript:", "data:", "vbscript:", "file:", "blob:")


def validate_http_url(value: Optional[str], *, allow_relative: bool = False) -> Optional[str]:
    """Ensure a URL uses http(s):// (or safe single-slash relative path if allowed)."""
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if len(cleaned) > 2048:
        raise ValueError("URL exceeds maximum length of 2048 characters")
    if allow_relative and cleaned.startswith("/") and not cleaned.startswith("//"):
        return cleaned
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
        raise ValueError("URL must start with http:// or https://")
    return cleaned


def reject_dangerous_scheme(value: Optional[str]) -> Optional[str]:
    """Reject dangerous URI schemes while allowing plain handles or http(s) URLs."""
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if len(cleaned) > 300:
        raise ValueError("Value exceeds maximum length of 300 characters")
    lowered = cleaned.lower()
    if any(lowered.startswith(scheme) for scheme in _DANGEROUS_SCHEMES):
        raise ValueError("Unsupported or unsafe URL scheme")
    return cleaned


SafeHttpUrl = Annotated[str, AfterValidator(lambda v: validate_http_url(v, allow_relative=False))]
SafeHrefUrl = Annotated[str, AfterValidator(lambda v: validate_http_url(v, allow_relative=True))]

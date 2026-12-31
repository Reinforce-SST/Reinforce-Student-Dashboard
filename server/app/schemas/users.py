"""Pydantic schemas for unified Users & Students in Firestore."""

from enum import Enum
from typing import List, Optional
from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    field_validator,
    model_validator,
)


ALLOWED_EMAIL_DOMAINS = ("@sst.scaler.com", "@scaler.com")


class MemberTier(str, Enum):
    BEGINNER = "beginner"
    ADVANCED = "advanced"


from app.schemas.common import reject_dangerous_scheme, validate_http_url


class SocialLinks(BaseModel):
    github: Optional[str] = Field(default=None, max_length=300)
    kaggle: Optional[str] = Field(default=None, max_length=300)
    linkedin: Optional[str] = Field(default=None, max_length=300)
    discord: Optional[str] = Field(default=None, max_length=300)

    @field_validator("github", "kaggle", "linkedin", "discord")
    @classmethod
    def validate_social_link(cls, value: Optional[str]) -> Optional[str]:
        return reject_dangerous_scheme(value)


class TrackPoints(BaseModel):
    total: int = Field(default=0, ge=0)
    kaggle: int = Field(default=0, ge=0)
    product: int = Field(default=0, ge=0)
    research: int = Field(default=0, ge=0)
    misc: int = Field(default=0, ge=0)


class UserBase(BaseModel):
    full_name: str = Field(..., min_length=1, max_length=100)
    email: EmailStr
    avatar_url: Optional[str] = None
    bio: Optional[str] = Field(default=None, max_length=1000)
    batch_year: Optional[int] = Field(default=None, ge=2000, le=2100)
    skills: List[str] = Field(default_factory=list, max_length=30)
    social_links: SocialLinks = Field(default_factory=SocialLinks)

    @field_validator("email")
    @classmethod
    def validate_scaler_domain(cls, v: str) -> str:
        lowered = v.lower().strip()
        if not any(lowered.endswith(domain) for domain in ALLOWED_EMAIL_DOMAINS):
            raise ValueError("Email must end with @sst.scaler.com or @scaler.com")
        return lowered


class UserUpdateRequest(BaseModel):
    """Payload when a user updates their own profile."""
    model_config = ConfigDict(extra="forbid")

    full_name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    avatar_url: Optional[str] = Field(default=None, max_length=2048)
    bio: Optional[str] = Field(default=None, max_length=1000)
    skills: Optional[List[str]] = Field(default=None, max_length=30)
    social_links: Optional[SocialLinks] = None

    @field_validator("full_name")
    @classmethod
    def reject_blank_name(cls, value: Optional[str]) -> Optional[str]:
        if value is not None and not value.strip():
            raise ValueError("Full name cannot be blank")
        return value

    @field_validator("avatar_url")
    @classmethod
    def reject_inline_avatar(cls, value: Optional[str]) -> Optional[str]:
        if value is not None and value.strip().lower().startswith("data:"):
            raise ValueError("Upload the image instead of saving a data URL")
        return validate_http_url(value, allow_relative=True)


class AdminUserUpdateRequest(BaseModel):
    """Payload for admins to update membership status, admin role, or club tier."""
    model_config = ConfigDict(extra="forbid")

    is_member: Optional[bool] = None
    is_admin: Optional[bool] = None
    tier: Optional[MemberTier] = None
    role_label: Optional[str] = Field(default=None, max_length=50)

    @field_validator("role_label")
    @classmethod
    def validate_role_label(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        clean = value.strip()
        if not clean:
            raise ValueError("Custom role cannot be blank")
        if not clean.isprintable():
            raise ValueError("Custom role must contain printable text")
        if clean.lower() in {"admin", "beginner", "advanced"}:
            raise ValueError("Use the dedicated Admin or tier control for this role")
        return clean


def _normalize_email_list(values: List[str]) -> List[str]:
    seen: set[str] = set()
    cleaned: List[str] = []
    for raw in values:
        email = str(raw or "").strip().lower()
        if not email or email in seen:
            continue
        seen.add(email)
        cleaned.append(email)
    if not cleaned:
        raise ValueError("Provide at least one email address")
    return cleaned


class AdminBulkUserUpdateRequest(BaseModel):
    """Payload for admins to bulk-update tier, membership, or admin status by email."""
    model_config = ConfigDict(extra="forbid")

    emails: List[str] = Field(..., min_length=1, max_length=500)
    is_member: Optional[bool] = None
    is_admin: Optional[bool] = None
    tier: Optional[MemberTier] = None

    @field_validator("emails")
    @classmethod
    def normalize_emails(cls, values: List[str]) -> List[str]:
        return _normalize_email_list(values)

    @model_validator(mode="after")
    def require_at_least_one_change(self) -> "AdminBulkUserUpdateRequest":
        if self.is_member is None and self.is_admin is None and self.tier is None:
            raise ValueError("Specify at least one field to update (tier, is_member, or is_admin)")
        return self


class AdminBulkSkippedItem(BaseModel):
    email: str
    reason: str


class AdminBulkUserUpdateResponse(BaseModel):
    updated_count: int
    updated_emails: List[str]
    not_found_emails: List[str]
    skipped: List[AdminBulkSkippedItem]


class AdminBulkResolveEmailsRequest(BaseModel):
    """Payload for admins to bulk-resolve canonical user profiles by email."""
    model_config = ConfigDict(extra="forbid")

    emails: List[str] = Field(..., min_length=1, max_length=500)

    @field_validator("emails")
    @classmethod
    def normalize_emails(cls, values: List[str]) -> List[str]:
        return _normalize_email_list(values)


class AdminBulkResolveEmailsResponse(BaseModel):
    users: List["UserPublicResponse"]
    not_found_emails: List[str]


class DiscordVerifyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    link_token: str = Field(
        ...,
        description="Private one-time proof issued by YUVI's /auth command",
        pattern=r"^[A-Za-z0-9_-]{43}$",
    )


class UserDocument(BaseModel):
    """The raw document shape stored in Firestore at `users/{uid}`."""
    model_config = ConfigDict(extra="ignore")

    id: str
    email: str
    full_name: str
    avatar_url: Optional[str] = None
    discord_id: Optional[str] = None
    is_admin: bool = False
    is_member: bool = False
    tier: MemberTier = MemberTier.BEGINNER
    role_label: Optional[str] = None
    batch_year: Optional[int] = None
    is_verified: bool = False
    verified_at: Optional[str] = None
    points: TrackPoints = Field(default_factory=TrackPoints)
    bio: Optional[str] = None
    skills: List[str] = Field(default_factory=list)
    social_links: SocialLinks = Field(default_factory=SocialLinks)
    created_at: Optional[str] = None
    updated_at: Optional[str] = None
    last_login: Optional[str] = None


class UserPublicResponse(BaseModel):
    """Publicly viewable member profile card / directory listing."""
    id: str
    full_name: str
    avatar_url: Optional[str] = None
    bio: Optional[str] = None
    is_member: bool = False
    tier: MemberTier = MemberTier.BEGINNER
    role_label: Optional[str] = None
    batch_year: Optional[int] = None
    is_verified: bool = False
    skills: List[str] = Field(default_factory=list)
    social_links: SocialLinks = Field(default_factory=SocialLinks)
    points: TrackPoints = Field(default_factory=TrackPoints)


class UserMeResponse(BaseModel):
    """Full authenticated profile returned to the owner."""
    id: str
    email: str
    full_name: str
    avatar_url: Optional[str] = None
    discord_id: Optional[str] = None
    discord_username: Optional[str] = None
    discord_link_version: Optional[int] = None
    is_admin: bool = False
    is_member: bool = False
    tier: MemberTier = MemberTier.BEGINNER
    role_label: Optional[str] = None
    batch_year: Optional[int] = None
    is_verified: bool = False
    verified_at: Optional[str] = None
    points: TrackPoints = Field(default_factory=TrackPoints)
    bio: Optional[str] = None
    skills: List[str] = Field(default_factory=list)
    social_links: SocialLinks = Field(default_factory=SocialLinks)
    created_at: Optional[str] = None
    updated_at: Optional[str] = None
    last_login: Optional[str] = None


class LeaderboardEntry(BaseModel):
    id: str
    full_name: str
    avatar_url: Optional[str] = None
    is_member: bool = False
    tier: MemberTier = MemberTier.BEGINNER
    points: TrackPoints
    rank: int = 1


class LeaderboardResponse(BaseModel):
    track: str
    total: int
    entries: List[LeaderboardEntry]


class UserListResponse(BaseModel):
    items: List[UserPublicResponse]
    total: int
    page: int = 1
    page_size: int = 20
    has_more: bool = False


class AdminMemberListResponse(BaseModel):
    items: List[UserMeResponse]
    total: int
    page: int
    page_size: int
    has_more: bool
    available_batches: List[int] = Field(default_factory=list)


class BatchUserProfilesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ids: List[str] = Field(..., min_length=1, max_length=100)


class BatchUserProfilesResponse(BaseModel):
    profiles: dict[str, UserPublicResponse] = Field(default_factory=dict)

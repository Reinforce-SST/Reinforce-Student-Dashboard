"""Pydantic schemas for Weekly Quizzes."""

from datetime import timezone
from enum import Enum
from typing import Annotated, Dict, List, Literal, Optional
from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    PlainSerializer,
    field_validator,
    model_validator,
)

from app.schemas.common import DescriptionStr, NonBlankStr, TitleStr

UtcDatetime = Annotated[
    AwareDatetime,
    AfterValidator(lambda value: value.astimezone(timezone.utc)),
    PlainSerializer(lambda value: value.isoformat(), return_type=str, when_used="json"),
]


class QuizStatus(str, Enum):
    DRAFT = "draft"
    SCHEDULED = "scheduled"
    ARCHIVED = "archived"


class QuizRevealPolicy(str, Enum):
    ON_SUBMIT = "on_submit"
    AFTER_CLOSE = "after_close"


class QuizAttemptStatus(str, Enum):
    IN_PROGRESS = "in_progress"
    SUBMITTED = "submitted"


class QuizQuestionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: Optional[NonBlankStr] = None
    prompt: Annotated[str, Field(min_length=1, max_length=2000)]
    options: List[Annotated[str, Field(min_length=1, max_length=500)]] = Field(
        min_length=2, max_length=6
    )
    correct_option_index: int = Field(ge=0)
    explanation: Optional[Annotated[str, Field(max_length=2000)]] = None

    @field_validator("prompt", mode="before")
    @classmethod
    def _strip_prompt(cls, value: str) -> str:
        if isinstance(value, str):
            value = value.strip()
        if not value:
            raise ValueError("Question prompt cannot be blank")
        return value

    @field_validator("options", mode="before")
    @classmethod
    def _strip_options(cls, value: list) -> list:
        if not isinstance(value, list):
            return value
        cleaned = [opt.strip() if isinstance(opt, str) else opt for opt in value]
        if any(not isinstance(opt, str) or not opt for opt in cleaned):
            raise ValueError("All options must be non-empty strings")
        return cleaned

    @field_validator("explanation", mode="before")
    @classmethod
    def _strip_explanation(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        if isinstance(value, str):
            cleaned = value.strip()
            return cleaned or None
        return value

    @model_validator(mode="after")
    def _validate_correct_index(self) -> "QuizQuestionInput":
        if self.correct_option_index >= len(self.options):
            raise ValueError("correct_option_index must reference a valid option")
        return self


class QuizQuestionPublic(BaseModel):
    """Sanitized question returned to students while taking the quiz."""

    model_config = ConfigDict(extra="ignore")

    id: str
    prompt: str
    options: List[str]


class QuizQuestionReview(QuizQuestionPublic):
    """Question with answer key and explanation returned after reveal."""

    correct_option_index: int
    explanation: Optional[str] = None
    selected_option_index: Optional[int] = None
    is_correct: Optional[bool] = None


class QuizQuestionAdmin(QuizQuestionPublic):
    """Full question shape returned to admins."""

    correct_option_index: int
    explanation: Optional[str] = None


class QuizCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    week_number: Optional[int] = Field(default=None, ge=1, le=500)
    title: Optional[TitleStr] = None
    topic: TitleStr
    description: Optional[DescriptionStr] = None
    starts_at: UtcDatetime
    ends_at: UtcDatetime
    status: QuizStatus = QuizStatus.DRAFT
    points_per_question: int = Field(default=1, ge=1, le=10)
    time_limit_minutes: Optional[int] = Field(default=None, ge=1, le=240)
    reveal_answers: QuizRevealPolicy = QuizRevealPolicy.ON_SUBMIT
    shuffle_questions: bool = True
    admin_only: bool = False
    questions: List[QuizQuestionInput] = Field(default_factory=list, max_length=50)

    @model_validator(mode="after")
    def _validate_window_and_publish(self) -> "QuizCreate":
        if self.ends_at <= self.starts_at:
            raise ValueError("ends_at must be after starts_at")
        if self.status == QuizStatus.SCHEDULED and len(self.questions) == 0:
            raise ValueError("A scheduled quiz must contain at least one question")
        return self


class QuizUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    week_number: Optional[int] = Field(default=None, ge=1, le=500)
    title: Optional[TitleStr] = None
    topic: Optional[TitleStr] = None
    description: Optional[DescriptionStr] = None
    starts_at: Optional[UtcDatetime] = None
    ends_at: Optional[UtcDatetime] = None
    status: Optional[QuizStatus] = None
    points_per_question: Optional[int] = Field(default=None, ge=1, le=10)
    time_limit_minutes: Optional[int] = Field(default=None, ge=1, le=240)
    clear_time_limit: bool = False
    reveal_answers: Optional[QuizRevealPolicy] = None
    shuffle_questions: Optional[bool] = None
    admin_only: Optional[bool] = None
    questions: Optional[List[QuizQuestionInput]] = Field(default=None, max_length=50)


class QuizBulkImportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    format: Literal["json", "csv"]
    content: Annotated[str, Field(min_length=1, max_length=200000)]


class QuizBulkImportPreview(BaseModel):
    questions: List[QuizQuestionInput]
    count: int


class QuizAttemptSummary(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str
    quiz_id: str
    user_id: str
    status: QuizAttemptStatus
    score: Optional[int] = None
    max_score: int
    points_awarded: int = 0
    contribution_id: Optional[str] = None
    started_at: str
    expires_at: Optional[str] = None
    submitted_at: Optional[str] = None


class QuizSummary(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str
    week_number: int
    title: str
    topic: str
    description: Optional[str] = None
    event_id: Optional[str] = None
    starts_at: str
    ends_at: str
    status: QuizStatus
    phase: Literal["draft", "upcoming", "live", "ended", "archived"]
    points_per_question: int
    question_count: int
    max_points: int
    time_limit_minutes: Optional[int] = None
    reveal_answers: QuizRevealPolicy
    shuffle_questions: bool
    admin_only: bool = False
    announced_at: Optional[str] = None
    my_attempt: Optional[QuizAttemptSummary] = None


class QuizDetailResponse(QuizSummary):
    answers_revealed: bool = False
    questions: List[QuizQuestionPublic] = Field(default_factory=list)
    review: Optional[List[QuizQuestionReview]] = None
    saved_answers: Dict[str, int] = Field(default_factory=dict)


class QuizStartResponse(BaseModel):
    attempt: QuizAttemptSummary
    questions: List[QuizQuestionPublic]
    saved_answers: Dict[str, int] = Field(default_factory=dict)


class QuizSubmitRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    answers: Dict[str, int] = Field(default_factory=dict)


class QuizProgressRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    answers: Dict[str, int] = Field(default_factory=dict)


class QuizProgressResponse(BaseModel):
    saved_answers: Dict[str, int] = Field(default_factory=dict)
    updated_at: str


class QuizSubmitResponse(BaseModel):
    attempt: QuizAttemptSummary
    answers_revealed: bool
    review: Optional[List[QuizQuestionReview]] = None


class AdminQuizSummary(QuizSummary):
    attempt_count: int = 0
    submitted_count: int = 0
    average_score: Optional[float] = None
    created_by: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None


class AdminQuizDetail(AdminQuizSummary):
    questions: List[QuizQuestionAdmin] = Field(default_factory=list)


class QuizQuestionStat(BaseModel):
    question_id: str
    prompt: str
    correct_count: int
    total_answered: int
    accuracy_pct: float


class QuizParticipantResult(BaseModel):
    user_id: str
    full_name: str
    email: Optional[str] = None
    avatar_url: Optional[str] = None
    status: QuizAttemptStatus
    score: Optional[int] = None
    max_score: int
    points_awarded: int
    started_at: str
    submitted_at: Optional[str] = None


class QuizAnalyticsResponse(BaseModel):
    quiz_id: str
    week_number: int
    title: str
    topic: str
    total_attempts: int
    submitted_attempts: int
    average_score: Optional[float] = None
    max_score: int
    question_stats: List[QuizQuestionStat] = Field(default_factory=list)
    participants: List[QuizParticipantResult] = Field(default_factory=list)


class QuizAnnounceResponse(BaseModel):
    success: bool
    announced: bool
    skipped: bool = False
    detail: Optional[str] = None
    announced_at: Optional[str] = None

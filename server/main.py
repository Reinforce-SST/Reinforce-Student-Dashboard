import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from starlette.responses import JSONResponse
import logging
import re
from app.services.config import get_settings

from app.api.v1.endpoints import (
    tickets,
    blogs,
    users,
    contributions,
    spg,
    ideas,
    events,
    banners,
    learning_resources,
    invitations,
    quizzes,
)
from app.services.firebase import get_db
from app.services.quizzes import (
    check_and_announce_live_quizzes,
    finalize_expired_quiz_attempts,
)

settings = get_settings()
logger = logging.getLogger(__name__)


async def _quiz_background_loop() -> None:
    """Periodically announce live weekly quizzes and finalize expired attempts."""
    while True:
        try:
            db = get_db()
            await asyncio.to_thread(check_and_announce_live_quizzes, db)
        except Exception as exc:
            logger.debug("Quiz announcement poll skipped: %s", exc)
        try:
            db = get_db()
            await asyncio.to_thread(finalize_expired_quiz_attempts, db)
        except Exception as exc:
            logger.debug("Quiz expiry finalization sweep skipped: %s", exc)
        await asyncio.sleep(60)


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    task = asyncio.create_task(_quiz_background_loop())
    try:
        yield
    finally:
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass


app = FastAPI(
    docs_url="/docs" if settings.docs_enabled else None,
    redoc_url="/redoc" if settings.docs_enabled else None,
    openapi_url="/openapi.json" if settings.docs_enabled else None,
    lifespan=_lifespan,
)


class InternalErrorResponse:
    """Return an opaque 500 inside CORS so browsers can read the error status."""

    def __init__(self, inner):
        self.inner = inner

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.inner(scope, receive, send)
            return

        response_started = False

        async def tracked_send(message):
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.inner(scope, receive, tracked_send)
        except Exception:
            logger.exception("Unhandled API error")
            if response_started:
                raise
            await JSONResponse(
                {"detail": "Internal server error"}, status_code=500
            )(scope, receive, send)

# A browser Origin header is scheme://host[:port] with no path and no trailing
# slash, and Starlette matches these by exact string. An entry written with a
# trailing slash silently never matches, so CORS fails for that site.
origins = [
    "http://localhost:3000",
    "http://localhost:5173",
    "https://reinforce-sst.com",
    "https://www.reinforce-sst.com",
    settings.frontend_url.rstrip("/"),
]

# Vercel gives every preview deployment its own hostname, so reviewers cannot be
# served by adding URLs to the list above one at a time. All of them are the
# project name, an optional per-deployment or per-branch segment, then the team
# slug:
#
#     reinforce-student-dashboard-reinforce3.vercel.app
#     reinforce-student-dashboard-<hash>-reinforce3.vercel.app
#     reinforce-student-dashboard-git-<branch>-reinforce3.vercel.app
#
# Starlette matches this with re.fullmatch, so the pattern is anchored at both
# ends and a hostname cannot be extended past it — ...vercel.app.attacker.com
# does not match. Both the project name and the team slug are required, so this
# widens access to our own previews and nothing else. If the project moves to a
# club-owned Vercel team the slug changes and this stops matching, which fails
# closed rather than open.
team_slugs = [
    re.escape(slug.strip())
    for slug in settings.vercel_team_slugs.split(",")
    if slug.strip()
]
preview_origin_regex = (
    rf"https://reinforce-student-dashboard(-[a-z0-9-]+)?-({'|'.join(team_slugs)})\.vercel\.app"
    if team_slugs
    else r"(?!)"
)

# Middleware is built in reverse registration order. Catch unhandled errors
# inside CORS so even a 500 has the configured origin header.
app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_middleware(InternalErrorResponse)
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_origin_regex=preview_origin_regex,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    max_age=3600,
)

API_PREFIX = "/api/v1"

app.include_router(users.router, prefix=API_PREFIX)
app.include_router(contributions.router, prefix=API_PREFIX)
app.include_router(spg.router, prefix=API_PREFIX)
app.include_router(tickets.router, prefix=API_PREFIX)
app.include_router(blogs.router, prefix=API_PREFIX)
app.include_router(ideas.router, prefix=API_PREFIX)
app.include_router(events.router, prefix=API_PREFIX)
app.include_router(banners.router, prefix=API_PREFIX)
app.include_router(learning_resources.router, prefix=API_PREFIX)
app.include_router(invitations.router, prefix=API_PREFIX)
app.include_router(quizzes.router, prefix=API_PREFIX)


@app.get("/")
@app.head("/")
async def root():
    return {"status": "ok", "service": "Reinforce Student Dashboard API"}


@app.get("/health")
@app.head("/health")
async def health():
    return {"status": "healthy"}

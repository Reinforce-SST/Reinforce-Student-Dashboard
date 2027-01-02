"""Background task scheduler for Reinforce API periodic jobs."""

import asyncio
from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI

from app.services.firebase import get_db
from app.services.quizzes import (
    check_and_announce_live_quizzes,
    finalize_expired_quiz_attempts,
)

logger = logging.getLogger(__name__)

QUIZ_POLL_INTERVAL_SECONDS = 60


async def _quiz_background_loop() -> None:
    """Periodically announce live weekly quizzes and finalize expired attempts."""
    while True:
        try:
            db = get_db()
            await asyncio.to_thread(check_and_announce_live_quizzes, db)
        except Exception as exc:
            logger.warning("Quiz announcement poll failed: %s", exc)
        try:
            db = get_db()
            await asyncio.to_thread(finalize_expired_quiz_attempts, db)
        except Exception as exc:
            logger.warning("Quiz expiry finalization sweep failed: %s", exc)
        await asyncio.sleep(QUIZ_POLL_INTERVAL_SECONDS)


@asynccontextmanager
async def app_lifespan(_app: FastAPI):
    """FastAPI lifespan context managing background maintenance loops."""
    task = asyncio.create_task(_quiz_background_loop())
    try:
        yield
    finally:
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass

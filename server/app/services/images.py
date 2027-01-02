"""Shared validation for public profile and event images."""

import io
import uuid
from typing import Any, Callable, Optional

from fastapi import HTTPException

MAX_IMAGE_BYTES = 5 * 1024 * 1024
IMAGE_EXTENSIONS = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
}


class ImageRejected(ValueError):
    pass


def read_image(file_obj: Any, content_type: str | None) -> tuple[bytes, str]:
    media_type = (content_type or "").split(";", 1)[0].strip().lower()
    extension = IMAGE_EXTENSIONS.get(media_type)
    if extension is None:
        raise ImageRejected("Use a PNG, JPG, or WebP image.")

    payload = file_obj.read(MAX_IMAGE_BYTES + 1)
    if not payload:
        raise ImageRejected("The image is empty.")
    if len(payload) > MAX_IMAGE_BYTES:
        raise ImageRejected("The image must be 5MB or smaller.")

    valid = (
        media_type == "image/png" and payload.startswith(b"\x89PNG\r\n\x1a\n")
        or media_type == "image/jpeg" and payload.startswith(b"\xff\xd8\xff")
        or media_type == "image/webp" and payload[:4] == b"RIFF" and payload[8:12] == b"WEBP"
    )
    if not valid:
        raise ImageRejected("The file contents do not match its image type.")
    return payload, extension


def upload_validated_image(
    file_obj: Any,
    content_type: Optional[str],
    destination_prefix: str,
    *,
    uploader: Callable[..., str],
    unavailable_detail: str = "Image storage is unavailable. Try again later.",
) -> str:
    """Validate an uploaded image and persist it to Firebase Storage as a shareable asset."""
    try:
        payload, extension = read_image(file_obj, content_type)
    except ImageRejected as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    destination_path = f"{destination_prefix.rstrip('/')}/{uuid.uuid4().hex}.{extension}"
    normalized_type = f"image/{'jpeg' if extension == 'jpg' else extension}"
    try:
        return uploader(
            io.BytesIO(payload),
            destination_path,
            normalized_type,
            shareable=True,
        )
    except Exception as exc:
        raise HTTPException(status_code=503, detail=unavailable_detail) from exc

"""Shared internal HTTP client for calling the YUVI Discord bot bridge."""

import json
import urllib.request
from typing import Any, Dict, Optional, Tuple

from app.services.config import get_settings


def is_bot_configured(settings_obj: Any = None) -> bool:
    """Return True when both YUVI base URL and internal secret are configured."""
    cfg = settings_obj or get_settings()
    return bool((cfg.yuvi_bot_url or "").strip() and (cfg.bot_internal_secret or "").strip())


def bot_headers(settings_obj: Any = None) -> Dict[str, str]:
    """Standard headers for authenticated internal requests to YUVI."""
    cfg = settings_obj or get_settings()
    return {
        "Content-Type": "application/json",
        "X-Internal-Secret": (cfg.bot_internal_secret or "").strip(),
        "User-Agent": "Reinforce-API/1.0",
    }


def post_bot_json(
    path: str,
    payload: Dict[str, Any],
    *,
    timeout: float = 5.0,
    settings_obj: Any = None,
) -> Tuple[int, Dict[str, Any]]:
    """POST a JSON payload to a YUVI internal bridge path and return (status, parsed_json)."""
    cfg = settings_obj or get_settings()
    url = cfg.bot_endpoint(path)
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers=bot_headers(cfg),
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        status_code = getattr(resp, "status", 200)
        raw = resp.read()
        if not raw:
            return status_code, {}
        text = raw.decode("utf-8") if isinstance(raw, (bytes, bytearray)) else str(raw)
        if not text.strip():
            return status_code, {}
        try:
            parsed = json.loads(text)
            return status_code, parsed if isinstance(parsed, dict) else {}
        except ValueError:
            return status_code, {}

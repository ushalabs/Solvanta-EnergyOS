"""Roof detection in a photo with Gemini: the roof type and the surfaces where panels could go.

The app places and draws the panels itself. This only finds the roof, so the answer is small and
the app keeps working (with the user marking the roof) when this service is unreachable.
"""
from __future__ import annotations

import base64
import json
import time
from collections import defaultdict, deque
from typing import Any

import httpx

from ..core.config import settings

GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
MAX_IMAGE_BYTES = 6 * 1024 * 1024
ALLOWED_MIME = {"image/jpeg", "image/png", "image/webp"}
MAX_SURFACES = 4

PROMPT = """You are looking at a photo of a building, to plan where rooftop solar panels could go.
Find the roof surfaces that could hold solar panels.

- roof_type: "pitched" if the roof is made of sloped planes (gable, hip, shed, the tilted left/right faces of
  modern houses), "flat" if it is a flat or nearly flat concrete or membrane roof.
- view: "top_down" for an aerial or satellite view, "angled" for a photo taken from the ground or at an angle.
- surfaces: up to 4 quadrilaterals, largest and most usable first. For a pitched roof each sloped face is its own
  surface. For a flat roof, mark the open usable area inside parapets, leaving out water tanks, stair rooms and
  other obstructions. Give exactly 4 corners per surface as points on the image, x and y from 0 to 1000 (0,0 is the
  top-left of the image), in the order: top-left, top-right, bottom-right, bottom-left as seen in the photo.
  Follow the visible edges of that roof face closely.
- width_m and height_m: your best estimate of the real size of each surface in metres. width_m along its top edge,
  height_m from its top edge to its bottom edge measured along the roof (the true slope length, not foreshortened).
- best_surface: index of the surface where panels make the most sense: large, unshaded, unobstructed.
- is_roof: false if the photo does not show a roof at all; then return no surfaces.
- note: one short sentence for the user about what you found.
"""

RESPONSE_SCHEMA: dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        "is_roof": {"type": "BOOLEAN"},
        "roof_type": {"type": "STRING", "enum": ["flat", "pitched"]},
        "view": {"type": "STRING", "enum": ["top_down", "angled"]},
        "surfaces": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "corners": {
                        "type": "ARRAY",
                        "items": {"type": "OBJECT", "properties": {"x": {"type": "NUMBER"}, "y": {"type": "NUMBER"}}, "required": ["x", "y"]},
                    },
                    "width_m": {"type": "NUMBER"},
                    "height_m": {"type": "NUMBER"},
                },
                "required": ["corners", "width_m", "height_m"],
            },
        },
        "best_surface": {"type": "INTEGER"},
        "note": {"type": "STRING"},
    },
    "required": ["is_roof", "roof_type", "view", "surfaces", "best_surface", "note"],
}


class RoofVisionError(Exception):
    """A failure the client can show. status is the HTTP status to answer with."""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


class SlidingWindowLimiter:
    """Per-client request cap, kept in memory: each Gemini call costs money, and the endpoint needs no sign-in."""

    def __init__(self, limit: int, window_seconds: int):
        self.limit = limit
        self.window = window_seconds
        self.hits: dict[str, deque[float]] = defaultdict(deque)

    def allow(self, key: str, now: float | None = None) -> bool:
        now = time.monotonic() if now is None else now
        q = self.hits[key]
        while q and now - q[0] > self.window:
            q.popleft()
        if len(q) >= self.limit:
            return False
        q.append(now)
        return True


limiter = SlidingWindowLimiter(limit=30, window_seconds=3600)


def decode_image(image_base64: str, mime_type: str) -> bytes:
    if mime_type not in ALLOWED_MIME:
        raise RoofVisionError(415, "Use a JPEG, PNG or WebP photo.")
    data = image_base64.split(",", 1)[1] if image_base64.startswith("data:") else image_base64
    try:
        raw = base64.b64decode(data, validate=True)
    except (ValueError, TypeError):
        raise RoofVisionError(422, "The photo could not be read.") from None
    if not raw:
        raise RoofVisionError(422, "The photo is empty.")
    if len(raw) > MAX_IMAGE_BYTES:
        raise RoofVisionError(413, "The photo is too large. Use one under 6 MB.")
    return raw


def _clamp01(v: Any) -> float:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return 0.0
    return min(1.0, max(0.0, f / 1000.0))


def _area(points: list[tuple[float, float]]) -> float:
    s = 0.0
    for i, (x1, y1) in enumerate(points):
        x2, y2 = points[(i + 1) % len(points)]
        s += x1 * y2 - x2 * y1
    return abs(s) / 2


def _size(v: Any, fallback: float) -> float:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return fallback
    return f if 0.5 <= f <= 200 else fallback


def normalize(answer: dict[str, Any], model: str = "") -> dict[str, Any]:
    """Model output to the API shape: corners in 0-1 of the image, tiny or broken shapes dropped."""
    surfaces = []
    for s in answer.get("surfaces") or []:
        corners = s.get("corners") or []
        if len(corners) != 4:
            continue
        pts = [(_clamp01(c.get("x")), _clamp01(c.get("y"))) for c in corners]
        # Under 0.5% of the photo is noise, not a roof face.
        if _area(pts) < 0.005:
            continue
        surfaces.append({
            "corners": [{"x": round(x, 4), "y": round(y, 4)} for x, y in pts],
            "width_m": round(_size(s.get("width_m"), 8.0), 2),
            "height_m": round(_size(s.get("height_m"), 5.0), 2),
        })
        if len(surfaces) == MAX_SURFACES:
            break
    is_roof = bool(answer.get("is_roof")) and bool(surfaces)
    best = answer.get("best_surface")
    best = best if isinstance(best, int) and 0 <= best < len(surfaces) else 0
    return {
        "is_roof": is_roof,
        "roof_type": "pitched" if answer.get("roof_type") == "pitched" else "flat",
        "view": "angled" if answer.get("view") == "angled" else "top_down",
        "surfaces": surfaces if is_roof else [],
        "best_surface": best if is_roof else 0,
        "note": str(answer.get("note") or "")[:300],
        "model": model or settings.GEMINI_MODEL,
    }


# Tried in order when the one before is overloaded or slow. Lite models answer in a few seconds.
FALLBACK_MODELS = ("gemini-3.5-flash-lite", "gemini-3.1-flash-lite")
UNUSABLE = "The AI answer could not be used. Mark the roof yourself instead."


async def analyze_roof(raw: bytes, mime_type: str, client: httpx.AsyncClient | None = None) -> dict[str, Any]:
    if not settings.GEMINI_API_KEY:
        raise RoofVisionError(503, "AI roof detection is not set up on this server.")
    body = {
        "contents": [{"parts": [
            {"inline_data": {"mime_type": mime_type, "data": base64.b64encode(raw).decode("ascii")}},
            {"text": PROMPT},
        ]}],
        "generationConfig": {"responseMimeType": "application/json", "responseSchema": RESPONSE_SCHEMA, "temperature": 0.2},
    }
    headers = {"x-goog-api-key": settings.GEMINI_API_KEY}
    models = [settings.GEMINI_MODEL, *[m for m in FALLBACK_MODELS if m != settings.GEMINI_MODEL]]
    own = client is None
    client = client or httpx.AsyncClient(timeout=30)
    failure = RoofVisionError(502, "The AI service could not be reached. Mark the roof yourself instead.")
    try:
        for model in models:
            try:
                response = await client.post(GEMINI_URL.format(model=model), json=body, headers=headers)
            except httpx.HTTPError:
                continue
            if response.status_code == 429 or response.status_code >= 500 or response.status_code == 404:
                failure = RoofVisionError(503, "The AI service is busy. Try again shortly, or mark the roof yourself.")
                continue
            if response.status_code >= 400:
                raise RoofVisionError(502, "The AI service could not read this photo. Mark the roof yourself instead.")
            try:
                parts = response.json()["candidates"][0]["content"]["parts"]
                answer = json.loads("".join(p.get("text", "") for p in parts if not p.get("thought")))
            except (KeyError, IndexError, ValueError, TypeError, AttributeError):
                raise RoofVisionError(502, UNUSABLE) from None
            if not isinstance(answer, dict):
                raise RoofVisionError(502, UNUSABLE)
            return normalize(answer, model)
        raise failure
    finally:
        if own:
            await client.aclose()

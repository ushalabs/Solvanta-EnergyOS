"""Roof detection in photos: input checks, the model fallback, and how the model's answer is cleaned up.
Gemini itself is replaced by a fake transport, so nothing here checks detection quality."""
import base64
import json

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.v1.endpoints import roof_vision as endpoint
from app.core.config import settings
from app.services import roof_vision

JPEG = base64.b64encode(b"\xff\xd8\xff\xe0fake-jpeg").decode()

GOOD_ANSWER = {
    "is_roof": True, "roof_type": "pitched", "view": "top_down", "best_surface": 1, "note": "Two faces.",
    "surfaces": [
        {"corners": [{"x": 100, "y": 100}, {"x": 500, "y": 100}, {"x": 500, "y": 400}, {"x": 100, "y": 400}], "width_m": 9, "height_m": 5},
        {"corners": [{"x": 500, "y": 100}, {"x": 900, "y": 100}, {"x": 900, "y": 1400}, {"x": 500, "y": -20}], "width_m": 900, "height_m": "x"},
    ],
}


def gemini_reply(answer) -> httpx.Response:
    return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": json.dumps(answer)}]}}]})


@pytest.fixture(autouse=True)
def configured(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-key")
    monkeypatch.setattr(settings, "GEMINI_MODEL", "model-a")
    monkeypatch.setattr(roof_vision, "FALLBACK_MODELS", ("model-a", "model-b"))
    roof_vision.limiter.hits.clear()


def client_for(handler) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


async def test_answer_is_converted_to_image_fractions_and_bad_sizes_are_replaced():
    seen = []

    def handler(request: httpx.Request):
        seen.append(request)
        return gemini_reply(GOOD_ANSWER)

    result = await roof_vision.analyze_roof(b"img", "image/jpeg", client_for(handler))
    assert seen[0].headers["x-goog-api-key"] == "test-key"
    assert "model-a" in str(seen[0].url)
    body = json.loads(seen[0].content)
    assert body["contents"][0]["parts"][0]["inline_data"] == {"mime_type": "image/jpeg", "data": base64.b64encode(b"img").decode()}
    assert result["roof_type"] == "pitched"
    assert result["best_surface"] == 1
    assert result["surfaces"][0]["corners"][1] == {"x": 0.5, "y": 0.1}
    # Points outside the photo are pulled to its edge; an impossible size falls back to a default.
    assert result["surfaces"][1]["corners"][2] == {"x": 0.9, "y": 1.0}
    assert result["surfaces"][1]["corners"][3]["y"] == 0.0
    assert (result["surfaces"][1]["width_m"], result["surfaces"][1]["height_m"]) == (8.0, 5.0)
    assert result["model"] == "model-a"


async def test_an_overloaded_model_falls_back_to_the_next():
    calls = []

    def handler(request: httpx.Request):
        calls.append(str(request.url))
        return httpx.Response(503, json={}) if "model-a" in str(request.url) else gemini_reply(GOOD_ANSWER)

    result = await roof_vision.analyze_roof(b"img", "image/jpeg", client_for(handler))
    assert len(calls) == 2 and "model-b" in calls[1]
    assert result["model"] == "model-b"


async def test_every_model_busy_says_so():
    with pytest.raises(roof_vision.RoofVisionError) as e:
        await roof_vision.analyze_roof(b"img", "image/jpeg", client_for(lambda r: httpx.Response(429, json={})))
    assert e.value.status == 503 and "busy" in e.value.message


async def test_a_garbled_answer_is_an_error_not_a_crash():
    reply = httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": "not json"}]}}]})
    with pytest.raises(roof_vision.RoofVisionError) as e:
        await roof_vision.analyze_roof(b"img", "image/jpeg", client_for(lambda r: reply))
    assert e.value.status == 502


async def test_without_a_key_the_feature_is_off(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "")
    with pytest.raises(roof_vision.RoofVisionError) as e:
        await roof_vision.analyze_roof(b"img", "image/jpeg", client_for(lambda r: gemini_reply(GOOD_ANSWER)))
    assert e.value.status == 503


def test_not_a_roof_returns_no_surfaces():
    result = roof_vision.normalize({**GOOD_ANSWER, "is_roof": False})
    assert result["is_roof"] is False and result["surfaces"] == []


def test_tiny_or_malformed_surfaces_are_dropped():
    tiny = {"corners": [{"x": 0, "y": 0}, {"x": 10, "y": 0}, {"x": 10, "y": 10}, {"x": 0, "y": 10}], "width_m": 5, "height_m": 5}
    three = {"corners": GOOD_ANSWER["surfaces"][0]["corners"][:3], "width_m": 5, "height_m": 5}
    result = roof_vision.normalize({**GOOD_ANSWER, "surfaces": [tiny, three], "best_surface": 3})
    assert result["surfaces"] == [] and result["is_roof"] is False


@pytest.mark.parametrize("data,mime,status", [
    (JPEG, "image/gif", 415),
    ("%%%not-base64", "image/jpeg", 422),
    (base64.b64encode(b"x" * (roof_vision.MAX_IMAGE_BYTES + 1)).decode(), "image/jpeg", 413),
])
def test_bad_uploads_are_refused(data, mime, status):
    with pytest.raises(roof_vision.RoofVisionError) as e:
        roof_vision.decode_image(data, mime)
    assert e.value.status == status


def test_data_urls_are_accepted():
    assert roof_vision.decode_image(f"data:image/jpeg;base64,{JPEG}", "image/jpeg").startswith(b"\xff\xd8")


def test_limiter_caps_each_client_per_window():
    limiter = roof_vision.SlidingWindowLimiter(limit=2, window_seconds=10)
    assert limiter.allow("a", 0) and limiter.allow("a", 1)
    assert not limiter.allow("a", 2)
    assert limiter.allow("b", 2)
    assert limiter.allow("a", 11.5)


def test_endpoint_needs_no_sign_in_and_maps_errors(monkeypatch):
    app = FastAPI()
    app.include_router(endpoint.router, prefix="/api/v1/roof-vision")

    async def fake(raw, mime):
        return roof_vision.normalize(GOOD_ANSWER, "model-a")

    monkeypatch.setattr(roof_vision, "analyze_roof", fake)
    http = TestClient(app)
    ok = http.post("/api/v1/roof-vision/analyze", json={"image_base64": JPEG, "mime_type": "image/jpeg"})
    assert ok.status_code == 200
    assert ok.json()["surfaces"][0]["width_m"] == 9
    bad = http.post("/api/v1/roof-vision/analyze", json={"image_base64": JPEG, "mime_type": "image/gif"})
    assert bad.status_code == 415 and "JPEG" in bad.json()["detail"]
    monkeypatch.setattr(roof_vision, "limiter", roof_vision.SlidingWindowLimiter(limit=1, window_seconds=60))
    http.post("/api/v1/roof-vision/analyze", json={"image_base64": JPEG})
    assert http.post("/api/v1/roof-vision/analyze", json={"image_base64": JPEG}).status_code == 429

"""POST /roof-vision/analyze: find the roof in a photo, for the app's photo AR."""
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from ....services import roof_vision

router = APIRouter()


class AnalyzeRequest(BaseModel):
    image_base64: str = Field(min_length=1, max_length=9_000_000)
    mime_type: str = "image/jpeg"


class Corner(BaseModel):
    x: float
    y: float


class Surface(BaseModel):
    corners: list[Corner]
    width_m: float
    height_m: float


class AnalyzeResponse(BaseModel):
    is_roof: bool
    roof_type: Literal["flat", "pitched"]
    view: Literal["top_down", "angled"]
    surfaces: list[Surface]
    best_surface: int
    note: str
    model: str


@router.post("/analyze", response_model=AnalyzeResponse)
async def analyze(body: AnalyzeRequest, request: Request) -> AnalyzeResponse:
    # Guests use this too, so it is open, and capped per address because each call is paid.
    client_ip = request.client.host if request.client else "unknown"
    if not roof_vision.limiter.allow(client_ip):
        raise HTTPException(status_code=429, detail="Too many photos in the last hour. Try again later, or mark the roof yourself.", headers={"Retry-After": "600"})
    try:
        raw = roof_vision.decode_image(body.image_base64, body.mime_type)
        return AnalyzeResponse(**await roof_vision.analyze_roof(raw, body.mime_type))
    except roof_vision.RoofVisionError as e:
        raise HTTPException(status_code=e.status, detail=e.message) from None

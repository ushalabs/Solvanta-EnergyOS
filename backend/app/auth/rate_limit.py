"""Mongo-backed fixed-window limits for public authentication endpoints."""

from fastapi import HTTPException, Request, status

from ..core.config import settings
from .repository import MongoAuthRepository


async def enforce_rate_limit(
    request: Request,
    repository: MongoAuthRepository,
    purpose: str,
    subject: str,
    *,
    limit: int,
    window_seconds: int,
) -> None:
    if settings.BACKEND_ENV == "test":
        limit = max(limit, 1000)
    client_ip = request.client.host if request.client else "unknown"
    for identity in {f"ip:{client_ip}", f"subject:{subject.strip().casefold()}"}:
        allowed = await repository.check_rate_limit(purpose, identity, limit, window_seconds)
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many authentication attempts. Please try again later.",
                headers={"Retry-After": str(window_seconds)},
            )


"""Google OAuth ID-token verification for the native mobile sign-in flow."""

from __future__ import annotations

import asyncio
from typing import Any

from ..core.config import settings


class GoogleTokenError(ValueError):
    pass


def _verify(token: str) -> dict[str, Any]:
    from google.auth.exceptions import GoogleAuthError
    from google.auth.transport.requests import Request
    from google.oauth2 import id_token

    if not settings.GOOGLE_OAUTH_CLIENT_ID:
        raise RuntimeError("Google sign-in is not configured")
    try:
        claims = id_token.verify_oauth2_token(
            token,
            Request(),
            audience=settings.GOOGLE_OAUTH_CLIENT_ID,
        )
    except (ValueError, GoogleAuthError) as exc:
        raise GoogleTokenError("Google identity token is invalid") from exc
    if claims.get("iss") not in {"accounts.google.com", "https://accounts.google.com"}:
        raise GoogleTokenError("Google identity token issuer is invalid")
    if not claims.get("sub") or not claims.get("email") or claims.get("email_verified") is not True:
        raise GoogleTokenError("Google identity token lacks a verified account")
    return claims


async def verify_google_id_token(token: str) -> dict[str, Any]:
    return await asyncio.to_thread(_verify, token)


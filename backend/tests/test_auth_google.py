import pytest

from app.auth.google import GoogleTokenError, verify_google_id_token
from app.core.config import settings


@pytest.mark.asyncio
async def test_google_id_token_requires_configured_audience(monkeypatch):
    monkeypatch.setattr(settings, "GOOGLE_OAUTH_CLIENT_ID", "")
    with pytest.raises(RuntimeError, match="not configured"):
        await verify_google_id_token("a" * 40)


@pytest.mark.asyncio
async def test_google_id_token_is_verified_for_configured_audience(monkeypatch):
    from google.oauth2 import id_token

    monkeypatch.setattr(settings, "GOOGLE_OAUTH_CLIENT_ID", "solvanta-web-client")
    verify = lambda token, request, audience: {
        "iss": "https://accounts.google.com",
        "sub": "google-subject",
        "email": "person@example.com",
        "email_verified": True,
        "aud": audience,
    }
    monkeypatch.setattr(id_token, "verify_oauth2_token", verify)

    claims = await verify_google_id_token("verified-id-token")
    assert claims["sub"] == "google-subject"
    assert claims["aud"] == "solvanta-web-client"


@pytest.mark.asyncio
async def test_google_id_token_rejects_invalid_signature_or_unverified_email(monkeypatch):
    from google.oauth2 import id_token

    monkeypatch.setattr(settings, "GOOGLE_OAUTH_CLIENT_ID", "solvanta-web-client")

    def invalid_signature(token, request, audience):
        raise ValueError("signature check failed")

    monkeypatch.setattr(id_token, "verify_oauth2_token", invalid_signature)
    with pytest.raises(GoogleTokenError, match="invalid"):
        await verify_google_id_token("invalid-token")

    monkeypatch.setattr(id_token, "verify_oauth2_token", lambda token, request, audience: {
        "iss": "accounts.google.com", "sub": "google-subject",
        "email": "person@example.com", "email_verified": False,
    })
    with pytest.raises(GoogleTokenError, match="verified account"):
        await verify_google_id_token("unverified-email-token")

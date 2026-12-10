import asyncio
from datetime import datetime, timedelta, timezone
import pytest
import uuid
from httpx import ASGITransport, AsyncClient
from app.account_main import app as account_app
from app.auth.repository import MongoAuthRepository
from app.auth.security import new_opaque_token


@pytest.mark.asyncio
@pytest.mark.parametrize("account_only", [False, True])
async def test_refresh_rotation_logout_and_access_revocation(async_client: AsyncClient, account_only: bool):
    if account_only:
        transport = ASGITransport(app=account_app)
        async with AsyncClient(transport=transport, base_url="http://test") as account_client:
            await check_session_lifecycle(account_client)
    else:
        await check_session_lifecycle(async_client)


async def check_session_lifecycle(async_client: AsyncClient):
    email = f"session_{uuid.uuid4().hex[:10]}@solvanta.energy"
    password = "SecurePassword123!"
    registered = await async_client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": password, "full_name": "Session Test"},
    )
    assert registered.status_code == 201
    login = await async_client.post("/api/v1/auth/login", data={"username": email, "password": password})
    assert login.status_code == 200
    tokens = login.json()
    assert tokens["expires_in"] == 900
    assert tokens["user"]["email"] == email
    assert "password_hash" not in tokens["user"]

    rotated = await async_client.post("/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert rotated.status_code == 200
    assert (await async_client.post("/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]})).status_code == 401

    new_tokens = rotated.json()
    headers = {"Authorization": f"Bearer {new_tokens['access_token']}"}
    assert (await async_client.get("/api/v1/auth/me", headers=headers)).status_code == 200
    assert (await async_client.post("/api/v1/auth/logout", headers=headers)).status_code == 200
    assert (await async_client.get("/api/v1/auth/me", headers=headers)).status_code == 401
    assert (await async_client.post("/api/v1/auth/refresh", json={"refresh_token": new_tokens["refresh_token"]})).status_code == 401


@pytest.mark.asyncio
async def test_email_verification_is_one_time(async_client: AsyncClient):
    email = f"verify_{uuid.uuid4().hex[:10]}@solvanta.energy"
    registered = await async_client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "SecurePassword123!", "full_name": "Verification Test"},
    )
    assert registered.status_code == 201
    login = await async_client.post("/api/v1/auth/login", data={"username": email, "password": "SecurePassword123!"})
    assert login.status_code == 200

    repository = MongoAuthRepository()
    raw_token = new_opaque_token()
    expiry = datetime.now(timezone.utc) + timedelta(minutes=5)
    await repository.create_one_time_token(registered.json()["id"], "email_verification", raw_token, expiry)
    verified = await async_client.post("/api/v1/auth/verify-email", json={"token": raw_token})
    assert verified.status_code == 200 and verified.json()["email_verified"] is True
    assert (await async_client.post("/api/v1/auth/verify-email", json={"token": raw_token})).status_code == 400
    profile = await async_client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {login.json()['access_token']}"},
    )
    assert profile.status_code == 200 and profile.json()["email_verified"] is True


@pytest.mark.asyncio
async def test_password_reset_revokes_sessions_and_generic_recovery_response(async_client: AsyncClient):
    email = f"reset_{uuid.uuid4().hex[:10]}@solvanta.energy"
    old_password = "SecurePassword123!"
    registered = await async_client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": old_password, "full_name": "Reset Test"},
    )
    assert registered.status_code == 201
    login = await async_client.post("/api/v1/auth/login", data={"username": email, "password": old_password})
    assert login.status_code == 200

    existing = await async_client.post("/api/v1/auth/forgot-password", json={"email": email})
    missing = await async_client.post("/api/v1/auth/forgot-password", json={"email": "unknown@example.com"})
    assert existing.status_code == missing.status_code == 202
    assert existing.json() == missing.json()

    repository = MongoAuthRepository()
    raw_token = new_opaque_token()
    expiry = datetime.now(timezone.utc) + timedelta(minutes=5)
    await repository.create_one_time_token(registered.json()["id"], "password_reset", raw_token, expiry)
    reset = await async_client.post(
        "/api/v1/auth/reset-password",
        json={"token": raw_token, "new_password": "EvenStrongerPassword456!"},
    )
    assert reset.status_code == 200
    assert (await async_client.post("/api/v1/auth/reset-password", json={
        "token": raw_token, "new_password": "EvenStrongerPassword456!"
    })).status_code == 400
    assert (await async_client.get("/api/v1/auth/me", headers={
        "Authorization": f"Bearer {login.json()['access_token']}"
    })).status_code == 401
    assert (await async_client.post("/api/v1/auth/login", data={
        "username": email, "password": old_password
    })).status_code == 401
    assert (await async_client.post("/api/v1/auth/login", data={
        "username": email, "password": "EvenStrongerPassword456!"
    })).status_code == 200

@pytest.mark.asyncio
async def test_auth_registration_and_login_flow(async_client: AsyncClient):
    unique_suffix = str(uuid.uuid4())[:8]
    test_email = f"tester_{unique_suffix}@solvanta.energy"
    test_password = "SecurePassword123!"
    test_org = f"Test Org {unique_suffix}"

    # 1. Register new user and organization
    reg_response = await async_client.post(
        "/api/v1/auth/register",
        json={
            "email": test_email,
            "password": test_password,
            "full_name": "Integration Test User",
            "organization_name": test_org,
        },
    )
    assert reg_response.status_code == 201
    user_data = reg_response.json()
    assert user_data["email"] == test_email
    assert user_data["role"] == "customer"
    assert user_data["is_superuser"] is False
    assert "id" in user_data

    # 2. Duplicate registration with same email should be rejected with 409
    dup_response = await async_client.post(
        "/api/v1/auth/register",
        json={
            "email": test_email,
            "password": test_password,
            "full_name": "Duplicate User",
        },
    )
    assert dup_response.status_code == 409

    # 3. Arbitrary user attempting to join existing organization via public registration must be rejected
    other_email = f"intruder_{unique_suffix}@solvanta.energy"
    org_hijack_response = await async_client.post(
        "/api/v1/auth/register",
        json={
            "email": other_email,
            "password": test_password,
            "full_name": "Org Hijacker",
            "organization_name": test_org,
        },
    )
    assert org_hijack_response.status_code == 409
    assert "already exists" in org_hijack_response.json()["detail"]

    # 4. Invalid email format must be rejected with 422
    invalid_email_res = await async_client.post(
        "/api/v1/auth/register",
        json={
            "email": "not-a-valid-email",
            "password": test_password,
            "full_name": "Invalid Email User",
        },
    )
    assert invalid_email_res.status_code == 422

    # 5. Login with wrong password should fail with 401
    bad_login = await async_client.post(
        "/api/v1/auth/login",
        data={"username": test_email, "password": "WrongPassword!"},
    )
    assert bad_login.status_code == 401

    # 6. Login with correct password should succeed
    login_response = await async_client.post(
        "/api/v1/auth/login",
        data={"username": test_email, "password": test_password},
    )
    assert login_response.status_code == 200
    token_data = login_response.json()
    assert "access_token" in token_data
    assert token_data["token_type"] == "bearer"

    token = token_data["access_token"]

    # 7. Get current profile using bearer token
    me_response = await async_client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert me_response.status_code == 200
    me_data = me_response.json()
    assert me_data["email"] == test_email
    assert me_data["full_name"] == "Integration Test User"

@pytest.mark.asyncio
async def test_auth_me_unauthorized(async_client: AsyncClient):
    response = await async_client.get("/api/v1/auth/me")
    assert response.status_code == 401

@pytest.mark.asyncio
async def test_concurrent_duplicate_organization_registration(async_client: AsyncClient):
    """Verifies that concurrent duplicate organization creations trigger flush IntegrityError and return 409."""
    suffix = str(uuid.uuid4())[:8]
    org_name = f"Concurrent Org {suffix}"

    res1, res2 = await asyncio.gather(
        async_client.post(
            "/api/v1/auth/register",
            json={
                "email": f"concurrent_1_{suffix}@solvanta.energy",
                "password": "SecurePassword123!",
                "full_name": "Concurrent One",
                "organization_name": org_name,
            },
        ),
        async_client.post(
            "/api/v1/auth/register",
            json={
                "email": f"concurrent_2_{suffix}@solvanta.energy",
                "password": "SecurePassword123!",
                "full_name": "Concurrent Two",
                "organization_name": org_name,
            },
        ),
    )
    statuses = {res1.status_code, res2.status_code}
    assert 201 in statuses
    assert 409 in statuses

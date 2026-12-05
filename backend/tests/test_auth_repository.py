from datetime import datetime, timezone
from unittest.mock import AsyncMock

import pytest

from app.auth.repository import MongoAuthRepository, public_user
from app.auth.security import hash_token


class Collection:
    def __init__(self):
        self.find_one = AsyncMock()
        self.insert_one = AsyncMock()
        self.update_one = AsyncMock()
        self.update_many = AsyncMock()
        self.delete_one = AsyncMock()
        self.find_one_and_update = AsyncMock()
        self.find_one_and_delete = AsyncMock()
        self.delete_many = AsyncMock()


class Database:
    def __init__(self):
        self.users = Collection()
        self.sessions = Collection()
        self.one_time_tokens = Collection()
        self.auth_rate_limits = Collection()


@pytest.mark.asyncio
async def test_repository_normalizes_email_lookup():
    database = Database()
    repository = MongoAuthRepository(database)
    await repository.find_user_by_email(" Person@Example.com ")
    database.users.find_one.assert_awaited_once_with({"email_normalized": "person@example.com"})


@pytest.mark.asyncio
async def test_refresh_rotation_queries_hashed_token_and_live_session():
    database = Database()
    repository = MongoAuthRepository(database)
    await repository.rotate_session("old raw token", "new raw token")
    query, update = database.sessions.find_one_and_update.await_args.args
    assert query["refresh_token_hash"] == hash_token("old raw token")
    assert query["revoked_at"] is None
    assert query["expires_at"]["$gt"] <= datetime.now(timezone.utc)
    assert update["$set"]["refresh_token_hash"] == hash_token("new raw token")
    assert update["$set"]["expires_at"] > datetime.now(timezone.utc)


@pytest.mark.asyncio
async def test_one_time_token_is_consumed_once_and_by_purpose():
    database = Database()
    repository = MongoAuthRepository(database)
    await repository.consume_one_time_token("password_reset", "secret")
    query = database.one_time_tokens.find_one_and_delete.await_args.args[0]
    assert query["purpose"] == "password_reset"
    assert query["token_hash"] == hash_token("secret")
    assert query["expires_at"]["$gt"] <= datetime.now(timezone.utc)


def test_public_user_redacts_password_and_auth_token_fields():
    now = datetime.now(timezone.utc)
    result = public_user({
        "_id": "u1", "email": "a@example.com", "full_name": "A", "role": "customer",
        "is_active": True, "email_verified": False, "created_at": now, "updated_at": now,
        "password_hash": "never-return", "refresh_token_hash": "never-return",
    })
    assert result["id"] == "u1"
    assert "password_hash" not in result and "refresh_token_hash" not in result


@pytest.mark.asyncio
async def test_auth_rate_limit_uses_hashed_identity_in_a_timed_bucket():
    database = Database()
    repository = MongoAuthRepository(database)
    database.auth_rate_limits.find_one_and_update.return_value = {"count": 3}
    assert await repository.check_rate_limit("login", "email@example.com", 5, 60)
    query, update = database.auth_rate_limits.find_one_and_update.await_args.args
    assert "email@example.com" not in query["_id"]
    assert query["_id"].startswith("login:")
    assert update["$inc"] == {"count": 1}


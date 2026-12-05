from unittest.mock import AsyncMock, patch

import pytest

from app.auth.mongo import MongoAuthStore


class FakeCollection:
    def __init__(self):
        self.create_index = AsyncMock()


class FakeDatabase:
    def __init__(self):
        self.users = FakeCollection()
        self.sessions = FakeCollection()
        self.one_time_tokens = FakeCollection()
        self.auth_rate_limits = FakeCollection()


class FakeClient:
    def __init__(self, *_args, **_kwargs):
        self.admin = type("Admin", (), {"command": AsyncMock()})()
        self.database = FakeDatabase()
        self.close = AsyncMock()

    def __getitem__(self, _name):
        return self.database


@pytest.mark.asyncio
async def test_mongo_auth_store_connects_and_creates_auth_indexes():
    store = MongoAuthStore()
    client = FakeClient()
    with patch("app.auth.mongo.AsyncMongoClient", return_value=client):
        await store.connect()

    client.admin.command.assert_awaited_once_with("ping")
    assert client.database.users.create_index.await_count == 1
    assert client.database.sessions.create_index.await_count == 2
    assert client.database.one_time_tokens.create_index.await_count == 2
    assert store.require_database() is client.database

    await store.close()
    client.close.assert_awaited_once()
    with pytest.raises(RuntimeError):
        store.require_database()


@pytest.mark.asyncio
async def test_mongo_auth_store_closes_client_when_initialization_fails():
    store = MongoAuthStore()
    client = FakeClient()
    client.admin.command.side_effect = RuntimeError("unreachable")
    with patch("app.auth.mongo.AsyncMongoClient", return_value=client):
        with pytest.raises(RuntimeError, match="unreachable"):
            await store.connect()

    client.close.assert_awaited_once()
    assert store.client is None


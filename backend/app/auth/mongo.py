"""MongoDB connection lifecycle and isolated authentication collections."""

from __future__ import annotations

from typing import Any

from pymongo import ASCENDING, AsyncMongoClient
from pymongo.uri_parser import parse_uri
from pymongo.errors import PyMongoError

from ..core.config import settings


class MongoAuthStore:
    """Owns the async MongoDB client used only for authentication data."""

    def __init__(self) -> None:
        self.client: AsyncMongoClient[dict[str, Any]] | None = None
        self.database = None

    async def connect(self) -> None:
        if self.client is not None:
            return
        if settings.BACKEND_ENV == "test":
            parsed = parse_uri(settings.MONGODB_URL)
            hosts = {host for host, _port in parsed["nodelist"]}
            if (not settings.MONGODB_DATABASE.endswith(("_test", "_test_db")) or
                    not hosts or not hosts.issubset({"localhost", "127.0.0.1", "::1"})):
                raise RuntimeError("Refusing to connect authentication tests to a non-test MongoDB database")
        client = AsyncMongoClient(
            settings.MONGODB_URL,
            minPoolSize=settings.MONGODB_MIN_POOL_SIZE,
            maxPoolSize=settings.MONGODB_MAX_POOL_SIZE,
            serverSelectionTimeoutMS=5000,
            connectTimeoutMS=5000,
            appname="SolvantaAuth",
        )
        try:
            await client.admin.command("ping")
            database = client[settings.MONGODB_DATABASE]
            await database.users.create_index([("email_normalized", ASCENDING)], unique=True, name="uq_auth_email")
            await database.sessions.create_index([("refresh_token_hash", ASCENDING)], unique=True, name="uq_refresh_hash")
            await database.sessions.create_index([("expires_at", ASCENDING)], expireAfterSeconds=0, name="ttl_sessions")
            await database.one_time_tokens.create_index([("token_hash", ASCENDING)], unique=True, name="uq_one_time_token_hash")
            await database.one_time_tokens.create_index([("expires_at", ASCENDING)], expireAfterSeconds=0, name="ttl_one_time_tokens")
            await database.auth_rate_limits.create_index([("expires_at", ASCENDING)], expireAfterSeconds=0, name="ttl_auth_rate_limits")
        except (PyMongoError, Exception):
            await client.close()
            raise
        self.client = client
        self.database = database

    async def close(self) -> None:
        client, self.client = self.client, None
        self.database = None
        if client is not None:
            await client.close()

    async def ping(self) -> None:
        await self.connect()
        await self.client.admin.command("ping")

    def require_database(self):
        if self.database is None:
            raise RuntimeError("MongoDB authentication store is unavailable")
        return self.database


mongo_auth_store = MongoAuthStore()

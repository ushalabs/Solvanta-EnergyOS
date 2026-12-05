"""Async MongoDB persistence for authentication users and sessions."""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Any

from pymongo import ReturnDocument

from ..core.config import settings
from .mongo import mongo_auth_store
from .security import hash_token


class MongoAuthRepository:
    def __init__(self, database=None):
        self.database = database if database is not None else mongo_auth_store.require_database()

    @property
    def users(self):
        return self.database.users

    @property
    def sessions(self):
        return self.database.sessions

    @property
    def one_time_tokens(self):
        return self.database.one_time_tokens

    @property
    def auth_rate_limits(self):
        return self.database.auth_rate_limits

    async def find_user_by_email(self, email: str) -> dict[str, Any] | None:
        return await self.users.find_one({"email_normalized": email.strip().casefold()})

    async def find_user_by_id(self, user_id: str) -> dict[str, Any] | None:
        return await self.users.find_one({"_id": user_id})

    async def create_user(self, user: dict[str, Any]) -> None:
        await self.users.insert_one(user)

    async def update_user(self, user_id: str, changes: dict[str, Any]) -> bool:
        changes["updated_at"] = datetime.now(timezone.utc)
        result = await self.users.update_one({"_id": user_id}, {"$set": changes})
        return result.matched_count == 1

    async def delete_user(self, user_id: str) -> None:
        await self.users.delete_one({"_id": user_id})

    async def create_session(self, user_id: str, session_id: str, refresh_token: str) -> datetime:
        now = datetime.now(timezone.utc)
        expiry = now + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)
        await self.sessions.insert_one({
            "_id": session_id,
            "user_id": user_id,
            "refresh_token_hash": hash_token(refresh_token),
            "created_at": now,
            "expires_at": expiry,
            "revoked_at": None,
        })
        return expiry

    async def rotate_session(self, refresh_token: str, next_token: str) -> dict[str, Any] | None:
        now = datetime.now(timezone.utc)
        return await self.sessions.find_one_and_update(
            {
                "refresh_token_hash": hash_token(refresh_token),
                "revoked_at": None,
                "expires_at": {"$gt": now},
            },
            {"$set": {
                "refresh_token_hash": hash_token(next_token),
                "last_rotated_at": now,
                "expires_at": now + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS),
            }},
            return_document=ReturnDocument.AFTER,
        )

    async def active_session(self, session_id: str, user_id: str) -> dict[str, Any] | None:
        return await self.sessions.find_one({
            "_id": session_id,
            "user_id": user_id,
            "revoked_at": None,
            "expires_at": {"$gt": datetime.now(timezone.utc)},
        })

    async def revoke_session(self, session_id: str, user_id: str) -> bool:
        result = await self.sessions.update_one(
            {"_id": session_id, "user_id": user_id, "revoked_at": None},
            {"$set": {"revoked_at": datetime.now(timezone.utc)}},
        )
        return result.modified_count == 1

    async def revoke_user_sessions(self, user_id: str) -> None:
        await self.sessions.update_many(
            {"user_id": user_id, "revoked_at": None},
            {"$set": {"revoked_at": datetime.now(timezone.utc)}},
        )

    async def create_one_time_token(self, user_id: str, purpose: str, raw_token: str, expiry: datetime) -> None:
        await self.one_time_tokens.insert_one({
            "user_id": user_id,
            "purpose": purpose,
            "token_hash": hash_token(raw_token),
            "created_at": datetime.now(timezone.utc),
            "expires_at": expiry,
        })

    async def consume_one_time_token(self, purpose: str, raw_token: str) -> dict[str, Any] | None:
        return await self.one_time_tokens.find_one_and_delete({
            "purpose": purpose,
            "token_hash": hash_token(raw_token),
            "expires_at": {"$gt": datetime.now(timezone.utc)},
        })

    async def invalidate_one_time_tokens(self, user_id: str, purpose: str) -> None:
        await self.one_time_tokens.delete_many({"user_id": user_id, "purpose": purpose})

    async def check_rate_limit(self, purpose: str, identity: str, limit: int, window_seconds: int) -> bool:
        now = datetime.now(timezone.utc)
        bucket = math.floor(now.timestamp() / window_seconds)
        key = f"{purpose}:{hash_token(identity)}:{bucket}"
        record = await self.auth_rate_limits.find_one_and_update(
            {"_id": key},
            {"$inc": {"count": 1}, "$setOnInsert": {"expires_at": now + timedelta(seconds=window_seconds * 2)}},
            upsert=True,
            return_document=ReturnDocument.AFTER,
        )
        return record["count"] <= limit


def public_user(document: dict[str, Any]) -> dict[str, Any]:
    """Return only profile data that may leave the authentication repository."""
    return {
        "id": document["_id"],
        "email": document["email"],
        "full_name": document["full_name"],
        "role": document["role"],
        "organization_id": document.get("organization_id"),
        "is_active": bool(document.get("is_active", True)),
        "is_superuser": bool(document.get("is_superuser", False)),
        "email_verified": bool(document.get("email_verified", False)),
        "provider": document.get("provider", "password"),
        "created_at": document["created_at"],
        "updated_at": document["updated_at"],
    }


"""FastAPI dependencies for the MongoDB authentication store."""

from fastapi import HTTPException, status

from .mongo import mongo_auth_store
from .repository import MongoAuthRepository


async def get_auth_repository() -> MongoAuthRepository:
    try:
        if mongo_auth_store.database is None:
            await mongo_auth_store.connect()
        return MongoAuthRepository()
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication service is temporarily unavailable",
        ) from exc


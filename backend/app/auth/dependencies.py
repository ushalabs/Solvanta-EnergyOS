"""FastAPI dependencies for the MongoDB authentication store."""

from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer

from .mongo import mongo_auth_store
from .repository import MongoAuthRepository, public_user
from .security import decode_access_token
from ..core.config import settings
from ..schemas.user import UserRead

oauth2_scheme = OAuth2PasswordBearer(tokenUrl=f"{settings.API_V1_PREFIX}/auth/login")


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


async def get_account_user(
    token: str = Depends(oauth2_scheme),
    repository: MongoAuthRepository = Depends(get_auth_repository),
) -> UserRead:
    payload = decode_access_token(token)
    invalid = HTTPException(401, "Could not validate credentials", headers={"WWW-Authenticate": "Bearer"})
    if payload is None:
        raise invalid
    document = await repository.find_user_by_id(payload["sub"])
    if document is None or not await repository.active_session(payload["sid"], payload["sub"]):
        raise invalid
    if not document.get("is_active", True):
        raise HTTPException(400, "Inactive user")
    return UserRead.model_validate(public_user(document))


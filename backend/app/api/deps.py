from typing import AsyncGenerator
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from ..core.security import decode_access_token
from ..auth.dependencies import get_auth_repository
from ..auth.repository import MongoAuthRepository
from ..auth.security import decode_access_token as decode_mongodb_access_token
from ..db.session import get_db
from ..models.user import User, UserRole

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/login")

async def get_current_user(
    db: AsyncSession = Depends(get_db),
    token: str = Depends(oauth2_scheme)
) -> User:
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    payload = decode_mongodb_access_token(token)
    if payload is None:
        raise credentials_exception
    user_id = payload.get("sub")
    session_id = payload.get("sid")
    if not user_id or not session_id:
        raise credentials_exception

    repository = await get_auth_repository()
    auth_user = await repository.find_user_by_id(user_id)
    session = await repository.active_session(session_id, user_id)
    if auth_user is None or session is None:
        raise credentials_exception
    if not auth_user.get("is_active", True):
        raise HTTPException(status_code=400, detail="Inactive user")
    try:
        role = UserRole(auth_user["role"])
    except (ValueError, KeyError):
        raise credentials_exception

    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalars().first()
    if user is None:
        raise credentials_exception
    if user.email.strip().casefold() != auth_user.get("email_normalized"):
        raise credentials_exception
    user.email = auth_user["email"]
    user.full_name = auth_user["full_name"]
    user.role = role
    user.is_active = True
    user.is_superuser = bool(auth_user.get("is_superuser", False))
    user.organization_id = auth_user.get("organization_id")
    user.email_verified = bool(auth_user.get("email_verified", False))
    user.provider = auth_user.get("provider", "password")
    return user

def require_role(allowed_roles: list[UserRole]):
    def role_checker(current_user: User = Depends(get_current_user)) -> User:
        if current_user.role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Operation not permitted for current user role"
            )
        return current_user
    return role_checker

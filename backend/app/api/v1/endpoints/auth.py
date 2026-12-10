from datetime import datetime, timedelta, timezone
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordRequestForm
from pymongo.errors import DuplicateKeyError, PyMongoError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from ....auth.email import EmailDeliveryError, action_link, send_security_email
from ....auth.dependencies import get_auth_repository, get_account_user, oauth2_scheme
from ....auth.google import GoogleTokenError, verify_google_id_token
from ....auth.rate_limit import enforce_rate_limit
from ....auth.repository import MongoAuthRepository, public_user
from ....auth.security import (
    create_access_token,
    hash_password,
    new_opaque_token,
    verify_password,
    decode_access_token,
)
from ....core.config import settings
from ....models.user import User, Organization, UserRole
from ....schemas.auth import (
    AuthMessage,
    EmailRequest,
    GoogleTokenRequest,
    OneTimeTokenRequest,
    PasswordResetRequest,
    RefreshRequest,
    RegisterResponse,
    Token,
    UserRegister,
)
from ....schemas.user import UserRead

router = APIRouter()
MONGO_PASSWORD_SENTINEL = "!mongodb-auth-managed!"


async def legacy_account_db() -> AsyncSession | None:
    """The full API supplies a PostgreSQL session for its legacy energy routes."""
    return None


def _as_user(document: dict) -> UserRead:
    return UserRead.model_validate(public_user(document))


async def _test_only_import_legacy_user(email: str, password: str, db: AsyncSession,
                                         repository: MongoAuthRepository) -> dict | None:
    """Allow isolated repository tests to import their PostgreSQL seed account once."""
    if settings.BACKEND_ENV != "test":
        return None
    from ....core.security import verify_password as verify_legacy_password
    result = await db.execute(select(User).where(User.email == email))
    legacy = result.scalars().first()
    if legacy is None or not verify_legacy_password(password, legacy.hashed_password):
        return None
    now = datetime.now(timezone.utc)
    document = {
        "_id": legacy.id,
        "email": legacy.email.strip().casefold(),
        "email_normalized": legacy.email.strip().casefold(),
        "password_hash": hash_password(password),
        "full_name": legacy.full_name,
        "role": legacy.role.value,
        "organization_id": legacy.organization_id,
        "is_active": legacy.is_active,
        "is_superuser": legacy.is_superuser,
        "email_verified": True,
        "provider": "password",
        "created_at": legacy.created_at or now,
        "updated_at": now,
        "last_login_at": now,
    }
    try:
        await repository.create_user(document)
    except DuplicateKeyError:
        return await repository.find_user_by_email(email)
    return document


async def _ensure_postgres_projection(document: dict, db: AsyncSession) -> User:
    user_id = str(document["_id"])
    existing = await db.get(User, user_id)
    if existing is not None:
        if existing.email.strip().casefold() != document["email_normalized"]:
            raise HTTPException(status_code=409, detail="Authentication identity conflicts with the data account")
        existing.email = document["email"]
        existing.full_name = document["full_name"]
        existing.role = UserRole(document["role"])
        existing.is_active = bool(document.get("is_active", True))
        existing.is_superuser = bool(document.get("is_superuser", False))
        existing.organization_id = document.get("organization_id")
        existing.email_verified = bool(document.get("email_verified", False))
        existing.provider = document.get("provider", "password")
        return existing

    collision = await db.execute(select(User).where(User.email == document["email"]))
    if collision.scalars().first() is not None:
        raise HTTPException(status_code=409, detail="Authentication identity conflicts with the data account")
    organization_id = document.get("organization_id")
    if organization_id and await db.get(Organization, organization_id) is None:
        raise HTTPException(status_code=409, detail="Account organization is unavailable in the data store")
    try:
        role = UserRole(document["role"])
    except ValueError as exc:
        raise HTTPException(status_code=401, detail="Could not validate credentials") from exc
    user = User(
        id=user_id,
        email=document["email"],
        hashed_password=MONGO_PASSWORD_SENTINEL,
        full_name=document["full_name"],
        role=role,
        is_active=bool(document.get("is_active", True)),
        is_superuser=bool(document.get("is_superuser", False)),
        organization_id=organization_id,
    )
    user.email_verified = bool(document.get("email_verified", False))
    user.provider = document.get("provider", "password")
    db.add(user)
    return user


async def _new_verification_email(document: dict, repository: MongoAuthRepository) -> bool:
    token = new_opaque_token()
    await repository.invalidate_one_time_tokens(str(document["_id"]), "email_verification")
    expiry = datetime.now(timezone.utc) + timedelta(hours=settings.EMAIL_VERIFICATION_EXPIRE_HOURS)
    await repository.create_one_time_token(str(document["_id"]), "email_verification", token, expiry)
    link = action_link("verify-email", token)
    try:
        await send_security_email(
            document["email"],
            "Verify your Solvanta account",
            f"Open this link in Solvanta to verify your email address. It expires in {settings.EMAIL_VERIFICATION_EXPIRE_HOURS} hours.\n\n{link}",
        )
        return True
    except EmailDeliveryError:
        await repository.invalidate_one_time_tokens(str(document["_id"]), "email_verification")
        return False


async def _token_response(
    document: dict,
    db: AsyncSession | None,
    repository: MongoAuthRepository,
    *,
    session_id: str | None = None,
) -> Token:
    if not document.get("is_active", True):
        raise HTTPException(status_code=401, detail="Account is inactive")
    if db is not None:
        await _ensure_postgres_projection(document, db)
    refresh_token = new_opaque_token()
    session_id = session_id or str(uuid4())
    await repository.create_session(str(document["_id"]), session_id, refresh_token)
    now = datetime.now(timezone.utc)
    await repository.update_user(str(document["_id"]), {"last_login_at": now})
    if db is not None:
        try:
            await db.commit()
        except IntegrityError as exc:
            await db.rollback()
            await repository.revoke_session(session_id, str(document["_id"]))
            raise HTTPException(status_code=409, detail="Authentication identity conflicts with the data account") from exc
    return Token(
        access_token=create_access_token(subject=str(document["_id"]), session_id=session_id),
        refresh_token=refresh_token,
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        user=_as_user({**document, "updated_at": now, "last_login_at": now}),
    )

@router.post("/register", response_model=RegisterResponse, status_code=status.HTTP_201_CREATED)
async def register_user(payload: UserRegister, db: AsyncSession | None = Depends(legacy_account_db),
                        repository: MongoAuthRepository = Depends(get_auth_repository),
                        request: Request = None):
    email = str(payload.email).strip().casefold()
    await enforce_rate_limit(request, repository, "register", email, limit=15, window_seconds=3600)
    existing = await repository.find_user_by_email(email)
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A user with this email address already exists."
        )

    # 2. Organization Handling: prevent arbitrary users from joining existing organizations
    org_id = None
    if payload.organization_name and payload.organization_name.strip():
        if db is None:
            raise HTTPException(status_code=422, detail="Organization registration requires the legacy project service")
        cleaned_org_name = payload.organization_name.strip()
        org_result = await db.execute(select(Organization).where(Organization.name == cleaned_org_name))
        existing_org = org_result.scalars().first()
        if existing_org:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An organization with this name already exists. To join an existing organization, request an invitation from the administrator."
            )
        new_org = Organization(name=cleaned_org_name)
        db.add(new_org)
        # Flush inside IntegrityError handling to catch concurrent duplicate organization creations
        try:
            await db.flush()
            org_id = new_org.id
        except IntegrityError:
            await db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An organization with this name already exists. To join an existing organization, request an invitation from the administrator."
            )

    now = datetime.now(timezone.utc)
    user_id = str(uuid4())
    document = {
        "_id": user_id,
        "email": email,
        "email_normalized": email,
        "password_hash": hash_password(payload.password),
        "full_name": payload.full_name,
        "role": UserRole.CUSTOMER.value,
        "organization_id": org_id,
        "is_active": True,
        "is_superuser": False,
        "email_verified": False,
        "provider": "password",
        "created_at": now,
        "updated_at": now,
        "last_login_at": None,
    }
    try:
        await repository.create_user(document)
    except DuplicateKeyError as exc:
        if db is not None:
            await db.rollback()
        raise HTTPException(status_code=409, detail="A user with this email address already exists.") from exc
    except PyMongoError as exc:
        if db is not None:
            await db.rollback()
        raise HTTPException(status_code=503, detail="Authentication service is temporarily unavailable") from exc

    if db is None:
        verification_email_sent = await _new_verification_email(document, repository)
        return RegisterResponse(**public_user(document), verification_email_sent=verification_email_sent)

    new_user = User(
        id=user_id,
        email=email,
        hashed_password=MONGO_PASSWORD_SENTINEL,
        full_name=payload.full_name,
        role=UserRole.CUSTOMER,
        organization_id=org_id,
        is_active=True,
        is_superuser=False,
    )
    db.add(new_user)
    try:
        await db.commit()
        verification_email_sent = await _new_verification_email(document, repository)
        return RegisterResponse(**public_user(document), verification_email_sent=verification_email_sent)
    except IntegrityError as exc:
        await db.rollback()
        await repository.delete_user(user_id)
        raise HTTPException(status_code=409, detail="Registration conflict: a user or organization already exists.") from exc

@router.post("/login", response_model=Token)
async def login(
    form_data: OAuth2PasswordRequestForm = Depends(),
    db: AsyncSession | None = Depends(legacy_account_db),
    repository: MongoAuthRepository = Depends(get_auth_repository),
    request: Request = None,
):
    email = form_data.username.strip().casefold()
    await enforce_rate_limit(request, repository, "login", email, limit=10, window_seconds=900)
    document = await repository.find_user_by_email(email)
    if document is None and db is not None:
        document = await _test_only_import_legacy_user(email, form_data.password, db, repository)
    if not document or not document.get("is_active", True):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if not document.get("password_hash") or not verify_password(form_data.password, document.get("password_hash") or ""):
        raise HTTPException(status_code=401, detail="Incorrect email or password", headers={"WWW-Authenticate": "Bearer"})
    return await _token_response(document, db, repository)


@router.post("/refresh", response_model=Token)
async def refresh_session(
    payload: RefreshRequest,
    db: AsyncSession | None = Depends(legacy_account_db),
    repository: MongoAuthRepository = Depends(get_auth_repository),
):
    replacement = new_opaque_token()
    session = await repository.rotate_session(payload.refresh_token, replacement)
    if session is None:
        raise HTTPException(status_code=401, detail="Refresh session is invalid or expired")
    document = await repository.find_user_by_id(session["user_id"])
    if document is None or not document.get("is_active", True):
        await repository.revoke_session(session["_id"], session["user_id"])
        raise HTTPException(status_code=401, detail="Refresh session is invalid or expired")
    if db is not None:
        try:
            await _ensure_postgres_projection(document, db)
            await db.commit()
        except IntegrityError as exc:
            await db.rollback()
            await repository.revoke_session(session["_id"], session["user_id"])
            raise HTTPException(status_code=409, detail="Authentication identity conflicts with the data account") from exc
    now = datetime.now(timezone.utc)
    await repository.update_user(str(document["_id"]), {"last_login_at": now})
    # The refresh hash is rotated atomically before a new access token is returned.
    return Token(
        access_token=create_access_token(subject=str(document["_id"]), session_id=session["_id"]),
        refresh_token=replacement,
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        user=_as_user({**document, "updated_at": now, "last_login_at": now}),
    )


@router.post("/logout", response_model=AuthMessage)
async def logout(
    token: str = Depends(oauth2_scheme),
    current_user: UserRead = Depends(get_account_user),
    repository: MongoAuthRepository = Depends(get_auth_repository),
):
    payload = decode_access_token(token)
    if payload is not None:
        await repository.revoke_session(payload["sid"], str(current_user.id))
    return AuthMessage(message="Signed out")


@router.post("/verification-email", response_model=AuthMessage)
async def resend_verification_email(
    request: Request,
    current_user: UserRead = Depends(get_account_user),
    repository: MongoAuthRepository = Depends(get_auth_repository),
):
    await enforce_rate_limit(request, repository, "verification", str(current_user.id), limit=5, window_seconds=3600)
    document = await repository.find_user_by_id(str(current_user.id))
    if document is None:
        raise HTTPException(status_code=401, detail="Could not validate credentials")
    if document.get("email_verified"):
        raise HTTPException(status_code=409, detail="Email address is already verified")
    if not await _new_verification_email(document, repository):
        raise HTTPException(status_code=503, detail="Email delivery service is unavailable")
    return AuthMessage(message="Verification email sent", email_verified=False)


@router.post("/verify-email", response_model=AuthMessage)
async def verify_email(
    payload: OneTimeTokenRequest,
    request: Request,
    repository: MongoAuthRepository = Depends(get_auth_repository),
):
    await enforce_rate_limit(request, repository, "verify-email", payload.token, limit=10, window_seconds=3600)
    token = await repository.consume_one_time_token("email_verification", payload.token)
    if token is None:
        raise HTTPException(status_code=400, detail="Verification link is invalid or expired")
    if not await repository.update_user(token["user_id"], {"email_verified": True}):
        raise HTTPException(status_code=400, detail="Verification link is invalid or expired")
    return AuthMessage(message="Email address verified", email_verified=True)


@router.post("/forgot-password", response_model=AuthMessage, status_code=status.HTTP_202_ACCEPTED)
async def forgot_password(
    payload: EmailRequest,
    request: Request,
    repository: MongoAuthRepository = Depends(get_auth_repository),
):
    await enforce_rate_limit(request, repository, "password-recovery", str(payload.email), limit=5, window_seconds=3600)
    document = await repository.find_user_by_email(str(payload.email))
    if document and document.get("is_active", True):
        token = new_opaque_token()
        await repository.invalidate_one_time_tokens(str(document["_id"]), "password_reset")
        expiry = datetime.now(timezone.utc) + timedelta(minutes=settings.PASSWORD_RESET_EXPIRE_MINUTES)
        await repository.create_one_time_token(str(document["_id"]), "password_reset", token, expiry)
        try:
            await send_security_email(
                document["email"],
                "Reset your Solvanta password",
                f"Open this link in Solvanta to choose a new password. It expires in {settings.PASSWORD_RESET_EXPIRE_MINUTES} minutes.\n\n{action_link('reset-password', token)}",
            )
        except EmailDeliveryError:
            await repository.invalidate_one_time_tokens(str(document["_id"]), "password_reset")
    # Same message and status whether or not the account exists or SMTP accepted mail.
    return AuthMessage(message="If an account exists and delivery is available, recovery instructions will be sent.")


@router.post("/reset-password", response_model=AuthMessage)
async def reset_password(
    payload: PasswordResetRequest,
    repository: MongoAuthRepository = Depends(get_auth_repository),
):
    token = await repository.consume_one_time_token("password_reset", payload.token)
    if token is None:
        raise HTTPException(status_code=400, detail="Password reset link is invalid or expired")
    await repository.update_user(token["user_id"], {"password_hash": hash_password(payload.new_password)})
    await repository.invalidate_one_time_tokens(token["user_id"], "password_reset")
    await repository.revoke_user_sessions(token["user_id"])
    return AuthMessage(message="Password updated. Sign in using your new password.")


@router.post("/google", response_model=Token)
async def google_sign_in(
    payload: GoogleTokenRequest,
    request: Request,
    db: AsyncSession | None = Depends(legacy_account_db),
    repository: MongoAuthRepository = Depends(get_auth_repository),
):
    await enforce_rate_limit(request, repository, "google-login", "google", limit=20, window_seconds=900)
    if not settings.GOOGLE_OAUTH_CLIENT_ID:
        raise HTTPException(status_code=503, detail="Google sign-in is not configured")
    try:
        claims = await verify_google_id_token(payload.id_token)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail="Google sign-in is not configured") from exc
    except GoogleTokenError as exc:
        raise HTTPException(status_code=401, detail="Google identity token is invalid") from exc

    email = str(claims["email"]).strip().casefold()
    now = datetime.now(timezone.utc)
    document = await repository.find_user_by_email(email)
    if document is None:
        user_id = str(uuid4())
        document = {
            "_id": user_id,
            "email": email,
            "email_normalized": email,
            "password_hash": None,
            "full_name": str(claims.get("name") or email.split("@", 1)[0])[:255],
            "role": UserRole.CUSTOMER.value,
            "organization_id": None,
            "is_active": True,
            "is_superuser": False,
            "email_verified": True,
            "provider": "google",
            "providers": ["google"],
            "google_sub": claims["sub"],
            "created_at": now,
            "updated_at": now,
            "last_login_at": None,
        }
        try:
            await repository.create_user(document)
        except DuplicateKeyError:
            document = await repository.find_user_by_email(email)
            if document is None:
                raise HTTPException(status_code=503, detail="Authentication service is temporarily unavailable")
    else:
        google_sub = document.get("google_sub")
        if google_sub and google_sub != claims["sub"]:
            raise HTTPException(status_code=409, detail="Google account does not match this email address")
        changes = {"google_sub": claims["sub"], "email_verified": True}
        providers = set(document.get("providers", [document.get("provider", "password")]))
        providers.add("google")
        changes["providers"] = sorted(providers)
        await repository.update_user(str(document["_id"]), changes)
        document.update(changes)
    return await _token_response(document, db, repository)

@router.get("/me", response_model=UserRead)
async def get_current_user_profile(current_user: UserRead = Depends(get_account_user)):
    return current_user

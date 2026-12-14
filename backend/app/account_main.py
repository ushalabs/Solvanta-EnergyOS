"""MongoDB-backed account service for the mobile app."""
from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pymongo.errors import PyMongoError

from .api.v1.endpoints.auth import router
from .api.v1.endpoints import roof_vision
from .auth.mongo import mongo_auth_store
from .core.config import settings
from .schemas.system import HealthResponse


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await mongo_auth_store.connect()
    try:
        yield
    finally:
        await mongo_auth_store.close()


app = FastAPI(title="Solvanta Account API", version=settings.VERSION, lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS if settings.BACKEND_ENV == "production" else ["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(router, prefix=f"{settings.API_V1_PREFIX}/auth", tags=["Authentication"])
app.include_router(roof_vision.router, prefix=f"{settings.API_V1_PREFIX}/roof-vision", tags=["Roof vision"])


@app.get("/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    return HealthResponse(
        status="ok", version=settings.VERSION, environment=settings.BACKEND_ENV,
        timestamp=datetime.now(timezone.utc),
    )


@app.get("/ready")
async def ready():
    try:
        await mongo_auth_store.ping()
    except (PyMongoError, RuntimeError) as exc:
        raise HTTPException(503, "Account database is unavailable") from exc
    return {"ready": True, "database": "connected"}

import asyncio
import os
import pytest
from httpx import AsyncClient
from alembic.config import Config
from alembic import command
from scripts.seed_demo_data import seed
from app.db.session import engine
from app.core.config import settings
from app.auth.mongo import mongo_auth_store

@pytest.mark.asyncio
async def test_alembic_migrations_downgrade_and_upgrade(async_client: AsyncClient):
    """Validates that Alembic migrations run cleanly down to base and back up to head on the isolated test DB."""
    # Safety guardrail check
    settings.assert_test_database_isolated()

    backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    alembic_ini_path = os.path.join(backend_dir, "alembic.ini")
    
    cfg = Config(alembic_ini_path)
    cfg.set_main_option("script_location", os.path.join(backend_dir, "alembic"))
    cfg.set_main_option("sqlalchemy.url", settings.DATABASE_URL)

    # Execute in a separate thread so Alembic's internal asyncio.run() has a clean thread loop
    await asyncio.to_thread(command.downgrade, cfg, "base")
    await asyncio.to_thread(command.upgrade, cfg, "head")

    # Invalidate connection pool so asyncpg prepared statement caches match new table OIDs
    await engine.dispose()

    # PostgreSQL downgrade deletes the seeded identities. Clear their isolated
    # MongoDB projections too, so the next login can import the newly seeded IDs.
    if settings.BACKEND_ENV != "test" or not settings.MONGODB_DATABASE.endswith(("_test", "_test_db")):
        raise RuntimeError("Refusing to reset MongoDB outside a dedicated test database")
    await mongo_auth_store.connect()
    if mongo_auth_store.database.name != settings.MONGODB_DATABASE:
        raise RuntimeError("MongoDB test database does not match the configured test database")
    await mongo_auth_store.client.drop_database(settings.MONGODB_DATABASE)
    await mongo_auth_store.close()
    await mongo_auth_store.connect()

    # Re-seed baseline data and verify the seeded legacy identity projects into
    # MongoDB with the recreated PostgreSQL user ID.
    await seed()
    response = await async_client.post(
        "/api/v1/auth/login",
        data={"username": "demo@solvanta.energy", "password": "Solvanta2026!"},
    )
    assert response.status_code == 200, response.text
    token = response.json()
    assert token["user"]["email"] == "demo@solvanta.energy"
    assert token["user"]["role"] == "engineer"
    profile = await async_client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {token['access_token']}"},
    )
    assert profile.status_code == 200
    assert profile.json()["id"] == token["user"]["id"]

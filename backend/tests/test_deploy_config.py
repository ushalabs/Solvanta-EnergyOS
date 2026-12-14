"""Settings accept the database URLs that hosting providers hand out."""
from app.core.config import Settings, normalize_database_url
from app.account_main import app as account_app


def test_plain_postgres_urls_use_the_asyncpg_driver():
    assert normalize_database_url("postgresql://u:p@dpg-abc/solvanta_db") == "postgresql+asyncpg://u:p@dpg-abc/solvanta_db"
    assert normalize_database_url("postgres://u:p@host:5432/db") == "postgresql+asyncpg://u:p@host:5432/db"
    assert normalize_database_url("postgresql+asyncpg://u:p@host/db") == "postgresql+asyncpg://u:p@host/db"


def test_libpq_sslmode_becomes_asyncpg_ssl():
    assert normalize_database_url("postgresql://u:p@host/db?sslmode=require") == "postgresql+asyncpg://u:p@host/db?ssl=require"


def test_production_settings_load_with_a_render_database_url():
    s = Settings(
        _env_file=None,
        BACKEND_ENV="production",
        SECRET_KEY="k" * 44,
        JWT_SECRET_KEY="j" * 44,
        MONGODB_URL="mongodb+srv://solvanta:secret@cluster0.example.mongodb.net/?retryWrites=true",
        POSTGRES_DB="solvanta_db",
        DATABASE_URL="postgresql://solvanta:pw@dpg-abc-a/solvanta_db",
        SMTP_USERNAME="apikey",
        SMTP_USE_TLS=True,
    )
    assert s.DATABASE_URL == "postgresql+asyncpg://solvanta:pw@dpg-abc-a/solvanta_db"


def test_account_service_only_exposes_auth_health_and_roof_detection_routes():
    assert account_app.openapi()["paths"].keys() >= {
        "/health", "/ready", "/api/v1/auth/login", "/api/v1/auth/refresh", "/api/v1/auth/me",
        "/api/v1/roof-vision/analyze",
    }
    # Roof detection is the one non-account route: photo AR in the app calls it, guests included.
    assert all(
        path in {"/health", "/ready", "/api/v1/roof-vision/analyze"} or path.startswith("/api/v1/auth/")
        for path in account_app.openapi()["paths"]
    )

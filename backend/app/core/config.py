import os
from typing import List
from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

INSECURE_DEV_SECRET = "solvanta-local-dev-insecure-secret-key-change-in-production-32chars"

def normalize_database_url(url: str) -> str:
    """Accept the plain PostgreSQL URLs that hosts such as Render and Neon hand out.

    The app connects through SQLAlchemy's asyncpg driver, which needs the postgresql+asyncpg scheme
    and takes ssl= where libpq URLs say sslmode=.
    """
    for prefix in ("postgres://", "postgresql://"):
        if url.startswith(prefix):
            url = "postgresql+asyncpg://" + url[len(prefix):]
            break
    return url.replace("sslmode=", "ssl=")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore"
    )

    PROJECT_NAME: str = "Solvanta Resilience Digital Twin"
    VERSION: str = "1.0.0"
    API_V1_PREFIX: str = "/api/v1"
    BACKEND_ENV: str = "development"
    WEATHERAPI_KEY: SecretStr | None = None

    # Security & Auth
    SECRET_KEY: str = INSECURE_DEV_SECRET
    JWT_SECRET_KEY: str = INSECURE_DEV_SECRET
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = Field(default=15, ge=1, le=1440)
    REFRESH_TOKEN_EXPIRE_DAYS: int = Field(default=30, ge=1, le=365)

    # Authentication identities and sessions are authoritative in MongoDB.
    MONGODB_URL: str = "mongodb://solvanta_mongo:solvanta_mongo_dev_password@localhost:27017/?authSource=admin"
    MONGODB_DATABASE: str = "solvanta_auth"
    MONGODB_MIN_POOL_SIZE: int = Field(default=1, ge=0)
    MONGODB_MAX_POOL_SIZE: int = Field(default=20, ge=1)
    GOOGLE_OAUTH_CLIENT_ID: str = ""
    # Roof detection in photos (photo AR). Empty turns the feature off; the app falls back to manual marking.
    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-3.5-flash-lite"
    SMTP_HOST: str = "localhost"
    SMTP_PORT: int = 1025
    SMTP_USERNAME: str = ""
    SMTP_PASSWORD: SecretStr | None = None
    SMTP_FROM_EMAIL: str = "noreply@solvanta.local"
    SMTP_USE_TLS: bool = False
    EMAIL_VERIFICATION_EXPIRE_HOURS: int = Field(default=24, ge=1, le=168)
    PASSWORD_RESET_EXPIRE_MINUTES: int = Field(default=30, ge=5, le=120)
    AUTH_DEEP_LINK_SCHEME: str = "solvanta"

    # Database
    POSTGRES_USER: str = "solvanta_user"
    POSTGRES_PASSWORD: str = "solvanta_dev_password"
    POSTGRES_HOST: str = "localhost"
    POSTGRES_PORT: int = 5432
    POSTGRES_DB: str = "solvanta_db"
    DATABASE_URL: str = "postgresql+asyncpg://solvanta_user:solvanta_dev_password@localhost:5432/solvanta_db"
    TEST_DATABASE_URL: str | None = None

    # CORS Origins (Allowing local Expo, web preview, and emulator)
    CORS_ORIGINS: List[str] = [
        "http://localhost:8081",
        "http://localhost:8082",
        "http://127.0.0.1:8081",
        "http://10.0.2.2:8081",
        "http://10.0.2.2:8000",
        "exp://localhost:8081",
    ]

    @model_validator(mode="after")
    def validate_environment_and_security(self) -> "Settings":
        self.DATABASE_URL = normalize_database_url(self.DATABASE_URL)
        if self.BACKEND_ENV == "production":
            if self.SECRET_KEY == INSECURE_DEV_SECRET or "insecure" in self.SECRET_KEY.lower():
                raise ValueError("Insecure default SECRET_KEY is strictly forbidden in production environment.")
            if len(self.SECRET_KEY) < 32:
                raise ValueError("Production SECRET_KEY must be at least 32 characters long.")
            if self.JWT_SECRET_KEY == INSECURE_DEV_SECRET or "insecure" in self.JWT_SECRET_KEY.lower():
                raise ValueError("Insecure default JWT_SECRET_KEY is strictly forbidden in production environment.")
            if len(self.JWT_SECRET_KEY) < 32:
                raise ValueError("Production JWT_SECRET_KEY must be at least 32 characters long.")
            if self.ACCESS_TOKEN_EXPIRE_MINUTES > 30:
                raise ValueError("Production access tokens must expire within 30 minutes.")
            if not self.MONGODB_URL or "localhost" in self.MONGODB_URL or "dev_password" in self.MONGODB_URL:
                raise ValueError("Production MongoDB configuration must use an explicit secure connection string.")
            if self.SMTP_USERNAME and not self.SMTP_USE_TLS:
                raise ValueError("SMTP_USE_TLS must be enabled when SMTP authentication is configured in production.")
        elif self.BACKEND_ENV == "test":
            # If TEST_DATABASE_URL is explicitly set, prioritize it
            if self.TEST_DATABASE_URL:
                self.DATABASE_URL = self.TEST_DATABASE_URL
            elif self.POSTGRES_DB == "solvanta_db" and "solvanta_test_db" not in self.DATABASE_URL:
                self.POSTGRES_DB = "solvanta_test_db"
                self.DATABASE_URL = f"postgresql+asyncpg://{self.POSTGRES_USER}:{self.POSTGRES_PASSWORD}@{self.POSTGRES_HOST}:{self.POSTGRES_PORT}/solvanta_test_db"
            self.MONGODB_DATABASE = "solvanta_auth_test_db"
        if self.MONGODB_MIN_POOL_SIZE > self.MONGODB_MAX_POOL_SIZE:
            raise ValueError("MONGODB_MIN_POOL_SIZE cannot exceed MONGODB_MAX_POOL_SIZE.")
        return self

    def assert_test_database_isolated(self, url_override: str | None = None) -> None:
        """Enforces guardrail: tests and destructive migrations must NEVER run against
        development or production databases.
        
        Requires:
        1. BACKEND_ENV == 'test'
        2. DATABASE_URL parsed using SQLAlchemy make_url()
        3. Parsed database name must equal the configured POSTGRES_DB
        4. Parsed database name must equal the dedicated test database name ('solvanta_test_db' or end with '_test'/'_test_db'),
           and not merely contain 'test' elsewhere (e.g. in username, host, or password).
        """
        from sqlalchemy.engine import make_url

        if self.BACKEND_ENV != "test":
            raise RuntimeError(
                f"FATAL SAFETY GUARDRAIL: BACKEND_ENV must be 'test' to run tests or test migrations, "
                f"got '{self.BACKEND_ENV}'."
            )

        raw_url = url_override or self.DATABASE_URL
        try:
            parsed = make_url(raw_url)
        except Exception as e:
            raise RuntimeError(
                f"FATAL SAFETY GUARDRAIL: DATABASE_URL could not be parsed via make_url(): {e}"
            )

        parsed_db = parsed.database
        if not parsed_db:
            raise RuntimeError(
                f"FATAL SAFETY GUARDRAIL: Parsed database name is empty from DATABASE_URL '{raw_url}'."
            )

        # Reject mismatched POSTGRES_DB / DATABASE_URL settings
        if self.POSTGRES_DB != parsed_db:
            raise RuntimeError(
                f"FATAL SAFETY GUARDRAIL: Mismatched database configuration! "
                f"POSTGRES_DB is '{self.POSTGRES_DB}' but DATABASE_URL targets '{parsed_db}'. "
                "Both settings must match exactly before migrations or tests can execute."
            )
        if parsed.host not in {"localhost", "127.0.0.1", "::1"} or self.POSTGRES_HOST not in {"localhost", "127.0.0.1", "::1"}:
            raise RuntimeError("FATAL SAFETY GUARDRAIL: Tests may connect only to local PostgreSQL databases.")

        # Require parsed database name to equal dedicated test database name
        expected_test_dbs = {"solvanta_test_db"}
        if parsed_db not in expected_test_dbs and not (parsed_db.endswith("_test") or parsed_db.endswith("_test_db")):
            raise RuntimeError(
                f"FATAL SAFETY GUARDRAIL: Refusing to run tests or migrations against non-test database: '{parsed_db}'. "
                f"The parsed database name must equal the dedicated test database name ('solvanta_test_db') "
                f"or end with '_test'/'_test_db'. It is forbidden to target '{parsed_db}'."
            )

settings = Settings()

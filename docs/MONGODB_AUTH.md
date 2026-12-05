# Solvanta account authentication

Email/password and Google account credentials are verified by FastAPI and stored in MongoDB. PostgreSQL remains the relational identity projection for existing organizations and energy APIs. The mobile app stores native tokens with Expo SecureStore; web uses page-session `sessionStorage`, which is cleared when the browser tab closes and remains exposed to same-origin script execution. Guest mode is local-only and works offline.

## Local development

1. Copy the root `.env.example` to `.env` for local use. Change example passwords and `JWT_SECRET_KEY` before deploying. Do not commit `.env`.
2. Start the supporting databases and local email inbox:

   ```sh
   docker compose up -d db mongodb mailpit
   ```

   MongoDB persists in `mongodata`; PostgreSQL continues to persist application relationships and records in `pgdata`. Mailpit accepts SMTP on `localhost:1025` and shows messages at [http://localhost:8025](http://localhost:8025).
3. Install backend requirements and apply the repository's PostgreSQL migrations, then start FastAPI:

   ```sh
   cd backend
   python -m pip install -r requirements.txt
   alembic upgrade head
   python -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
   ```

   MongoDB indexes and connection are initialized by the FastAPI lifespan. `MONGODB_URL` must use the Mongo service hostname `mongodb` inside Docker or `localhost` from a host process. The initial PostgreSQL migration creates the `userrole` enum once and runs from an empty database.
4. Install and run the mobile app:

   ```sh
   cd mobile
   npm ci
   npx expo start --dev-client
   ```

   `EXPO_PUBLIC_API_BASE_URL` may be left blank to derive the Expo LAN host at port 8000. Set it to the reachable HTTPS API origin for deployed builds. The mobile app needs a development build for native Google Sign-In; guest and email login do not depend on Google configuration.

## Configuration

The root `.env.example` includes MongoDB, JWT, Google OAuth, SMTP, PostgreSQL and existing n8n settings. Configure `GOOGLE_OAUTH_CLIENT_ID` to the Google OAuth Web client ID that is also used by `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`. The backend verifies the Google ID token, including signature, issuer, expiry and audience. Google sign-in is optional; email/password continues to work if the OAuth ID is not configured.

SMTP values point to Mailpit in local development. For deployment, use a trusted SMTP service, secret-managed credentials, a stable HTTPS API host, and an app link scheme configured for the release. Verification and reset tokens are one-time, expire, and are stored only as hashes. API access tokens expire in 15 minutes; rotating refresh sessions expire after 30 days and are revocable.

## Legacy accounts and local data

Firebase client configuration never contained users' passwords or a user export. No Firebase accounts are represented as migrated. Former Firebase users must register again or use the account recovery procedure provided by the service operator. Existing PostgreSQL user and organization rows remain in place as compatibility records; production authentication does not accept PostgreSQL password hashes. No automatic or destructive database migration is run by the application.

Changing or signing out of guest mode does not erase its local identity or SQLite records. Firebase Android service configuration is no longer required; existing ignored local files are left untouched. Native Google login uses the OAuth client ID and FastAPI verification.

## PostgreSQL migration verification

The initial Alembic migration previously created `userrole` explicitly using generic `sa.Enum`, then PostgreSQL created the same type again while creating the `users.role` column. It now defines one shared `postgresql.ENUM` with `create_type=False`, creates it explicitly once with `checkfirst=True`, uses it for the column, and drops the users table before explicitly dropping the enum during downgrade. The revision ID, parent revision, labels, and resulting schema are unchanged.

Migration verification used a fresh disposable PostgreSQL 16 container and a database named `solvanta_test_db` with no persistent volume. With `BACKEND_ENV=test`, `POSTGRES_DB=solvanta_test_db`, and a local `DATABASE_URL` targeting that database, the commands were:

```sh
python -m alembic upgrade head
python -m alembic upgrade head
python -m alembic downgrade base
python -m alembic upgrade head
```

All four commands succeeded. PostgreSQL catalog queries confirmed exactly one `userrole` enum with labels `ADMIN, ENGINEER, CUSTOMER, TECHNICIAN`, `users.role` has PostgreSQL type `userrole`, the users/organizations/buildings tables and organization foreign key exist, and `alembic_version` is `14_telemetry` (head).

The migration and authentication-specific tests passed together (`python -m pytest -q tests/test_migrations.py tests/test_auth.py`: 7 passed). The full backend suite was run on fresh disposable PostgreSQL and MongoDB test containers and reported 140 passed, 15 failed. One existing isolation-guardrail assertion expects a database-name substring even though the guard rejects the non-local host first. The other failures are energy API tests that cannot obtain the seeded demo account's access token after the suite's migration downgrade/reseed leaves its MongoDB identity projection out of sync. The migration test itself completes successfully; these suite issues are outside the enum migration change.

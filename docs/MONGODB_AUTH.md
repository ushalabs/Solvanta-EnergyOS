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

   MongoDB indexes and connection are initialized by the FastAPI lifespan. `MONGODB_URL` must use the Mongo service hostname `mongodb` inside Docker or `localhost` from a host process. The current inherited first PostgreSQL Alembic revision has a duplicate enum creation on a brand-new database; until that existing migration is corrected outside this auth change, initialize PostgreSQL using the team's established database setup before applying later revisions.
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

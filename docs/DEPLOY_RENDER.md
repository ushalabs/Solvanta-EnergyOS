# Deploying the account API on Render

The mobile app keeps all building and energy data on the phone. The server is only needed for accounts:
sign up, sign in, email verification, password reset and Google sign-in. The Render Blueprint starts
`app.account_main:app`, which uses MongoDB Atlas for accounts, sessions, verification and recovery.
The full API in `app.main:app` still serves legacy energy and organization workflows with PostgreSQL.

## 1. MongoDB Atlas (accounts and sessions)

1. Create a free **M0** cluster at <https://cloud.mongodb.com>.
2. **Database Access**: add a database user with a generated password.
3. **Network Access**: add `0.0.0.0/0`. Render's free tier has no fixed outgoing address.
4. **Connect → Drivers**: copy the `mongodb+srv://...` string and put the user's password in it.

## 2. Brevo (verification and reset emails)

1. Create a free account at <https://www.brevo.com> (300 emails a day).
2. **Senders, Domains & Dedicated IPs → Senders**: add and verify the address emails will come from.
3. **SMTP & API → SMTP**: generate an SMTP key. Note the SMTP login shown there (it ends in `@smtp-brevo.com`).

Without this step the API still works, but no verification or reset emails are sent.

## 3. Render

1. At <https://dashboard.render.com>: **New → Blueprint**, connect GitHub, pick this repository.
2. Render reads `render.yaml` and asks for the values marked `sync: false`:

   | Variable | Value |
   |---|---|
   | `MONGODB_URL` | the Atlas `mongodb+srv://...` string |
   | `SMTP_USERNAME` | Brevo SMTP login |
   | `SMTP_PASSWORD` | Brevo SMTP key |
   | `SMTP_FROM_EMAIL` | the verified sender address |
   | `GOOGLE_OAUTH_CLIENT_ID` | leave blank unless Google sign-in is set up |
   | `GEMINI_API_KEY` | your Gemini API key from Google AI Studio, for roof detection in AR on a photo. Leave blank to turn it off: users then mark the roof themselves |

3. **Apply**. Render creates the `solvanta-api` web service, generates the secret keys and starts the API.
4. When the deploy is live, check `https://<your-service>.onrender.com/ready`. It should return
   `{"ready":true,"database":"connected"}`. Check sign-in, session refresh and password reset using a test account.

### Updating an existing deployment

Keep the existing service URL, `MONGODB_URL`, `MONGODB_DATABASE` and `JWT_SECRET_KEY` to preserve users
and sessions. Deploy the account entry point to the existing service. Back up any PostgreSQL legacy
projects and check for integrations still using the old energy endpoints before retiring their database.
Existing organization IDs still appear in account profiles. Creating a new organization is a legacy API operation.

## 4. Build the app against it

The address is compiled into the APK, so build with it set:

```powershell
$env:EXPO_PUBLIC_API_BASE_URL = "https://<your-service>.onrender.com"
```

Release builds have no fallback address and hide guest mode, so without this value nobody can sign in.

## Free-tier limits

- The web service sleeps after 15 minutes without traffic. The first request after that takes up to
  a minute. Interactive sign-in waits up to 60 seconds and background account checks wait up to 10 seconds.

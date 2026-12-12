# Alternating Care (FastAPI + Vite)

Standalone version of the Alternating Care app and its platform shell (lobby, friends, wall,
settings). It replaces `app/alternating-care`, `app/(care)`, `app/api/care`,
`app/api/alternating-care` and `app/api/platform` in the Next.js app; until the cutover both run
against the same `care` schema.

```
care/
  api/     FastAPI backend (uv, ruff, pytest) – same /api paths and JSON as the Next.js API
  web/     Vite + React SPA – the former components/alternating-care + components/platform
  db/      Liquibase changelog of the care schema (service liquibase-care)
  parity/  Next.js ↔ FastAPI parity tests (see parity/README.md)
  Dockerfile  one image: FastAPI serving the built SPA
```

## Local development

### Docker (like production: FastAPI serving the built SPA)

```powershell
# repo root; builds care/Dockerfile, runs migrations (liquibase + liquibase-care), then the app
docker compose up --build care
# http://localhost:8080 (CARE_PORT to change)
```

Locally `CARE_AUTH_MODE=dev`: every request acts as `CARE_DEV_USER_ID` or, if unset, the oldest
`care.users` account. Rebuild the image after code changes. For the real Entra login set
`CARE_AUTH_MODE=oidc` and the `ENTRA_CARE_*` variables in the root `.env`.

### Without Docker (hot reload)

Requires the docker compose `db` with migrations applied (`npm run db:migrate` in the repo root).

Shortcut: `npm run dev` in the repo root or in `care/web` starts both (API on :8000, SPA on
http://localhost:5173/alternating-care) with dev auth and `POSTGRES_*` from the root `.env.local`/`.env`.
Manually:
```powershell
# API on :8000. "dev" auth: every request acts as CARE_DEV_USER_ID or the oldest care.users row.
cd care/api
python -m uv sync
$env:CARE_AUTH_MODE = "dev"
$env:POSTGRES_PASSWORD = "CbLocal2026!"
python -m uv run uvicorn app.main:app --reload --port 8000

# SPA only on :5173, proxying /api and /auth to the API (CARE_API_URL, default :8000).
cd care/web
npm ci
npm run dev:web
```

To try the real Entra login locally, set `CARE_AUTH_MODE=oidc`, the `ENTRA_CARE_*` variables and
`CARE_PUBLIC_URL=http://localhost:5173` (see `api/.env.example`).

## Checks

```powershell
cd care/api; python -m uv run ruff check app tests; python -m uv run pytest -q
cd care/web; npx tsc --noEmit; npx vite build
node --test tests/app-boundaries.test.mjs   # repo root: care/web/src imports nothing outside itself
```

Parity tests (all routes, reads and writes) are described in `parity/README.md`.

## Authentication

Microsoft Entra External ID (`climberbookid.ciamlogin.com`) with FastAPI as backend-for-frontend:
`/auth/login` → Entra → `/auth/callback` sets an httpOnly, signed `care_session` cookie with the
care user id; tokens never reach the browser. Accounts are matched by the immutable `oid`
(`care.users.entra_oid`). The first sign-in links an existing account with the same e-mail once;
unknown accounts are refused unless `CARE_ALLOW_SIGNUP=true`.

## Cutover checklist (not done yet)

1. **Entra (tenant climberbookid):** register a web app `alternating-care` with redirect URIs
   `https://<care-host>/auth/callback` (and `http://localhost:5173/auth/callback`), front-channel
   logout `https://<care-host>/login`, a client secret; user flow *sign-in only* (no self-service
   sign-up), e-mail OTP / MFA; add the app to the user flow.
2. **Database:** create an Entra principal for the new app's managed identity and grant it only
   `care_app` (`select * from pgaadauth_create_principal('<identity-name>', false, false);`
   `grant care_app to "<identity-name>";`), then apply `care-001` with `liquibase-care update`.
3. **Azure:** web app on the existing plan with image `acrgmarcinek.azurecr.io/alternating-care:<v>`
   (`docker build -f care/Dockerfile -t alternating-care .`), `AcrPull` for its identity, settings:
   `CARE_PUBLIC_URL`, `CARE_SESSION_SECRET` (random, Key Vault), `ENTRA_CARE_OPENID_CONFIGURATION_URL`,
   `ENTRA_CARE_CLIENT_ID`, `ENTRA_CARE_CLIENT_SECRET`, `POSTGRES_HOST/DB/USER`,
   `POSTGRES_AUTH_MODE=entra`, `POSTGRES_SSLMODE=require`; subdomain + managed certificate.
4. **Next.js:** redirect `/alternating-care/*`, `/settings` and the lobby `/` to the care host
   (`/` → `/trening`), delete the care/platform routes and components, `ensureCareUser`
   (`lib/server/care-actor.ts`), and `revoke care_app from climberbook_app`.
5. Rollback until step 4: point users back to the Next.js routes; both apps use the same schema.

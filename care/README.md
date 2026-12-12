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

## Production

| | |
|---|---|
| App Service | `alternatingcare` (rg `rm_gmarcinek`, plan `plan-climberbook`), https://alternatingcare.azurewebsites.net |
| Image | `acrgmarcinek.azurecr.io/alternatingcare:<semver>`, pulled with the app's managed identity (`AcrPull`) |
| Secrets | Key Vault `kv-alternatingcare` (RBAC): `care-session-secret`, `entra-care-client-secret` (expires 2028-12), referenced from app settings |
| Database | `climberbook` flexible server, schema `care`; the app's managed identity logs in as Entra role `alternatingcare` (member of `care_app` only) |
| Entra | tenant `climberbookid`, app registration `alternatingcare` (client id `3880d00f-06e9-42b5-8ee6-5ea7ff337932`), user flow `alternatingcare-signin` (e-mail code; Google once configured; sign-up open) |
| App roles | `alternatingCareUser`, `alternatingCareCognitiveServicesUser` (for upcoming AI features); assign in Enterprise applications → alternatingcare → Users and groups |

### Who can get in

Anyone can create an Entra account in the user flow, but the app only lets in e-mails present in
`care.users` (`CARE_ALLOW_SIGNUP=false`; others land on `/login?error=not-invited`). New people
are invited in the app: **Ludzie → Zaproś opiekuna → Nie ma jeszcze konta?** (`POST
/api/platform/invitations`) adds the e-mail to `care.users` (`invited_by`, `invited_at`) and sends a
friend request; the inviter shares the login link. The first sign-in with that e-mail (code or
Google) claims the account and stores its `oid`; later sign-ins match only by `oid`.

### Google sign-in (one-time setup)

1. Google Cloud Console → APIs & Services → Credentials → OAuth client (Web) → Authorized redirect URIs:
   `https://login.microsoftonline.com`,
   `https://login.microsoftonline.com/te/9c6c01db-8d47-43f9-9d0c-35c3b09cf3ca/oauth2/authresp`,
   `https://login.microsoftonline.com/te/climberbookid.onmicrosoft.com/oauth2/authresp`,
   `https://9c6c01db-8d47-43f9-9d0c-35c3b09cf3ca.ciamlogin.com/9c6c01db-8d47-43f9-9d0c-35c3b09cf3ca/federation/oidc/accounts.google.com`,
   `https://9c6c01db-8d47-43f9-9d0c-35c3b09cf3ca.ciamlogin.com/climberbookid.onmicrosoft.com/federation/oidc/accounts.google.com`,
   `https://climberbookid.ciamlogin.com/9c6c01db-8d47-43f9-9d0c-35c3b09cf3ca/federation/oauth2`,
   `https://climberbookid.ciamlogin.com/climberbookid.onmicrosoft.com/federation/oauth2`.
2. Entra admin center (tenant climberbookid) → External Identities → All identity providers →
   Google → client id + secret.
3. User flows → `alternatingcare-signin` → Identity providers → tick Google → Save.

### Deploy

```powershell
# image built in ACR (no local Docker needed); bump the version
az acr build -r acrgmarcinek -t alternatingcare:<version> -f care/Dockerfile .
az webapp config container set -g rm_gmarcinek -n alternatingcare --container-image-name acrgmarcinek.azurecr.io/alternatingcare:<version>
# care migrations (temporary firewall rule for your IP, removed afterwards)
docker compose --env-file .env.azure run --no-deps --rm liquibase-care update
```

Checks: `/api/health`, `/api/db/health`, `/auth/login` redirects to `climberbookid.ciamlogin.com`.

## Cutover checklist

Done (2026-12): Entra app + sign-in-only flow + app roles, DB principal `alternatingcare` with
`care_app`, `care-001`, web app + Key Vault, and Next.js 0.2.87 which only redirects
(`/` → `/trening`, `/alternating-care/*` and `/settings` → this app), holds no care/platform code
any more, and whose `climberbook_app` role no longer has `care_app`.

Rollback: redeploy Next.js `0.2.86` and `grant care_app to climberbook_app` (both apps share the
`care` schema until S4 moves it to its own database).

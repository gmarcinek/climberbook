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
| Entra | tenant `climberbookid`, app registration `alternatingcare` (client id `3880d00f-06e9-42b5-8ee6-5ea7ff337932`), user flow `alternatingcare-signin` (e-mail OTP, no self-service sign-up) |
| App roles | `alternatingCareUser`, `alternatingCareCognitiveServicesUser` (for upcoming AI features); assign in Enterprise applications → alternatingcare → Users and groups |

New users: create the customer account in the tenant (or let them sign up through another flow), then
add their e-mail to `care.users`; the first Entra sign-in links the account by e-mail and stores its `oid`.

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

1. ~~Entra app registration, sign-in-only user flow, app roles.~~ Done.
2. ~~Database principal `alternatingcare` with `care_app`, `care-001` applied.~~ Done.
3. ~~Web app, Key Vault, settings, image `alternatingcare:0.1.0`.~~ Done.
4. **Next.js (after a successful real sign-in):** redirect `/alternating-care/*`, `/settings` and the
   lobby `/` to the care host (`/` → `/trening`), delete the care/platform routes and components,
   `ensureCareUser` (`lib/server/care-actor.ts`), and `revoke care_app from climberbook_app`.
5. Rollback until step 4: point users back to the Next.js routes; both apps use the same schema.

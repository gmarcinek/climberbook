# Parity tests (Next.js → FastAPI)

> **Historical.** The Next.js care route handlers were removed after the cutover (Next.js 0.2.87).
> To capture new golden files, run `capture.mts` from a checkout of commit `3a1dbe69` (last one with
> `app/api/care`); `test_parity.py` keeps working against existing `.golden` files.

Each file in `sequences/` is a list of HTTP steps. `capture.mts` runs them against the **Next.js**
route handlers and stores the responses in `.golden/` (git-ignored: it contains real data);
`care/api/tests/test_parity.py` runs the same steps against **FastAPI** and compares.

Both sides must start from an identical copy of the local database, so reset it before each run:

```powershell
# from the repo root, with the docker compose "db" running
./care/parity/reset-db.ps1 care_parity_expenses
$env:POSTGRES_DB = "care_parity_expenses"; npx --yes tsx care/parity/capture.mts care/parity/sequences/expenses.json

./care/parity/reset-db.ps1 care_parity_expenses
cd care/api; $env:PARITY_DB = "care_parity_expenses"; python -m uv run pytest tests/test_parity.py -k expenses
```

## Step format

```json
{ "name": "create", "method": "POST", "path": "/api/care/expenses", "body": { "...": "..." } }
```

- `path` and string values in `body` may reference earlier responses: `{{create.expense.id}}`
  (step name, then a dotted path into its JSON; numeric segments index arrays). A string that is
  only a reference keeps the referenced value's type.
- `"nextOnly": true` / `"fastapiOnly": true` skip a side (e.g. routes needing a Next session).
- `"multipart": {"fields": {...}, "files": [{"field": "files", "path": "fixtures/x.jpg", "type": "image/jpeg"}]}`
  sends multipart/form-data instead of JSON (paths relative to `care/parity`).
- `"ignore": ["photos.0.imageUrl"]` drops dotted paths (`*` matches any array index or key) from
  both sides before comparing, for values that legitimately differ.

The signed-in user is the oldest row in `care.users`. New UUIDs and timestamps from the last 24 h are
normalised before comparing, so ids generated during the run do not have to match.

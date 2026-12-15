# Phase 6 hardening and verification

Phase 6 is a hardening/review phase, not a new business-feature phase. It preserves existing work and the deleted `README.md`. Do not commit, reset, clean, deploy, or reset the database as part of this phase.

## Local checks (Windows PowerShell)

```powershell
Set-Location C:\VyaparDesk\backend
\.venv\Scripts\python.exe manage.py check
\.venv\Scripts\ruff.exe check .
\.venv\Scripts\python.exe manage.py makemigrations --check --dry-run
\.venv\Scripts\python.exe -m pytest -q

Set-Location C:\VyaparDesk\frontend
npm run build
npm run lint
npm test -- --run
npm run test:e2e
```

The regular pytest configuration uses isolated in-memory SQLite. Playwright uses a separate temporary SQLite database and test accounts. Neither test suite uses development business records.

## PostgreSQL-only checks

Confirm the existing PostgreSQL service is running, then from `backend/` run:

```powershell
\.venv\Scripts\python.exe -m pytest -c pytest-postgres.ini apps\billing\tests\test_postgres_concurrency.py -v
```

These tests create a UUID-named temporary schema in the configured PostgreSQL database, migrate it, test concurrent number allocation/same-key replay/payment attempts, and drop only that schema. They need schema-create permission. SQLite skips the tests and is not evidence of PostgreSQL row-lock behavior.

## Database and migration handling

- Use `manage.py showmigrations --plan` and `manage.py migrate --plan` to inspect state and pending operations.
- Before applying any migration, create a verified backup using [backup-and-recovery.md](backup-and-recovery.md), inspect the migration, rehearse on a separate restored/staging database, and plan rollback.
- Do not use `flush`, database reset scripts, `--fake`, destructive migration operations, or broad cleanup commands without a separate explicit approval.
- Phase 6 added no models or migrations and did not apply migrations to the configured development database.

## Production configuration review

Use [production-readiness.md](production-readiness.md) for required variables, HTTPS/static serving, logging/monitoring, rollout, and unresolved release blockers. Run `manage.py check --deploy` only with production-style environment values supplied without printing secrets.

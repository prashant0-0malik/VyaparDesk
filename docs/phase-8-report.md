# Phase 8 report: release readiness and deployment planning

**Date:** 27 October 2026
**Decision:** **Not ready for controlled staging yet.** Local checks passed, but no staging infrastructure or operational controls have been configured or exercised. This is not a production-readiness certification.

## Starting state and safety

Initial `git status --short --untracked-files=all` showed the pre-existing `D README.md` plus extensive untracked project files under `.agents/`, `.codex/`, `.taste-skill/`, `backend/`, `frontend/`, and `docs/`, along with environment example, logs, and lockfiles. All were preserved. No tracked source edits were present. The README deletion remains untouched.

The local `.env` was never read or printed. `git check-ignore -v .env` confirmed it is ignored; `git ls-files --error-unmatch .env` confirmed it is not tracked. A bounded scan of frontend source and the production build found no server-secret/database URL identifiers or placeholder server configuration. No application code, tests, migrations, environment files, or README changed; documentation only was edited/added.

## Evidence and findings

- Django uses `AUTH_USER_MODEL = "accounts.User"`; accounts 0001 creates the custom user before billing migrations. Existing migration files: accounts 0001 and billing 0001–0006.
- Production settings require a strong non-placeholder key, explicit hosts, HTTPS CSRF origins, SSL redirect, and positive HSTS. Session cookie is HttpOnly/Lax and Secure when DEBUG=false; CSRF cookie is intentionally readable and Secure/Lax in production mode.
- SessionAuthentication, CSRF middleware, authenticated default API permissions, and owner/shop scoping for invoices, payments, reversals, dashboard, and exports are present and tested.
- Backend authoritative calculations use Decimal and documented paise half-up rounding. Tests cover precision, tax-exclusive/inclusive, discounts, GST categories/place of supply, numbering/idempotency, lifecycle, payment/reversal, dashboard, and CSV safeguards.
- Frontend uses relative `/api/`; Vite proxy is development-only. Production needs same-origin route configuration or code/config review for a split origin.
- `/health/` is liveness only, not database readiness.
- No production process manager, TLS/proxy/static-serving config, secret manager, logging/alerting, login rate limit, backup scheduler/storage, or deployment pipeline is present.
- No critical source vulnerability was confirmed; this is not proof of public-release safety.
- **High staging blockers:** configure/verify HTTPS and proxy trust, production secrets/hosts/origins, private least-privilege PostgreSQL access/TLS, process/static serving, DB readiness, login throttling, redacted logs/alerts, protected backups and failure alerts; rehearse migration/rollback. Obtain GST professional review before statutory use.
- **Medium/low:** Python dependencies are version ranges without committed lock/export; no live advisory/SBOM scan, penetration, load/failover or alert-delivery test. Keep HSTS subdomains and preload disabled pending domain-wide review; preload can be hard to reverse in browsers.

See [production-readiness.md](production-readiness.md) for the 20-area matrix and [deployment-architecture.md](deployment-architecture.md) for architecture options.

## PostgreSQL, backup and migration evidence

Phase 8 did not run PostgreSQL tests against the development DB. Phase 7 documents **2 PostgreSQL concurrency tests passed** against a separate temporary PostgreSQL 18 cluster; its schema teardown was confined to that cluster. Phase 7 also documents synthetic backup creation, archive listing, restore to another disposable DB, Django/data checks, and fresh migrations. These are prior local drill results, not automated or production backups.

This phase's read-only migration check found no model changes. Pytest used in-memory SQLite; Playwright used a unique temporary SQLite database and synthetic accounts. No migration was created/applied, no development DB query/write/reset/backup/restore occurred, and no PostgreSQL service change was made.

## Commands and actual results

| Command | Result |
|---|---|
| `git status --short --untracked-files=all`, `git diff --stat`, `git diff --check` | Completed; initial status preserved. |
| `git check-ignore -v .env`; `git ls-files --error-unmatch .env` | Passed: ignored and not tracked. |
| `.\.venv\Scripts\python.exe manage.py check --settings=config.settings_test` (backend) | Passed: no issues. |
| `.\.venv\Scripts\python.exe manage.py check --deploy` (backend local DEBUG config) | Exit 0 with 5 expected development warnings: HSTS unset, SSL redirect off, session/CSRF cookies not Secure, DEBUG true. Not a production pass. |
| Process-only synthetic production config (`DJANGO_SECRET_KEY` generated in memory with `RandomNumberGenerator`; DEBUG=false; allowed host and HTTPS origin set; SSL redirect=true; HSTS=3600; include-subdomains/preload=false), then `manage.py check --deploy` | Exit 0; W005 and W021 only. No generated secret printed or persisted. |
| `.\.venv\Scripts\ruff.exe check .` | Passed. |
| `.\.venv\Scripts\python.exe -m pytest -q` | 43 passed, 2 PostgreSQL-only skipped, 63.89 s. |
| `.\.venv\Scripts\python.exe manage.py makemigrations --check --dry-run --settings=config.settings_test` | Passed: no changes detected. |
| `.\.venv\Scripts\python.exe -m pip check` | Passed: no broken requirements. |
| Initial `npm test -- --maxWorkers=1` | Failed before tests because sandbox EPERM blocked Vitest temp-file rename outside workspace. |
| Vitest rerun with TEMP/TMP redirected under ignored node_modules | Passed: 3 files, 16 tests; temp folder preserved. The exact PowerShell commands are listed below. |
| `npm run lint`, `npm run build`, `npm ls --depth=0` | All passed; TypeScript/Vite production build succeeded. |
| Frontend source and `dist/` server-secret/config identifier scans | Passed: no matches for checked patterns; not a general scanner. |
| First `npm run test:e2e` | Port 8000 occupied. Read-only inspection identified Django runserver and project Vite on 5173; neither stopped. |
| E2E with `VYAPARDESK_E2E_BACKEND_PORT=18000`, `VYAPARDESK_E2E_FRONTEND_PORT=15173` | Passed: E2E TypeScript check and 4 Playwright tests in 45.1 s using isolated SQLite. Covered login, preview/draft/finalize, print, payments/reversal, cancellation/history/dashboard/CSV, settings save, CSRF denial, responsive widths. |
| PostgreSQL concurrency, backup/restore, fresh PostgreSQL migration | Not rerun this phase; prior Phase 7 evidence only. |
| Read-only GET existing localhost health and frontend | Both 200; existing servers left running. Alternate E2E ports released. |

Vitest workaround command (from `frontend/`):

```powershell
$tempDir = Join-Path (Get-Location) 'node_modules/.codex-vitest-temp'
New-Item -ItemType Directory -Force -Path $tempDir | Out-Null
$env:TEMP = (Resolve-Path $tempDir).Path
$env:TMP = $env:TEMP
npm test -- --maxWorkers=1
```

The production-style check generated a random temporary key in process memory, set `DJANGO_DEBUG=false`, `DJANGO_ALLOWED_HOSTS=staging.example.invalid`, `FRONTEND_ORIGIN=https://staging.example.invalid`, SSL redirect true, HSTS 3600, and HSTS include-subdomains/preload false; it ran `manage.py check --deploy` and removed the environment variables afterward. No secret value was displayed or persisted.
Playwright logs included expected 403 responses during anonymous/CSRF-denial tests. No secrets or real customer data are in this report.

## Files

Updated: `docs/production-readiness.md`, `docs/backup-and-recovery.md`, `docs/architecture.md`, `docs/database-design.md`, `docs/security-review.md`, `docs/phase-1-setup.md`, `docs/testing.md`.
Created: `docs/deployment-architecture.md`, `docs/deployment-runbook.md`, this report.

## Decisions and manual actions

1. Select hosting/provider, domain, region, budget and data-residency approach.
2. Approve backup retention and proposed RPO 24 hours / RTO 8 business hours; these are proposals, not requirements or achieved guarantees.
3. Assign database, restore, security-alert, and incident operators.
4. Obtain qualified GST review of document types, POS, rates/categories, and missing invoice particulars.
5. Configure/rehearse staging secrets, HTTPS/proxy, private PostgreSQL, process/static serving, throttling, monitoring/backups, and migration/rollback.
6. Run PostgreSQL concurrency tests only against an explicitly provisioned disposable test database; the fixture drops its test schema.

## Final Git status and confirmation

Final status retains `D README.md`, all pre-existing untracked application/configuration/log/skill/asset files, and updated/new docs as untracked. Nothing was staged or committed. No commit, push, deployment, paid provisioning, global Python change, PostgreSQL service change, development DB migration/reset, or destructive DB action occurred. The ignored `.env` was not read, displayed, logged, or copied.





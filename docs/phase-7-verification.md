# Phase 7: backup, recovery, and final billing reliability verification

**Verification date:** 26 October 2026  
**Scope:** Billing reliability review, one payment-status correction and regression test, backend/frontend verification, and isolated SQLite migration verification. No deployment or production-readiness claim is made.

## Repository and safety

- Worktree was inspected before edits. The pre-existing `README.md` deletion was present and remains untouched. Existing untracked application files, server logs, `.env`, lockfile, and migration files were preserved.
- `.env` is ignored by `.gitignore` and is not tracked. Its contents were not displayed. No credentials were added to source or this document.
- No commits, pushes, resets, cleans, deployments, migrations against an existing database, or destructive operations against existing/development data were performed. Fresh SQLite and PostgreSQL test databases used only synthetic/test data; the PostgreSQL test fixture dropped its temporary schema inside the isolated test database. No business data was reset or copied.
- The initial restricted-shell checks could not see PostgreSQL or the occupied web ports. An elevated, read-only check confirmed the existing `postgresql-x64-18` service was already running and port 5432 accepted connections. No service configuration was changed. The configured app role can create schemas in its database but cannot create databases.

## Backup, restore, and fresh database

| Check | Result |
| --- | --- |
| Create PostgreSQL backup | **Passed** for synthetic test data only. PostgreSQL 18 `pg_dump --format=custom` created a 71,807-byte archive in `%TEMP%`; SHA-256: `ED031E0ECA86D1B3B96E58F63689D36DE70969410816AB4764329109A693CB12`. No development/business database was dumped. |
| Confirm archive readable | **Passed:** `pg_restore --list` returned 184 archive entries. |
| Restore to separate disposable PostgreSQL database | **Passed:** restored with `--exit-on-error --no-owner` to `vyapardesk_phase7_restore` in a separate temporary PostgreSQL 18 cluster. |
| Django checks and application-data checks against restored DB | **Passed:** Django system check passed; 25 migration rows, one synthetic user, and one synthetic shop were verified after restoration. |
| Fresh PostgreSQL migration | **Passed:** all migrations, including `accounts.0001_initial` and `billing.0001_initial` through `0006`, applied in a new synthetic source database. |
| PostgreSQL concurrency tests | **Passed:** both concurrency tests passed in 3.64 seconds against the isolated cluster. The fixture's create/drop schema ran only in pytest's disposable test database. |
| Fresh isolated SQLite migration | **Passed.** Created a new temporary SQLite file, applied every migration, ran Django checks against it, and inspected the migration plan. The development database was not used. |

`docs/backup-and-recovery.md` now makes the synthetic-data requirement, interactive password prompt, no-overwrite behavior, archive listing/hash limits, separate restore target, migration/application-data checks, failure handling, and database-versus-secret/configuration backup boundaries explicit. A file and `pg_restore --list` alone are explicitly not described as a verified recovery.

For reproducibility, verification created a separate PostgreSQL 18 cluster under `%TEMP%`, bound only to `127.0.0.1:55439`, with local trust authentication limited to that temporary instance. It used `vyapardesk_phase7_source` and `vyapardesk_phase7_restore`; the concurrency test database was created and dropped only inside that disposable cluster. The cluster was stopped after checks. The synthetic dump remains at `%TEMP%\vyapardesk-phase7-synthetic-mvph6dx2117cyy.dump`; its hash and size are recorded above. This is a recovery drill artifact, not a backup of development or production data.

### Exact commands used for the isolated PostgreSQL drill

The temporary cluster used a newly generated directory name and only loopback binding. These commands show the exact options; `$cluster` and `$backupFile` refer to the unique temporary paths reported above.

```powershell
$pgBin = 'C:\Program Files\PostgreSQL\18\bin'
$port = 55439
$cluster = Join-Path $env:TEMP 'vyapardesk-pgphase7-mvph6dx2117cyy'
& (Join-Path $pgBin 'initdb.exe') -D $cluster --username=postgres --auth-local=trust --auth-host=trust --encoding=UTF8 --no-instructions
& (Join-Path $pgBin 'pg_ctl.exe') -D $cluster -l (Join-Path $cluster 'server.log') -o "-h 127.0.0.1 -p $port -c listen_addresses=127.0.0.1" -w start

& (Join-Path $pgBin 'createdb.exe') --host=127.0.0.1 --port=$port --username=postgres vyapardesk_phase7_source
& (Join-Path $pgBin 'createdb.exe') --host=127.0.0.1 --port=$port --username=postgres vyapardesk_phase7_restore
$env:DATABASE_URL = "postgresql://postgres@127.0.0.1:$port/vyapardesk_phase7_source"
& ..\.venv\Scripts\python.exe manage.py migrate --noinput --settings=config.settings

$backupFile = Join-Path $env:TEMP 'vyapardesk-phase7-synthetic-mvph6dx2117cyy.dump'
& (Join-Path $pgBin 'pg_dump.exe') --format=custom --host=127.0.0.1 --port=$port --username=postgres --dbname=vyapardesk_phase7_source --file=$backupFile
& (Join-Path $pgBin 'pg_restore.exe') --list $backupFile
& (Join-Path $pgBin 'pg_restore.exe') --exit-on-error --no-owner --host=127.0.0.1 --port=$port --username=postgres --dbname=vyapardesk_phase7_restore $backupFile
$env:DATABASE_URL = "postgresql://postgres@127.0.0.1:$port/vyapardesk_phase7_restore"
& ..\.venv\Scripts\python.exe manage.py check --database default --settings=config.settings
& (Join-Path $pgBin 'psql.exe') --host=127.0.0.1 --port=$port --username=postgres --dbname=vyapardesk_phase7_restore --command='SELECT count(*) FROM django_migrations;'

$env:DATABASE_URL = "postgresql://postgres@127.0.0.1:$port/vyapardesk_phase7_source"
& ..\.venv\Scripts\python.exe -m pytest -c pytest-postgres.ini apps/billing/tests/test_postgres_concurrency.py -v
& (Join-Path $pgBin 'pg_ctl.exe') -D $cluster -m fast -w stop
```

The test cluster's temporary `postgres` role used trust authentication only within this private loopback-only cluster; this setting was not applied to the installed development service. The command sequence intentionally omits application/production credentials.

## Migration and model source review

- `AUTH_USER_MODEL = "accounts.User"` is set in `backend/config/settings.py` before migration use.
- `accounts/migrations/0001_initial.py` creates the custom user model. The initial billing migration depends on the accounts migration and swappable user model.
- Existing migration source consists of accounts `0001_initial` and billing `0001_initial` through `0006`. No migration file was created; migrations were applied to new disposable SQLite and PostgreSQL databases, never to development PostgreSQL.
- `makemigrations --check --dry-run` reported no changes. Fresh SQLite and PostgreSQL migration execution applied the custom-user accounts migration and all billing migrations successfully. The development PostgreSQL migration history was not queried.

## Billing and security source review

- Calculation source uses `Decimal`, explicit half-up cent quantization, and a high-precision local decimal context. Inclusive and exclusive paths, per-line discount behavior, supported GST categories, and the limited place-of-supply treatment are described in `docs/billing-rules.md` and `docs/gst-invoice-scope.md`. The product is not universally GST-compliant; HSN/SAC, UQC, reverse charge, separate delivery address, recipient-state exceptions and transaction-specific document classification remain limitations.
- Source review found owner scoping through authenticated shop lookup and invoice lookup scoped to that shop across invoice, payment, reversal, dashboard, and CSV views. The CSV path has formula-prefix protection and `nosniff`. The backend suite passed; PostgreSQL-specific tests were skipped.
- Finalization and payments use atomic transactions and row locks in source. Idempotency records and saved finalization snapshots are present. The two implemented PostgreSQL finalization/payment concurrency tests passed against a separate PostgreSQL 18 cluster; broader production load and failure behavior remain unverified.
- Session authentication uses CSRF middleware, protected unsafe endpoints, HttpOnly/Lax session cookies, and `Secure` cookies when `DEBUG` is false. Production settings require a strong non-placeholder secret, explicit hosts, HTTPS origins, SSL redirect, and HSTS. Login rate limiting is not implemented. The application does not define production log handlers/retention/monitoring; deployment operators must provide them without request-body or customer-sensitive logging.
- Production static-file serving, trusted proxy behavior, database readiness, hosting, TLS, and external dependency vulnerability posture remain deployment work. Passing local checks would not by itself establish production readiness.

## Confirmed defect and correction

The documented payment rule says an invoice with no unreversed payments is `unpaid`. The code compared `paid >= grand_total` before checking whether any amount had been paid. Since zero-value line items are permitted, a zero-total finalized invoice with no payment was therefore reported as `paid`. `backend/apps/billing/payments.py` now returns `unpaid` when the active paid amount is zero, before comparing it to the total. A regression test in `backend/apps/billing/tests/test_phase5_api.py` covers the zero-total invoice summary. The backend suite ran after this fix and passed, including this regression test.

No other financial rule was changed. Existing finalized snapshot, numbering, cancellation, payment/reversal, GST, export, ownership, and print rules were source-reviewed but not all re-executed in this environment.

## Commands and actual results

Commands below were run from the indicated folder. No command read or printed `.env` values.

| Command | Result |
| --- | --- |
| `git status --short --untracked-files=all` | Completed before and after edits; existing `D README.md` and untracked files preserved. |
| `git check-ignore -v .env` | Passed: `.env` matched `.gitignore`. |
| `git ls-files --error-unmatch .env` | Passed negative check: `.env` is not tracked. |
| Elevated `Get-Service -Name postgresql-x64-18` | **Passed:** existing service already running; no service change made. |
| Elevated `pg_isready.exe -h 127.0.0.1 -p 5432` | **Passed:** accepting connections. |
| `..\.venv\Scripts\python.exe -m pytest -q` (`backend/`) | **Passed:** 43 passed, 2 PostgreSQL-only tests skipped. |
| `..\.venv\Scripts\python.exe manage.py check --settings=config.settings_test` (`backend/`) | **Passed:** no issues. |
| `..\.venv\Scripts\ruff.exe check .` (`backend/`) | **Passed:** all checks passed. |
| `..\.venv\Scripts\python.exe manage.py makemigrations --check --dry-run --settings=config.settings_test` (`backend/`) | **Passed:** no changes detected. |
| `..\.venv\Scripts\python.exe manage.py migrate --noinput --settings=config.settings_e2e` with a new `VYAPARDESK_E2E_DB` temp path (`backend/`) | **Passed:** applied all migrations to a fresh isolated SQLite DB. |
| `..\.venv\Scripts\python.exe manage.py check --database default --settings=config.settings_e2e` against that SQLite DB | **Passed:** no issues. |
| `..\.venv\Scripts\python.exe manage.py showmigrations --plan --settings=config.settings_e2e` | **Passed:** every migration shown was applied. |
| Temporary PostgreSQL 18 cluster initialization/start on loopback port 55439 | **Passed:** isolated from development PostgreSQL data directory and service. |
| `pg_dump.exe --format=custom ... --dbname=vyapardesk_phase7_source --file=<temp dump>` | **Passed:** exit code 0; 71,807-byte archive; 184 archive entries; SHA-256 recorded above. |
| `pg_restore.exe --exit-on-error --no-owner ... --dbname=vyapardesk_phase7_restore <temp dump>` | **Passed:** exit code 0; restored Django check and synthetic data counts passed. |
| PostgreSQL concurrency command using `DATABASE_URL=postgresql://postgres@127.0.0.1:55439/vyapardesk_phase7_source` and `pytest -c pytest-postgres.ini apps/billing/tests/test_postgres_concurrency.py -v` | **Passed:** 2 tests in 3.64 seconds, against only the disposable cluster. |
| `npm test -- --run` (`frontend/`) | First attempt failed before tests due Windows sandbox `EPERM` while renaming Vitest temp files outside the workspace. |
| `npm test -- --maxWorkers=1` (`frontend/`) with `TEMP`/`TMP` set to a newly created directory under ignored `frontend/node_modules/` | **Passed:** 3 test files, 14 tests. |
| `npm run lint` (`frontend/`) | **Passed:** ESLint exited 0. |
| `npm run build` (`frontend/`) | **Passed:** TypeScript check and Vite production build exited 0. |
| `npx tsc --noEmit -p tsconfig.e2e.json` (`frontend/`) | **Passed:** no TypeScript errors. |
| `npx playwright test --list` (`frontend/`) | **Passed:** discovered 2 browser tests. |
| Initial `npm run test:e2e` (`frontend/`) | Blocked because ports 8000 and 5173 were occupied by the existing VyaparDesk development processes. Their ownership was verified before stopping them. |
| `npm run test:e2e` (`frontend/`) after freeing those ports | **Passed:** 2 browser tests in 29.3 seconds against the isolated SQLite test database. |
| Restart Django/Vite and GET `/health/` plus frontend `/` | **Passed:** Django health 200, frontend 200; PostgreSQL development service remained running. |

Backup/restore, fresh PostgreSQL migrations, PostgreSQL concurrency, and browser E2E all ran against isolated disposable databases/test servers. The verified normal app servers were restarted afterward. The development database was not used for backup, restore, migrations, or concurrency tests.

## Files changed in Phase 7

- `backend/apps/billing/payments.py` — zero-payment status ordering fix.
- `backend/apps/billing/tests/test_phase5_api.py` — zero-total invoice regression test.
- `docs/backup-and-recovery.md` — safer, explicit Windows backup/restore procedure and prerequisites.
- `docs/testing.md` — disposable PostgreSQL database safety requirement and local test setup details.
- `docs/phase-7-verification.md` — this verification record.

## Remaining blockers and limitations

1. **High operational priority:** the synthetic local recovery drill does not establish off-machine encrypted backup retention, scheduled backups, or recovery ownership for actual business data. Those require deployment-specific decisions and a separate approved backup policy.
2. **High deployment priority:** no production hosting/static-file/TLS/proxy/secret-manager/logging/monitoring configuration is deployed or exercised; login rate limiting is not implemented. Do not expose publicly until these are addressed and reviewed.
3. **Verification gap:** the PostgreSQL concurrency suite covers its implemented scenarios, not every production load, failover, or crash condition. Local E2E does not replace production deployment-browser coverage.
4. **Deliberate GST scope limit:** use only for the documented calculation subset pending qualified professional review; the app does not establish legal place of supply or cover all required invoice particulars and exceptions.

No production deployment is authorized by this verification. The development database was not reset, migrated, restored over, or otherwise intentionally written to. No commit, push, or destructive database action occurred.

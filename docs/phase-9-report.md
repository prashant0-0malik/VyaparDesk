# Phase 9 — Private staging preparation report

## Assessment

VyaparDesk is **not ready for staging**. Local checks demonstrate that the new safeguards work in the development/test configuration, but production hosting, private network controls, shared throttling, monitoring, scheduled protected backups, and a staging migration/rollback rehearsal are not configured or verified.

No staging or production deployment was attempted. No migration was created or applied to the development database.

## Scope and evidence

The review covered the Phase 8 report, readiness and deployment documents, Django settings, authentication and health endpoints, migration history, frontend production configuration, `.gitignore`, and the available backend/frontend/E2E tests. The `.env` file was not read, copied, or printed. Only its existence and ignore status were checked.

At inspection, the existing Django and Vite development servers were bound to loopback ports 8000 and 5173. They were left running. Local HTTP checks returned 200 for the frontend and liveness endpoint. E2E tests used separate temporary ports and released them afterward.

## Confirmed issues and changes

| Finding | Severity | Change / disposition |
|---|---|---|
| A development dotenv file could be loaded despite an explicitly disabled debug setting. | High configuration risk | Dotenv loading is restricted to development when debug was not explicitly disabled. Staging/production do not load `.env`; non-development environments force `DEBUG=False`. |
| Login had no application-level failed-attempt throttle. | High | Added a generic temporary 429 after five failed attempts per normalized account and remote-address pair, with success clearing the counter. The default cache is process-local; a shared cache and edge-level throttling remain required for multi-process staging/production. |
| Liveness was the only health signal, so a running process could appear healthy while unable to reach PostgreSQL. | Medium | Added `/ready/`, a bounded `SELECT 1` readiness probe with generic 200/503 responses; `/health/` remains DB-independent liveness. No credentials or database errors are returned. |
| PostgreSQL connection establishment had no explicit bounded timeout/connection health checks. | Medium | Added a validated configurable connect timeout, connection health checks, and a 60-second persistent connection lifetime. |
| Local temporary artifacts and backup-like files were not fully ignored. | Low | Added narrow ignore patterns for logs, temporary files, local SQLite journals, and common local backup outputs. Existing ignore rules remain. |

The throttle is a defense-in-depth application control, not protection from distributed attacks, shared-IP abuse, or process-local cache inconsistency. Configure a shared production cache and reverse-proxy/gateway request limits before staging.

## Outstanding requirements disposition

| Requirement | Status / needed work |
|---|---|
| Secrets, DEBUG, hosts, CSRF origins | Code has environment separation and production validation; staging still needs real secret-manager values and approved host/origin names. |
| HTTPS and trusted proxy | Deployment-specific TLS termination and trusted-proxy configuration. No proxy is configured or verified. Keep HSTS preload/subdomain inclusion disabled until domain-wide HTTPS prerequisites are proven and approved. |
| PostgreSQL access | Deployment-specific private network, least-privilege runtime/migration/backup roles, TLS policy, credential rotation, and separate databases. Current development service was not changed or tested here. |
| Application server/process manager | No production server/process supervisor selected. Select hosting/runtime and configure restart, health integration, graceful shutdown, and resource limits. |
| Static assets | Frontend build works locally; staging must choose static hosting/serving and configure the production API base URL and origin/CSRF behavior. |
| Readiness | `/ready/` is implemented and locally tested; hosting must use it for readiness and `/health/` for liveness. |
| Login throttling | Local/process cache implementation tested; shared cache and edge rate limiting are external/deployment work. |
| Logs and alerts | No external monitoring/alerting configured. Add redacted structured logs, error/availability alerts, database/backup alerts, access controls, and retention in the chosen environment. Do not log credentials, session/CSRF tokens, or invoice payloads. |
| Backups | No scheduled automation, separate protected storage, encryption/access policy, retention, or failure alert is configured. Phase 7’s isolated synthetic-data backup/restore drill is historical evidence only; it was not repeated in Phase 9. |
| Migration rehearsal | Not performed against staging. Review `billing.0006` before applying: it requires non-null payment/reversal actors and can fail where existing rows have null actors. Run the documented read-only preflight and resolve any rows through an auditable decision; do not invent actors. |
| Rollback | Application rollback does not reverse schema/data changes. Review each migration; prefer a forward fix where reversal risks data loss. Rehearse in a disposable/staging database after backup verification. |
| RPO/RTO | Not agreed. The backup document contains proposed starting targets only; owner approval and operational measurement are required. |
| GST | Remains a documented limited subset; professional review is required for transaction-specific statutory applicability. No universal compliance claim is made. |

## Commands and results

Commands below ran from `C:\VyaparDesk`; Python checks used `backend\.venv` and frontend checks used the existing `frontend` dependencies.

| Command | Result |
|---|---|
| `& .\.venv\Scripts\python.exe manage.py check --settings=config.settings_test` (from `backend`) | **Passed**, no issues. |
| `& .\.venv\Scripts\ruff.exe check .` (from `backend`) | **Passed**, all checks passed. |
| `& .\.venv\Scripts\python.exe -m pytest -q` (from `backend`) | **Passed:** 49 passed, 2 skipped. The skipped tests are PostgreSQL-only concurrency tests under SQLite test settings. |
| `& .\.venv\Scripts\python.exe manage.py makemigrations --check --dry-run --settings=config.settings_test` (from `backend`) | **Passed**, no model changes detected. |
| `& .\.venv\Scripts\python.exe -m pip check` (from `backend`) | **Passed**, no broken requirements. |
| `& .\.venv\Scripts\python.exe manage.py check --deploy` (development settings) | Exit 0 with five expected development warnings: missing HSTS, SSL redirect disabled, insecure session/CSRF cookies, and DEBUG enabled. These are not production validation. |
| Synthetic process-only staging `check --deploy` using generated ephemeral settings values (no value persisted or printed) | Exit 0; only warnings were HSTS subdomains/preload. Those options were intentionally left disabled. This did not contact a staging service. |
| `npm test -- --maxWorkers=1` (from `frontend`) | **Passed:** 3 files, 16 tests. Vitest temporary output was redirected under `frontend/node_modules`. |
| `npm run lint` (from `frontend`) | **Passed.** |
| `npm run build` (from `frontend`) | **Passed:** TypeScript and Vite production build. |
| `VYAPARDESK_E2E_BACKEND_PORT=18002 VYAPARDESK_E2E_FRONTEND_PORT=15175 npm run test:e2e` (from `frontend`) | **Passed:** 4 Playwright tests against local app processes and temporary SQLite/synthetic accounts; temporary ports were free before and released after. |
| `git diff --check` | **Passed**, no whitespace errors. |
| `git check-ignore -v .env backend-server.log frontend-server.log generated.dump generated.backup` | **Passed:** `.env`, logs, and example backup artifacts matched ignore rules. No contents were read. |

### Not run / blocked

- PostgreSQL concurrency suite was not rerun: the available test setup can create/drop its configured test database, and no separate disposable PostgreSQL instance was provisioned for this phase. The development database was not used. Phase 7’s successful isolated PostgreSQL concurrency result remains historical, not a Phase 9 rerun.
- Backup/restore and fresh-PostgreSQL migration drill were not rerun because no separate disposable PostgreSQL target was available. No development database operation was performed.
- Django tests were run with SQLite. They do not verify PostgreSQL locking/concurrency.
- No production/staging proxy, server, static hosting, monitoring, backup scheduler, or alert delivery was available to validate.

## Changed files

- `backend/config/settings.py`
- `backend/config/urls.py`
- `backend/config/tests.py` (new)
- `backend/apps/accounts/views.py`
- `backend/apps/accounts/tests/test_auth.py`
- `.env.example`
- `.gitignore`
- `docs/production-readiness.md`
- `docs/deployment-architecture.md`
- `docs/deployment-runbook.md`
- `docs/backup-and-recovery.md`
- `docs/security-review.md`
- `docs/phase-9-report.md` (this report)

No migration files were created, and no migrations were applied to the development database.

## Manual actions before staging

1. Select hosting, domain, TLS termination, production application server/process manager, static asset serving, and approved frontend/backend origins.
2. Configure staging and production separately with secret-manager-backed strong keys, database credentials, allowed hosts, CSRF origins, HTTPS/proxy settings, and private PostgreSQL access. Do not reuse development credentials.
3. Configure a shared cache plus gateway/proxy login rate limits, redacted log collection, monitoring, and actionable alerts.
4. Configure encrypted, access-controlled, off-machine backups, retention, failure alerts, and periodic restore exercises. Approve measured RPO/RTO targets.
5. Review migration history, especially the `billing.0006` actor constraint, run its read-only data preflight, and rehearse backup/migration/smoke-test/rollback or forward-fix procedures in a separate staging database.
6. Obtain qualified professional review for applicable GST invoice obligations and supported transaction edge cases.

## Git and safety

The original `README.md` deletion remains preserved. The repository already contained extensive untracked project/application/docs/tooling files before this phase; they were retained. Phase 9 additions/edits are listed above. The final status must be read together with the existing untracked inventory; nothing was staged or committed.

No commit, push, deployment, paid provisioning, global Python modification, system-service/firewall change, development database migration/reset, or destructive database operation occurred. The running localhost application was preserved. `.env` contents and credentials were not exposed.

## Follow-up verification

On 2026-10-27, the backend verification was rerun with the project virtual environment: Django checks passed, pytest reported 49 passed and 2 PostgreSQL-only skips, migration consistency reported no changes, and Ruff passed. Frontend Vitest passed 16 tests, ESLint passed, and the production build completed successfully.

The first attempt used global `python.exe` and failed because that interpreter does not have Django installed; no global installation was changed. A subsequent Playwright retry on verified free alternate ports stalled before producing test output and was stopped. No child process was present when inspected. This retry is **inconclusive**; the earlier Phase 9 Playwright run passed four tests. A final health request could not reach localhost because the execution environment denied socket access. The existing app processes were not stopped. These environment limitations do not supersede or extend the earlier test results.

### Additional verification (2026-10-27)

The Playwright workflow was rerun on separate loopback ports after fixing the test harness setup ordering; all four E2E tests passed. The initial follow-up full local backend suite reported 52 passed and 2 SQLite-skipped PostgreSQL tests; a later post-hardening run reported 53 passed and 2 skipped. Ruff and migration consistency passed. Frontend Vitest reported 21 passed, lint and application/E2E TypeScript checks passed, and production builds completed in new ignored output directories.

The PostgreSQL-specific gap was then exercised in a new temporary PostgreSQL 18 cluster bound to loopback. All migrations applied to a new synthetic source database. A 71,811-byte custom-format backup was listed and restored with `--exit-on-error` to a separate synthetic database. The restored database passed Django system checks and migration-plan loading; aggregate verification found 25 migration-history rows, one synthetic user, and one synthetic shop. Both concurrency tests passed in 4.06 seconds. The temporary server was stopped and its cluster/archive retained under the system temp directory. This did not connect to or modify the installed development PostgreSQL service/database; the existing service at 127.0.0.1:5432 still gave no response. No development migrations ran.

A subsequent read-only probe found the installed PostgreSQL 18 service running and `127.0.0.1:5432` accepting connections; it had not responded in the earlier probe. This verification did not start it. The socket listener was `0.0.0.0:5432`, and `postgresql.conf` specifies `listen_addresses='*'`. Active host rules were limited to IPv4 and IPv6 loopback with SCRAM authentication; database/role names were not read or reported. Remote authentication is therefore constrained by those rules, but the wildcard bind is broader than this local application requires and firewall behavior is unknown. Changing this service configuration or restarting it was not authorized by the standing safety constraints, so no change was made.

The user subsequently authorized a narrow local PostgreSQL listener change. `listen_addresses` is now `localhost`; the existing service was restarted through Windows elevation. Read-only verification showed the service running, IPv4 and IPv6 loopback probes accepting connections, listeners only on `127.0.0.1` and `::1`, and host rules still limited to loopback/SCRAM. A timestamped copy of the prior config remains alongside the active config. No database data or schema operation was part of this change.

These results close the local PostgreSQL concurrency and synthetic restore checks only. They do not verify a selected hosting provider, real TLS/proxy behavior, private hosted database networking, external monitoring/alerts, scheduled off-machine backups, provider recovery guarantees, staging rollback, or qualified GST review. Staging remains pending those decisions and environment-specific rehearsals.

### Development error-response disclosure (2026-10-27)

A local `/ready/` probe was mistakenly issued through Django's test client with its default `testserver` host. `ALLOWED_HOSTS` rejected it and development `DEBUG` produced a detailed 400 page containing settings values in captured output. The output was truncated, so whether any credential value was visible cannot be confirmed; no values are repeated here or in repository files. A confirmed source path was removed by keeping the raw `DATABASE_URL` as a lowercase module-local variable rather than a Django setting, with a regression test asserting `settings.DATABASE_URL` is absent. Following explicit user approval, the local Django secret and configured PostgreSQL role password were rotated in the ignored `.env` and PostgreSQL. Sanitized database authentication, Django database check, and readiness-view checks passed. No database rows or schema were changed by credential rotation; existing Django sessions may need users to sign in again. No data was changed by the rejected-host request.

The later responsive browser verification found a page-width overflow at a 682px viewport caused by the invoice-history table. A tablet-width card layout now contains the content; the focused check and full four-test Playwright suite passed. The backend regression suite now reports 53 passed and 2 PostgreSQL-only skips under SQLite. This is local verification, not staging evidence.

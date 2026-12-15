# VyaparDesk staging readiness handoff

**Inspection date:** 2026-10-27

**Decision:** **NO — do not attempt a hosted staging deployment from this checkout today.**
**Scope:** Repository/environment review, two narrow operational hardening fixes, and documentation. No dependencies, migrations, development database, local environment, or running process were changed.

## Current checkout facts

- Current directory/repository root: `C:\VyaparDesk`.
- Branch: `main`; configured remote name: `origin` (the remote URL was not requested or displayed).
- Final `git status --short --untracked-files=all`: 226 entries: the preserved `D README.md` and 225 untracked paths; there are no other tracked modifications. The frontend, backend, migrations, manifests, and docs are among the untracked files. **A Git-based deploy of the current branch would not contain this untracked application.** Do not stage or commit as part of this review; decide separately how to preserve and version the project.
- `frontend/`, `backend/`, and `docs/` exist. `.env.example` exists. `git check-ignore -v .env` matched `.gitignore`; `.env` was not read or displayed.
- Backend manifests are `backend/requirements.txt` and `backend/pyproject.toml`; frontend manifests are `frontend/package.json` and `frontend/package-lock.json`. Backend requirements are version ranges, not a fully pinned lock. The frontend has a lockfile.
- Local migration files: `accounts.0001_initial`; `billing.0001_initial` through `billing.0006_alter_invoicepayment_recorded_by_and_more`. They are present on disk but untracked. `accounts.User` is configured as `AUTH_USER_MODEL` and its initial migration exists before billing migrations.
- `billing.0006` depends on `billing.0005_invoicepayment_paymentreversal` and the swappable user model; it makes payment/reversal actor foreign keys non-null with `PROTECT`. Existing rows with null actors would block that migration. No database was queried for such rows in this review.
- No `python`/`node` process or listener on ports 8000/5173 was found in the current process/socket inspection. PostgreSQL 18 `pg_isready` at `127.0.0.1:5432` returned `no response`. No service was started or changed. `cloudflared` was not found on PATH.

## Checks run now

These checks were executed in this review. Backend pytest used the configured in-memory SQLite test settings. No development database was used.

| Command (working directory) | Result |
|---|---|
| `& .\.venv\Scripts\python.exe manage.py check --settings=config.settings_test` (`backend/`) | **Passed**, no issues. |
| `& .\.venv\Scripts\python.exe manage.py makemigrations --check --dry-run --settings=config.settings_test` (`backend/`) | **Passed**, no model/migration changes detected. This does not query the development migration history or prove migrations have been applied. |
| `& .\.venv\Scripts\ruff.exe check .` (`backend/`) | **Passed.** |
| `& .\.venv\Scripts\python.exe -m pip check` (`backend/`) | **Passed**, no broken requirements. |
| `& .\.venv\Scripts\python.exe -m pytest -q` (`backend/`) | **Passed:** 52 passed, 2 PostgreSQL-only tests skipped. SQLite does not verify PostgreSQL concurrency. |
| `npm test -- --maxWorkers=1` (`frontend/`, TEMP/TMP redirected under ignored node_modules) | **Passed:** 4 files, 20 tests. |
| `npm run lint` (`frontend/`) | **Passed.** |
| `npm exec tsc -- --noEmit` (`frontend/`) | **Passed.** |
| `npm exec tsc -- --noEmit -p tsconfig.e2e.json` (`frontend/`) | **Passed** after correcting NodeNext import extensions in the Playwright files. |
| `npm run build -- --outDir <new workspace-local ignored folder>` (`frontend/`) | **Passed:** TypeScript and Vite production build. The build output remains preserved in an ignored `.codex-build-check-*` folder. |
| `npm exec playwright test -- --list` (`frontend/`) | **Passed test discovery only:** four tests listed; no test, setup, server, or migration ran. |
| Playwright listing with synthetic `VYAPARDESK_E2E_DB` override | **Expected rejection passed:** configuration rejected before setup/server startup. |
| `& 'C:\Program Files\PostgreSQL\18\bin\pg_isready.exe' -h 127.0.0.1 -p 5432` | **Failed to find a server:** `no response`, exit 2. This is a status probe, not a database connection or mutation. |
| `git check-ignore -v .env` | **Passed:** ignored by `.gitignore`; no contents read. |

The first production-build attempt targeted `frontend/node_modules/` and failed with Windows `EPERM` creating its output directory. Retrying to a fresh folder under `frontend/` succeeded. ESLint initially scanned that generated bundle and reported minified-JavaScript errors; the lint and Git ignore rules now exclude only the `.codex-build-check-*` artifact pattern. The generated bundle was retained, not deleted.

Not run in this review: Playwright execution (migrates/seeds a SQLite file then deletes the generated DB at teardown), live endpoint probes (no server found), deployment check using local environment, PostgreSQL concurrency, migration execution, backup/restore, and any hosted check. Prior reported results are historical only and are not counted as current passes.

The E2E retry previously reported as stalled remains **inconclusive**. Inspection finds no evidence establishing its cause. The Playwright configuration waits up to 60 seconds for `/health/`, uses `reuseExistingServer: false`, and starts Django and Vite on configurable ports (default 8000/5173). Port conflicts could block startup; tests also require local process execution and Microsoft Edge. Current port inspection found no listener, but that does not identify the earlier stall's cause. This review verified test discovery and override rejection, not the browser workflow.

### Follow-up verification (2026-10-27)

The earlier E2E inconclusive result was followed by a bounded local browser run. That run exposed and fixed a harness ordering defect: Playwright starts its web servers and runs Django migrations before global setup, so the database file is already present when synthetic accounts are seeded. The fresh-path check remains at configuration time; setup now checks that the generated temporary SQLite database has been initialized. The generated database path is passed through Playwright configuration metadata, avoiding mutation of the environment variable used to reject caller-supplied database paths.

| Command/check | Result |
|---|---|
| `npm run test:e2e` with `VYAPARDESK_E2E_BACKEND_PORT=18009`, `VYAPARDESK_E2E_FRONTEND_PORT=15182`, and `VYAPARDESK_E2E_PRESERVE_DB=1` (`frontend/`) | **Passed:** 4 Playwright tests in 29.2 seconds. Django and Vite bound to loopback only; the E2E settings use a newly generated synthetic SQLite database. Covered login/CSRF, preview, draft, finalization, owner isolation, print layouts, payments, reversal, cancellation, dashboard, CSV, settings, and responsive layout. PostgreSQL concurrency was not exercised. |
| `npm test` (`frontend/`) | **Passed:** 4 files, 21 tests. |
| `npm run lint` (`frontend/`) | **Passed.** |
| `npm exec tsc -- --noEmit` and `npm exec tsc -- --noEmit -p tsconfig.e2e.json` (`frontend/`) | **Passed.** |
| `npm exec vite build -- --outDir .codex-build-check-final-20261027` (`frontend/`) | **Passed:** production assets built into a new ignored folder; existing build output was not overwritten. |
| `manage.py check --settings=config.settings_test`, `python -m pytest -q`, `ruff check .`, and `manage.py makemigrations --check --dry-run --settings=config.settings_test` (`backend/`) | **Passed:** 52 passed, 2 PostgreSQL-only tests skipped; no migration changes detected. Tests use SQLite and do not establish PostgreSQL locking/concurrency behavior. |
| Listener check on ports 18007–18009 and 15180–15182 after E2E | **Passed:** no listeners remained. |

The development PostgreSQL service remained unavailable (`pg_isready` previously returned no response); it was not started or modified. The E2E temporary database was isolated from PostgreSQL. No migration was run against the development database. The browser run confirms local E2E execution only and does not change the staging blockers below.

### Isolated PostgreSQL and recovery follow-up (2026-10-27)

A new PostgreSQL 18 cluster was initialized in a unique temp directory and bound only to loopback. It used separate source and restore databases with synthetic-only data. All application migrations applied to the source database. A non-empty 71,811-byte custom-format backup was listed and restored successfully into the separate restore database. Django checks and migration-plan loading passed after restore; aggregate checks found 25 migration rows, one synthetic user, and one synthetic shop. Both PostgreSQL concurrency tests passed in 4.06 seconds: invoice-number allocation/finalization idempotency and payment overpayment prevention. The temporary server was stopped and the cluster/archive were retained in temp storage. The installed development service/database was not accessed. Local verification of those PostgreSQL scenarios is complete; hosted networking, automated protected backups, alerting, and staging rollback remain unverified.

During a subsequent read-only check, the installed PostgreSQL service was found running and `127.0.0.1:5432` accepted connections; it had not responded during the earlier check. The service was not started by this verification. Its listener was `0.0.0.0:5432` and the installed `postgresql.conf` has `listen_addresses='*'`. The host-access file's active network rules were limited to loopback (`127.0.0.1/32` and `::1/128`) using SCRAM authentication; database and role names were not inspected or reported. This limits remote PostgreSQL authentication, but a wildcard listener is broader than needed for this local-only app and the host firewall was not verified. Do not connect to or change the development database as part of staging checks. A localhost-only listener change and service restart require explicit system-configuration approval.

After the user explicitly approved the local bind change, `listen_addresses` was set to `localhost` and the existing service was restarted through Windows elevation. Verification confirmed the service running, `pg_isready` accepting IPv4 and IPv6 loopback, listeners on `127.0.0.1` and `::1` only, and the existing loopback-only SCRAM host rules. A timestamped copy of the prior PostgreSQL configuration remains beside the original config file. No database connection or data operation was part of this configuration change.

After a development DEBUG error page may have included credential-bearing settings in captured output, the user explicitly authorized rotating the local Django secret and configured PostgreSQL role password. Both were rotated in the ignored `.env`/local database role without displaying values. Sanitized PostgreSQL authentication, `manage.py check --database default`, and the readiness view all passed. No data rows or schema were changed; active Django sessions may require users to sign in again.

#### Final local verification (2026-10-27)

After the rotation and PostgreSQL listener change, backend verification reported 53 passed and 2 PostgreSQL-only tests skipped under the SQLite suite; the two PostgreSQL concurrency tests separately passed in the isolated temporary PostgreSQL 18 cluster. Frontend Vitest reported 21 passed, lint and both TypeScript checks passed, and the production build completed in `.codex-build-check-post-hardening-20261027`. The full Playwright suite passed 4 tests in 28.0 seconds after a real 682px viewport overflow was traced to the invoice-history table and fixed with a compact card layout for that tablet-width range. No schema migration was created or applied to the development database. `.env` remains ignored.

## Readiness findings

Severity is about readiness for a private synthetic staging rehearsal, not a claim that the product is generally insecure.

| Finding | Severity | Evidence and consequence | Smallest appropriate action / category |
|---|---|---|---|
| No deployable source revision | **Critical blocker** | 225 paths, including all source and migrations, are untracked. A Git provider deploy from `main` will not receive them. | Owner decides how to preserve/version the workspace. This review did not stage or commit. **User decision.** |
| No isolated staging database or active DB service | **High blocker** | `pg_isready` returned no response on 5432; no staging database exists in this evidence. | Provision a distinct synthetic-data staging DB only after approval; never point staging to the local development DB. **Provider configuration/approval.** |
| No staging application process/static server or access gate | **High blocker** | No Django/Vite process on 8000/5173; requirements contain no Gunicorn/Uvicorn/WhiteNoise server configuration; production path is undocumented by executable config. | Select and configure an application host, process manager, same-origin ingress/static serving, and an access gate. **Provider and user decision.** |
| Database engine/TLS is enforced by settings, but provider behavior remains unverified | **Staging blocker pending provider verification** | Staging/production settings now reject non-PostgreSQL URLs and require PostgreSQL `sslmode=require`, `verify-ca`, or `verify-full`. Regression tests exercise settings import only; no database connection was made. `sslmode=require` encrypts transport but does not itself verify the server certificate. | Configure provider TLS/private network and prefer `verify-full` where CA trust permits; verify the actual staging connection. **Code fix made; provider configuration remains.** |
| API origin must be same-origin today | **High deployment compatibility issue** | Frontend requests use relative `/api/`; only Vite's development server has a configurable backend proxy. No production proxy or CORS middleware exists. Frontend cannot independently select a production API base. | Route frontend and `/api/`, `/admin/`, `/health/`, `/ready/`, `/static/` through one HTTPS origin. Avoid separate origins unless API URL, CORS, and CSRF-cookie behavior are deliberately implemented and tested. **Provider configuration; code if split-origin.** |
| Public temporary URLs need a real access restriction | **High** | A hard-to-guess URL is not access control. Render/Vercel/Pages service URLs are network reachable; Django login does not protect the host itself. A backend public origin can bypass a frontend-only gate. | Put an identity/email gate in front of the single origin and block origin bypass; verify with an unauthenticated external request. **Provider configuration.** |
| LocMem login throttle is process-local | **Medium for synthetic staging; high before real data** | Login view uses Django's default local cache, keyed by HMAC of username/address. It will not coordinate across workers/restarts; proxy address interpretation must be verified. | Add trusted edge limits; choose shared cache only if needed. Do not trust forwarded IP headers unless ingress replaces them. **Provider configuration; shared cache/code decision.** |
| E2E harness used to accept an arbitrary configured SQLite path | **Fixed locally; E2E execution not run** | Config now rejects `VYAPARDESK_E2E_DB` overrides. Setup validates the generated temp path and confirms the DB and sidecars do not already exist before migration/seed; teardown revalidates its allowed temp location. Regression tests and a config-only negative check cover rejection. | Keep the guard; run Playwright only when its normal generated-database cleanup is permitted. No E2E server/database was started in this review. **Code/test fix made.** |
| Backup and restore are not operationally configured | **High before real data; blocker for durable staging** | Docs contain manual procedures and Phase 7 historical isolated synthetic drill evidence; no scheduler, protected off-machine target, failure alert, approved retention, or current restore drill exists. | Configure and test backup/restore independently of the development DB. **Provider configuration/manual procedure.** |
| Migration `billing.0006` may reject existing null actor rows | **High migration risk** | Migration source alters nullable actor FKs to required protected FKs. It can fail if either table has null actor IDs. | On the approved staging DB only, take/verify a backup, then run the read-only preflight in `staging-migration-preflight.md`; stop if rows exist. **Manual operator decision.** |
| Production logs/alerts and proxy trust unverified | **Medium/high** | No production logging handlers/alerts or trusted proxy is configured. The proxy header setting is optional and safe only if the trusted ingress overwrites the chosen header. | Choose ingress, verify header behavior, redact logs, and alert on auth abuse, errors, DB readiness, and backup failures. **Provider configuration.** |
| GST scope | **Professional review before real invoice use** | Source/docs describe a limited supported tax subset and do not establish statutory compliance for every transaction. | Qualified Indian GST professional review; no universal compliance claim. **Professional review.** |

### Verified protections by source inspection (not a penetration test)

- Django uses `AUTH_USER_MODEL = "accounts.User"`, India timezone `Asia/Kolkata`, `USE_TZ=True`, DRF `SessionAuthentication`, and default `IsAuthenticated` permissions. Unsafe DRF session requests require CSRF; login explicitly has `csrf_protect`; CSRF errors are generic.
- Session cookie is HttpOnly, `SameSite=Lax`, and Secure when `DEBUG=False`; CSRF cookie is readable by JavaScript by design, `SameSite=Lax`, and Secure when `DEBUG=False`. Session age defaults to eight hours and refreshes on each request.
- `DJANGO_ENVIRONMENT` supports development/staging/production. Outside development, DEBUG must be false; strong key, explicit hosts, HTTPS `FRONTEND_ORIGIN`, HTTPS redirect, and positive HSTS duration are required. Dotenv loads only in development when debug has not explicitly been disabled. HSTS subdomains/preload default false.
- `/health/` is database-independent liveness; `/ready/` executes `SELECT 1` and returns generic 200/503. These endpoints were not reached in this review because no local server was detected.
- Source has owner/shop-scoped views for shop settings, invoices, payments/reversals, dashboard, and export. The source contains login throttling but only process-local cache. API payloads are not intentionally logged by application code found in this inspection; no production log pipeline is configured.
- Django defines `STATIC_ROOT`, but no static server/middleware is configured. No media-upload model or upload handler was found. The deployment must not assume persistent local files.
- No CORS package/configuration is present. CORS is unnecessary for the recommended same-origin routing.

## Cookie and origin compatibility

- **Same-origin:** same scheme, host, and port. This is the current frontend API model. Browser cookies and relative `/api/` requests work without CORS; a single ingress must route static paths and API paths.
- **Same-site, different origin:** typically same scheme and registrable domain, but different host or port. It is still cross-origin, so fetch requires credentialed CORS; `SameSite=Lax` can allow cookies in same-site requests, but this app reads the CSRF cookie from `document.cookie` on the frontend host while the API would set it on a different host. Current relative API calls also do not target a separate API origin. A same-origin reverse proxy is the smallest compatible option.
- **Cross-site:** different schemeful sites. Session and CSRF cookies would need `SameSite=None; Secure`, exact-origin credentialed CORS, trusted CSRF origins, and a CSRF-token delivery design readable by the frontend. Current code does not implement that arrangement. Do not switch to token auth just for hosting convenience.

## Hosting options checked against official documentation

Information checked on **2026-10-27**. Limits and plan terms can change; recheck before selecting. No account was created and no service was provisioned.

| Option | What it can host and current free facts | Fit and limitations for VyaparDesk |
|---|---|---|
| Cloudflare Quick Tunnel, temporary local preview | No account/domain; generates temporary `trycloudflare.com` URL. Current docs support an exact allowed-email list with one-time PIN using `--allowed-mail`. URL changes per run, no uptime guarantee, up to 200 in-flight requests, and service exists only while `cloudflared` runs. | Closest to no-domain browser preview, **not hosted staging**. Still routes through a public edge; email gate is mandatory. Requires `cloudflared` (not on PATH here), an isolated synthetic-data instance, HTTPS/proxy/CSRF validation, and explicit consent before exposing a local app. Do not use current development DB. See [Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/). |
| Render free | Free static sites, Python web services, PostgreSQL. TLS and a provider URL are available. Free web services sleep after 15 min and take about a minute to wake; filesystem is ephemeral. Free PostgreSQL is 1 GB, expires after 30 days (then 14-day upgrade grace), and has no backups. Free web services cannot receive private network traffic; they can reach same-region datastores. | Viable only for throwaway synthetic evaluation, not durable/controlled staging. Provider URL should be treated as public; reviewed free docs provide no app access gate. Database expiry and no backup are unacceptable for any real billing data. Free Key Value is non-persistent. [Official limits](https://render.com/docs/free). |
| Neon free PostgreSQL | Free plan currently lists 100 CU-hours/project/month, 1 GB/project (20 GB account total), scale-to-zero after 5 minutes, 6-hour history up to 1 GB, and one manual snapshot. Private networking/IP allow is not included in the Free plan comparison. | Database only. Short restore window/manual snapshot is not scheduled protected backup. Not private-networked at Free. Can be used only for synthetic disposable evaluation with TLS and credentials protected. [Plans](https://neon.com/docs/introduction/plans), [regions](https://neon.com/docs/introduction/regions). |
| Cloudflare Pages free | Static frontend; current free limits list 500 builds/month, one concurrent build, 20,000 files, 25 MiB/file. It provides SPA fallback when no top-level `404.html` exists. | Does not host Django/PostgreSQL. Pages `_redirects` proxying supports only relative same-site paths, not an external Django origin. Access gating and backend origin protection need deliberate configuration; do not assume preview URL privacy. [Limits](https://developers.cloudflare.com/pages/platform/limits/), [SPA serving](https://developers.cloudflare.com/pages/configuration/serving-pages/), [proxy rules](https://developers.cloudflare.com/pages/configuration/redirects/). |
| Vercel Hobby | Free static hosting and automatic HTTPS; standard deployment protection covers preview/deployment URLs, but not the production domain. | Hobby is limited to personal/non-commercial use. Verify terms for this billing application. No PostgreSQL. Separate frontend URL is not compatible with current relative API design absent a same-origin proxy/code changes. [Hobby plan](https://vercel.com/docs/plans/hobby), [deployment protection](https://vercel.com/docs/deployment-protection). |

**Recommendation:** for the first *real* staging environment, choose one HTTPS hostname behind an access gate/reverse proxy; serve the Vite build from that origin, route `/api/`, `/admin/`, `/health/`, `/ready/`, and `/static/` to Django, keep Django private behind ingress, and connect it to a separate PostgreSQL database over private networking/TLS. Use independent secrets, synthetic records, and protected verified backups. This is code-compatible but requires a provider that supports the routing, private app/database path, and access restriction; a free plan may not meet those requirements.

If a zero-cost no-domain preview is the immediate goal, evaluate an email-restricted Quick Tunnel only after creating an isolated synthetic local database and staging-style runtime configuration, and after explicit approval to expose that isolated app through the provider edge. Do not call that a staging deployment or use real data. The tunnel feature is current provider information, not a verified local capability; `cloudflared` was not found here.

## Next decisions

1. Decide how the untracked project files should be versioned/preserved before any Git-based deployment.
2. Choose whether the next step is a temporary email-gated synthetic preview or a hosted staging environment; approve any external exposure explicitly.
3. If hosted, choose provider/region, access gate, same-origin routing, PostgreSQL persistence/private access, backup, and budget. No provider is selected here.
4. Choose a provider and verify its actual TLS certificate validation, private database path, and access gate; code enforces PostgreSQL and encrypted transport in staging but no provider connection is verified.
5. After an isolated staging database is approved, follow [staging-deployment-checklist.md](staging-deployment-checklist.md) and [staging-migration-preflight.md](staging-migration-preflight.md). Never point staging to the development URL.
6. Keep real invoices/customer details out of staging until migration/rollback, access controls, privacy, backup/restore, and GST questions are resolved.

## Files changed in this verification follow-up

- `backend/config/settings.py`, `backend/config/tests.py`
- `frontend/e2e/databasePath.ts` (new), `frontend/playwright.config.ts`, `frontend/e2e/globalSetup.ts`, `frontend/e2e/globalTeardown.ts`
- `frontend/src/test/e2eDatabasePath.test.ts` (new)
- `frontend/eslint.config.js`, `.gitignore` (ignore only for the preserved generated build-check output)
- `docs/staging-readiness-handoff.md`, `docs/staging-deployment-checklist.md`, `docs/staging-migration-preflight.md`

No migration or dependency file changed.

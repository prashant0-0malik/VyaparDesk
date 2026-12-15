# Future controlled deployment runbook

**Status:** planning instructions only; none of these steps were executed against a public or staging environment. Provider-specific commands must be adapted and reviewed after a hosting choice. Never paste real credentials into source, documentation, tickets, shell transcripts, or browser-build variables.

## 1. Prerequisites and decisions

- Obtain approval for a provider, domain, region, budget, data-residency and support model.
- Approve initial RPO/RTO and retention targets in [backup-and-recovery.md](backup-and-recovery.md).
- Obtain qualified GST review of the supported invoice document scope.
- Confirm an operator, DBA/restore owner, incident contact, and release approver.
- Prepare a staging environment with synthetic data and a separate production environment; never clone real customer data to staging without authorization and safeguards.
- Review [production-readiness.md](production-readiness.md), [deployment-architecture.md](deployment-architecture.md), [security-review.md](security-review.md), and [gst-invoice-scope.md](gst-invoice-scope.md).

## 2. Hosting and domain

**Provider-adapted:** provision the approved app, static hosting/reverse proxy, PostgreSQL, private network, monitoring, and separate backup storage. Configure DNS only after approval. Keep PostgreSQL private and do not expose development servers.

## 3. HTTPS

**Provider-adapted:** configure TLS certificates and renewals at the trusted edge. Require HTTPS and redirect HTTP. Verify the edge replaces incoming forwarded-protocol headers. Only then set `DJANGO_SECURE_PROXY_SSL_HEADER=HTTP_X_FORWARDED_PROTO,https` if that is the actual header behavior. Start with short HSTS lifetime after HTTPS validation. Do not enable subdomains or preload until all domain scope and eligibility are confirmed.

## 4. Secure environment variables

Configure secrets using the host secret manager; placeholders below are names only, not values:

- `DJANGO_SECRET_KEY=<unique-random-secret-at-least-50-characters>`
- `DJANGO_DEBUG=false`
- `DJANGO_ALLOWED_HOSTS=<exact-app-hostname>`
- `FRONTEND_ORIGIN=https://<exact-browser-origin>`
- `DATABASE_URL=<private-postgresql-connection-reference>`
- `DJANGO_SECURE_SSL_REDIRECT=true`
- `DJANGO_SECURE_HSTS_SECONDS=<approved-positive-integer-after-HTTPS-verification>`
- `DJANGO_SECURE_HSTS_INCLUDE_SUBDOMAINS=false` unless every affected subdomain is HTTPS.
- `DJANGO_SECURE_HSTS_PRELOAD=false` unless separately approved after domain/preload review.
- `DJANGO_SECURE_PROXY_SSL_HEADER` only if the trusted proxy contract is verified.

Do not add secrets to `VITE_*` variables: Vite embeds those values into browser assets. Do not upload the local `.env`.

## 5. PostgreSQL creation and access restrictions

**Provider-adapted:** create a database and least-privilege app role. Restrict ingress to the app/private network and administrator path. Require provider-appropriate TLS verification. Store credentials in secret storage. Confirm backup role access separately and test rotation. Never grant superuser to the application role.

## 6. Application installation and dependencies

**Local build validation commands (PowerShell, repository root):**

```powershell
Set-Location C:\VyaparDesk\backend
.venv\Scripts\python.exe -m pip check
.venv\Scripts\python.exe -m pytest -q
.venv\Scripts\ruff.exe check .
Set-Location ..\frontend
npm ci
npm run lint
npm test -- --maxWorkers=1
npm run build
```

For a future deployment build, use a reviewed immutable source revision and reproduce this build in CI or a clean build environment. `backend/requirements-runtime.txt` lists runtime dependencies and `backend/requirements.txt` includes development/test tooling. The Windows-specific runtime lock was removed with the abandoned LAN installer work on 30 October 2026. A new deployment must establish and verify its own reproducible dependency lock and artifact hashes.

## 7. Migration execution

**Provider-adapted, after a verified backup and staging rehearsal:**

```powershell
Set-Location <release-root>\app\backend
python manage.py check --deploy
python manage.py migrate --plan
```

Review all warnings and migration operations. Then, in the approved maintenance window, run `python manage.py migrate --noinput` using only the intended staging target. Verify `showmigrations --plan`, Django checks and app smoke tests. Do not run a migration command until the target DATABASE_URL is independently confirmed. Use a backup/restore rehearsal and human approval before production migrations.

## 8. Static assets

**Provider-adapted:** build `frontend/dist/`, run `python manage.py collectstatic --noinput`, serve the frontend index and hashed assets, serve Django `STATIC_ROOT` at `/static/`, and route API/admin/health endpoints to Django. Avoid exposing source maps unless intentionally reviewed. Test deep links and print CSS after routing.

## 9. Backend and frontend startup

Start Django with a production WSGI/ASGI process manager appropriate to the host; do not use `runserver` in deployment. Serve the static client via the configured host. Keep one browser origin so relative `/api/` calls and session/CSRF cookies work without a CORS exception.

## 10. Health checks

- `GET /health/` confirms process liveness only.
- Verify database readiness separately with a bounded connection check and the host's probe mechanism.
- Check application logs and database connectivity without printing the connection URL or exception details containing secrets.

## 11. Authentication and CSRF smoke tests

From a controlled browser on HTTPS, obtain a CSRF cookie, log in, fetch the current user, reject an unsafe request without a valid CSRF token, perform the same permitted request with CSRF, log out, and verify the protected current-user endpoint rejects the expired session. Verify session cookie HttpOnly/Secure/SameSite and CSRF cookie Secure/SameSite in browser devtools without copying token values into reports.

## 12. Billing smoke tests

Use synthetic staging records only:

1. Create shop settings and confirm owner permissions.
2. Create a draft, preview backend totals, edit/reopen it, and verify finalized data cannot be changed.
3. Finalize once, repeat the same idempotency request and confirm the same invoice; verify a different payload/key conflict behavior.
4. Verify invoice number and financial-year boundary behavior.
5. Record partial and final payments, reject overpayment, reverse a payment with a reason, and confirm no refund is implied.
6. Cancel with a reason and verify original snapshot/number remain unchanged.
7. Print A4/80 mm/58 mm and verify saved historical values and applicable limited POS display.
8. Export bounded dates and verify owner scope and spreadsheet-safe text.
9. Recheck dashboard invoice value separately from net collections.

Do not use staging acceptance to claim GST statutory compliance.

## 13. Backup verification

Run the approved scheduled backup, check the job exit status, archive integrity/listing and checksum, then restore into a new, empty, disposable database. Verify migrations and synthetic record counts and run Django checks against that restore. Do not restore over development or production as a test. See [backup-and-recovery.md](backup-and-recovery.md).

## 14. Monitoring and logs

Verify access-controlled error/latency/availability logs, DB capacity, disk, backup success/failure, restore test age, authentication throttling, and alert delivery. Confirm redaction by inspecting representative logs for tokens, passwords, request bodies, GSTIN/customer details, and database URL. Never turn on request-body logging to troubleshoot.

## 15. Rollback conditions and steps

Rollback/hold release on failed migrations, DB readiness, login/CSRF, owner authorization, financial smoke tests, print layout, unexplained 5xx growth, or failed backup/restore verification.

- Stop or route away new writes using the approved maintenance mechanism.
- Preserve logs and take a new protected backup if the database is accessible.
- Prefer rolling the application artifact back while keeping a compatible forward-migrated schema.
- Do not automatically reverse migrations or restore a DB over the current one.
- If data restore is considered necessary, first restore to a separate database, validate it, obtain explicit data-owner/DBA approval, and follow the recovery plan.
- Record resulting invoice/payment reconciliation needs and communicate downtime.

## 16. Post-deployment verification

Recheck HTTPS redirects/cookies, exact host and CSRF behavior, readiness, authentication, ownership, billing smoke tests, static assets, logs/alerts, backups, and rollback artifact. Record source revision, migration state, backup reference, test evidence, warnings, and approver. Schedule the first restore exercise and review RPO/RTO after measuring actual operation.




## Phase 9 operational additions

### Environment and startup

For local development, set `DJANGO_ENVIRONMENT=development` in the local `.env`; this is the only mode that loads that file. In staging/production, set `DJANGO_ENVIRONMENT=staging` or `production` in the host configuration, provide all values via protected environment/secret management, and set `DJANGO_DEBUG=false`. These modes do not read the checkout `.env` and fail when the secret key, database URL, allowed hosts, HTTPS origins, HSTS lifetime, or SSL redirect requirements are missing/invalid. Do not copy `.env.example` into staging.

Set a positive `DJANGO_DATABASE_CONNECT_TIMEOUT` (default 5 seconds). Keep PostgreSQL private and configure its TLS mode/certificate verification according to the selected provider. The application role must not be superuser or have CREATEDB. Use a separate, temporary migration identity with only needed schema privileges if the runtime identity is restricted; separate backup read/restore privileges and storage credentials.

### Process and asset serving

The repository exposes `config.wsgi:application` and `config.asgi:application`; Waitress remains in the runtime dependencies. WhiteNoise serves Django's `collectstatic` output when `DEBUG=false`. The attempted Windows LAN installer, service template, and IIS frontend configuration were removed on 30 October 2026 at the user's request. Choose and verify a new process manager, TLS proxy, frontend SPA routing, service permissions, and startup/recovery procedure before deployment. Vite's proxy remains development-only.

### Migration review, apply, and failure handling

1. Verify the target is the separate staging database; take and validate a backup before DDL.
2. Run `python manage.py showmigrations --plan` and `python manage.py migrate --plan`. Review every unapplied migration and its reverse operations; inspect source and run `makemigrations --check --dry-run` in CI.
3. Before applying `billing.0006` to a database that already has `billing.0005`, check for nullable historical actors using a privileged, read-only query on that staging target:

   `SELECT (SELECT count(*) FROM billing_invoicepayment WHERE recorded_by_id IS NULL) AS payments_without_actor, (SELECT count(*) FROM billing_paymentreversal WHERE reversed_by_id IS NULL) AS reversals_without_actor;`

   `0006` makes both actor foreign keys non-null and changes deletion from SET_NULL to PROTECT. If either count is nonzero, stop: decide an auditable backfill based on evidence; never invent an actor or silently rewrite history. A fresh synthetic DB has no such rows.
4. Apply in the approved staging window with `python manage.py migrate --noinput`; then run `python manage.py check --deploy`, `python manage.py showmigrations --plan`, `/health/`, `/ready/`, and the authentication/CSRF and synthetic billing smoke tests.
5. If migration fails, stop deployment/writes, preserve the database and logs, inspect the exact failing operation and migration history, and restore only into a separate disposable DB for diagnosis. Do not retry blindly, fake migration state, or automatically reverse it.
6. If application rollback is needed after schema migration, first verify the old app is schema-compatible. Code rollback does not reverse database changes. Prefer a forward-fix migration for additive/compatible schema issues. Restore/rollback data only after separate validation and explicit operator approval.

All current migrations use Django schema operations with reverse operations; that does not make a downgrade safe. Reversing `accounts.0001` drops user/shop tables; reversing billing 0001 drops billing tables; billing 0004 removes the added UTGST columns; billing 0005 drops payment/reversal tables and their records; reversing billing 0002/0003 may be unsafe if stored values do not fit the prior field definition; billing 0006 restores nullable/SET_NULL semantics but cannot recover actors already removed. Treat reverse migrations as potentially destructive, take a backup, inspect the SQL/plan, and test on a separate restored DB. Never use reverse migration as the default rollback.

### Throttling, readiness, and alerts

The app limits five failed login attempts for the same username/address pair per 15-minute cache window and returns generic 429 with `Retry-After`. The default cache is process-local and is not resilient across workers/restarts; configure trusted-edge rate limits as the authoritative control and a shared cache only if the selected deployment needs distributed application throttling. Do not trust forwarded client IP headers unless the trusted proxy overwrites them. `/health/` is liveness; `/ready/` checks database reachability and exposes no exception detail. External monitoring is required for alert delivery, backup failure, DB/disk capacity, request errors/latency, and auth abuse; no account or integration has been created.

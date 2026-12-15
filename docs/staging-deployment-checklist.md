# Staging preparation and verification checklist

Use this checklist only after the owner approves a provider and a separate synthetic-data database. It is a future procedure, not evidence of a deployment. Do not place real customer or financial records in staging.

## A. Provider-neutral decisions and prerequisites

- [ ] Decide temporary preview vs hosted staging. A provider-generated random URL is not access control by itself.
- [ ] Select provider, region, budget/usage cap, supported runtime, static hosting, PostgreSQL, HTTPS termination, private network path, and access gate.
- [ ] Confirm current free-tier terms: URL visibility, authentication gate, cold starts/sleep, storage persistence/expiry, database size/expiry, network privacy, backups, alerts, and acceptable-use rules.
- [ ] Confirm all application, migration, dependency-manifest, and documentation files are safely versioned/preserved. Current checkout has 225 untracked paths; do not assume Git deployment will contain them.
- [ ] Confirm a private owner/admin access policy is deny-by-default and test the origin cannot bypass the gate.
- [ ] Choose same-origin routing. The current frontend uses `/api/`; separate origins need deliberate CORS, cookie and CSRF work not present in this code.
- [ ] Provision a **new, separate** staging PostgreSQL database with synthetic data only after explicit approval. Never reuse the development database or credentials.
- [ ] Verify PostgreSQL TLS and private network access are enforced by provider settings. Django staging/production settings now require PostgreSQL and a TLS `sslmode` (`require`, `verify-ca`, or `verify-full`); this does not prove the provider's certificate, network, or actual connection behavior. Prefer `verify-full` when provider CA trust permits.
- [ ] Generate independent staging secret values and store them only in the provider's protected environment/secret store. Never use `.env.example` values in staging.
- [ ] Configure a private, least-privilege runtime role; keep migration and backup privileges separate where supported. Restrict inbound database access to the application network, require TLS, and record a rotation owner.
- [ ] Configure shared/edge login throttling; local Django cache is process-local.
- [ ] Configure logs and alerts for app errors/availability, readiness, database capacity/connectivity, auth abuse, and backup failure. Redact credentials, cookies, CSRF tokens, request bodies, and invoice/customer details.
- [ ] Agree on data-retention, recovery contact, and measurable RPO/RTO targets. Current proposed targets in backup docs are not approved commitments.
- [ ] Run [staging-migration-preflight.md](staging-migration-preflight.md) against staging only.

## B. Configuration values to set

Names below are derived from current settings; values must be generated/approved for the selected environment. Set them in a protected provider secret/config UI, not in source control or a browser build.

- [ ] `DJANGO_ENVIRONMENT=staging`
- [ ] `DJANGO_DEBUG=false`
- [ ] `DJANGO_SECRET_KEY=<independent-long-random-secret>`
- [ ] `DJANGO_ALLOWED_HOSTS=<exact-backend-hostnames>`
- [ ] `FRONTEND_ORIGIN=<exact-https-frontend-origin>` — this becomes Django's trusted CSRF origin list.
- [ ] `DATABASE_URL=<staging-postgresql-url-with-provider-required-tls-options>` — keep its value private. Staging settings require PostgreSQL and `sslmode=require`, `verify-ca`, or `verify-full`; no live TLS connection or provider certificate validation was tested.
- [ ] `DJANGO_DATABASE_CONNECT_TIMEOUT=<positive-seconds>`; default is 5.
- [ ] `DJANGO_SECURE_SSL_REDIRECT=true`.
- [ ] `DJANGO_SECURE_HSTS_SECONDS=<approved-positive-duration>` only after HTTPS and trusted proxy behavior are verified. Keep `DJANGO_SECURE_HSTS_INCLUDE_SUBDOMAINS` and `DJANGO_SECURE_HSTS_PRELOAD` false unless every affected subdomain is HTTPS-ready and an owner explicitly accepts the long-lived browser consequences.
- [ ] `DJANGO_SECURE_PROXY_SSL_HEADER=<header,value>` only if the chosen trusted proxy overwrites that header. Never trust a client-controlled forwarded header.
- [ ] `DJANGO_SESSION_COOKIE_AGE=<approved-positive-seconds>` if changing the eight-hour default.
- [ ] Configure provider-generated environment-specific API routing so the browser still calls the same-origin `/api/` path. The Vite `VYAPARDESK_BACKEND_URL` is a development proxy setting, not a production API-base setting.
- [ ] Do not define `VITE_*` variables for secrets; Vite may embed them into public assets.

`.env` is for local development only and ignored by Git. Staging/production settings must not load the checkout `.env`.

## C. Build and startup (after provider selection)

Run locally for read-only tool validation only; these commands do not deploy:

```powershell
# backend/ — install only into an approved project virtual environment
python -m pip install -r requirements-runtime.txt
python manage.py check --settings=config.settings_test

# frontend/ — lockfile install and local production build
npm ci
npm run build
```

For hosted staging, adapt these steps to the provider's runtime and build process:

- [ ] Install dependencies from the committed backend manifest/lock and frontend lockfile; do not silently upgrade.
- [ ] Build `frontend/dist/` using `npm run build`.
- [ ] Run Django `collectstatic --noinput` into configured `STATIC_ROOT` if the selected static server needs Django admin/static assets.
- [ ] Select and pin a maintained production WSGI/ASGI server and process supervisor. The source exports `config.wsgi:application` and `config.asgi:application`; no production application-server dependency or process configuration is included. Do not use Django `runserver` for hosted staging.
- [ ] Bind Django privately/behind ingress. Serve SPA assets and route SPA paths with fallback to `index.html`; route `/api/`, `/admin/`, `/health/`, `/ready/`, and `/static/` appropriately. Do not expose source maps unless reviewed.
- [ ] Confirm the provider's HTTPS termination, origin TLS/proxy behavior, host headers, body size/timeouts, graceful restart, and process auto-restart. No provider-specific command is prescribed here.
- [ ] Ensure startup does not automatically migrate the real staging database. This repo's normal Django startup does not migrate; the Playwright harness does mutate its SQLite test DB.

## D. Post-deployment checks (synthetic accounts/data only)

- [ ] Confirm `/health/` reports process liveness without a database dependency and `/ready/` reports database readiness; confirm failures return generic responses and no stack/config details.
- [ ] Confirm the access gate rejects an unauthenticated visitor and allowlists only intended reviewers. Try direct origin access and confirm it is denied or network-private.
- [ ] Verify HTTPS, redirect behavior, trusted proxy handling, host validation, HSTS chosen policy, `Secure`/`HttpOnly`/`SameSite` cookies, and CSRF rejection for unsafe requests without a valid token.
- [ ] Test login, logout, session expiration, CSRF token acquisition, and login throttle. Confirm logs do not contain credentials, session IDs, CSRF tokens, full request bodies, or invoice payloads.
- [ ] Test two synthetic shop owners and cross-owner IDs for settings, draft/finalized invoices, lines, payments, reversals, dashboard and CSV export.
- [ ] Verify draft save/reopen/edit/delete; server-generated preview values; finalization/idempotency and conflicting reuse; financial-year numbering; cancellation reason/replacement; immutable snapshot after settings changes.
- [ ] Verify payment partial/multiple entry, overpayment rejection, full reversal audit fields, and that reversal does not imply a refund.
- [ ] Test print A4/80 mm/58 mm and saved historical values; test CSV formula-injection protection and date boundaries.
- [ ] Verify the production build contains no secrets and the runtime API route stays same-origin. Confirm no credentials appear in provider logs.
- [ ] Test DB unavailability: readiness should fail safely; application errors should be useful but not reveal internal detail.
- [ ] Test process restart and redeploy. Confirm persistent state is only in PostgreSQL/approved storage, not ephemeral local filesystem.
- [ ] Create a synthetic-data backup, verify integrity, restore into a **new isolated** DB, compare migration state, and run Django/application smoke checks there. Never restore over development or active staging.
- [ ] Record provider/runtime versions, migration state, backup timestamp, test outcomes, recovery contact, and any approved limitations.
- [ ] Confirm no real invoices or customer/shop personal data have been entered.

## E. Explicit stop conditions

Stop before migrations or accepting records if any of these apply: files needed for deployment are not safely versioned; staging URL is public without an access gate; backend origin bypasses the gate; database is shared with development, publicly open, non-TLS, or has broad credentials; `billing.0006` actor preflight finds null rows; migrations are not backed up/rehearsed; backup restore has not been verified; or a financial/GST behavior remains ambiguous.

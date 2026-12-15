# Security and reliability review

Review scope: Phases 1–9 implementation/configuration, authentication, authorization, billing, deployment settings and tests. This is an engineering review, not a penetration test or legal opinion.

## Confirmed controls

- Authentication uses Django sessions with `SessionAuthentication`; unsafe requests require CSRF. The session cookie is HttpOnly, SameSite=Lax, and Secure when `DEBUG=false`. The CSRF cookie is intentionally readable by the same-origin browser code and uses the same Secure/SameSite policy.
- Session expiry is configured for an eight-hour rolling inactivity window. A request refreshes expiry; a browser session can remain authenticated while actively used.
- Login failures use generic 401 responses and CSRF failures omit internal reasons. No password or request-body logging was found in application code. Rate-limit identifiers are HMAC-derived; passwords and request bodies are not cached.
- Invoice, payment, reversal, shop-settings, catalogue, dashboard, and export access is scoped to the authenticated owner/shop. Foreign invoice/payment/catalogue IDs return not found. Invoice and catalogue write serializers reject unknown/read-only fields. Catalogue list/search defaults to active rows and is bounded. An optional invoice-line catalogue UUID is resolved only inside the authenticated shop; no client shop ID is accepted. Saved source metadata is a protected foreign key, while invoice financial values remain copied snapshots rather than live catalogue reads.
- Finalization and payment creation lock the owning rows in a transaction. Database unique constraints protect invoice numbers, annual sequences, idempotency keys, and one-to-one reversals. Original payments and reversals are blocked from ordinary model instance update/delete and there are no such API endpoints.
- Finalized/cancelled invoice snapshots preserve saved financial values and shop details. Cancellation does not perform or imply a refund.
- CSV output apostrophe-prefixes formula-like values after leading whitespace/control characters and a byte-order mark.

## Hardening performed

- Staging/production settings skip checkout dotenv, require `DJANGO_DEBUG=false`, strong secret, explicit hosts, HTTPS CSRF origins, HTTPS redirect and positive HSTS. Secure cookies, content-type sniff protection, a strict referrer policy, and `X-Frame-Options: DENY` remain set.
- An eight-hour rolling session lifetime is explicit and tested.
- The credential-bearing `DATABASE_URL` is parsed from a lowercase module-local variable rather than published as a Django setting, preventing it from appearing as a named setting in development technical error pages. A regression test asserts that `settings.DATABASE_URL` is absent.
- CSV formula handling now covers BOM-prefixed formulas; regression tests cover it.
- Snapshot printing remains available if the payment-status request fails. The payment panel provides a retry action.
- Cancelled invoice lists select their replacement invoice in the main query rather than issuing a per-cancelled-row lookup.
- Every taxable invoice requires an explicitly selected place-of-supply code, including B2B invoices. A recipient GSTIN state is not assumed to equal the transaction's place of supply. The code is validated, stored, returned, and included in the immutable finalized snapshot.
- Catalogue input uses Decimal-string validation, database checks for non-negative prices and consistent category/rate pairs, server-side registration restrictions, and no hard-delete API. New catalogue invoice lines receive defaults from the owner-scoped server record. A nullable protected source FK supports draft reopen without recalculating copied values from a changed catalogue record; manual lines remain unlinked. Editing catalogue defaults does not mutate drafts or finalized snapshots.

## Residual security and release risks

- A cache-backed login throttle now returns generic 429 after five failed attempts for a username/address pair in 15 minutes. It uses default per-process LocMemCache and is not a distributed enforcement boundary; trusted-edge rate limiting remains required.
- There is no production host, TLS termination, reverse proxy, secret manager, logging/alerting stack, or deployment pipeline configured or tested in this repository.
- `/health/` is database-independent liveness; `/ready/` checks database access and returns generic status without exception detail. Deployment probe behavior is untested.
- During a local readiness check, a test-client request used a host rejected by `ALLOWED_HOSTS`; development `DEBUG` generated a detailed 400 page in captured command output. It may have included credential-bearing settings; no values were copied into source or documentation. The DSN exposure path was removed as above, and both the local Django key and configured PostgreSQL role credential were rotated afterward. Sanitized connection, Django database-check, and readiness-view checks passed. This incident demonstrates why DEBUG must remain disabled outside local development.
- The API and UI use same-origin `/api/` paths. A separate frontend/API origin is not configurable without additional work.
- The A4, 80 mm, and 58 mm print layouts now show invoice serial number and saved place-of-supply state name/code for inter-state taxable supplies. The implementation uses snapshot data. The rest of the current printout is still not a complete statutory tax invoice or bill of supply; see `billing-rules.md` for missing data fields and unsupported cases.
- Tax calculations only implement the documented application subset. They do not determine legal tax treatment, verify GST registration, or cover every place-of-supply exception. CBIC’s [IGST Act](https://cbic-gst.gov.in/hindi/IGST-bill-e.html) distinguishes intra-state/inter-state supply and contains destination-specific place-of-supply rules; the app must not be represented as universally GST-compliant.
- Dependency vulnerability advisories were not checked against live package registries. No dependencies were added as part of this review.

## PostgreSQL evidence

The PostgreSQL-specific suite was run in Phase 7 against a separate temporary PostgreSQL 18 cluster bound to loopback, not against the configured development service. It used a UUID-named temporary schema and dropped only that schema in teardown. The Phase 7 report records 2 passing concurrency tests. SQLite runs do not establish PostgreSQL locking behavior.



## Phase 9 operational findings

- Root `.env` loading is limited to `DJANGO_ENVIRONMENT=development`; staging/production settings require environment-provided secret/database/host/origin values and cannot silently inherit checkout credentials. Regression test verifies staging fails when `DATABASE_URL` is not injected.
- PostgreSQL configuration now applies Django connection health checks and a positive connect timeout (default five seconds). The local service now binds only to loopback with loopback-only SCRAM host rules. Local credential rotation was verified; provider-specific TLS, network restrictions, role grants, and failover have not been tested.
- Readiness responses disclose only `ready`/`not_ready`; database exception text is not returned. No production log handlers or alerting service are configured. Source review found no application logger/console output containing passwords or invoice request bodies; framework/hosting logs still need access controls and redaction review.
- Login throttling is test-covered locally but not production-reliable across workers with LocMemCache. Configure edge rules for per-IP bursts and credential abuse; block direct public access to the app. A shared cache/provider integration has not been selected.
- The settings/runbook/docs do not establish a production app server, static hosting, proxy, database readiness probe, backup scheduler or monitored alerts.
- Migration `billing.0006` changes payment/reversal actor references from nullable SET_NULL to non-null PROTECT. A staging database with null actor IDs can fail this migration; preflight as documented in `deployment-runbook.md`, and do not invent audit actors.

## Customer data isolation

Customer list, detail, update, activation, and invoice selection resolve the shop from the authenticated session. Client-supplied shop/owner fields are rejected; foreign customer UUIDs are not found. Search is bounded and paginated. Customer profiles are deactivated rather than hard-deleted, and invoices use a protected nullable source link plus separately copied customer fields. GSTIN validation is structural only and does not verify registration with a government service or infer transaction place of supply. Review role boundaries again if multi-user roles are introduced; v1 assumes one owner account per shop.


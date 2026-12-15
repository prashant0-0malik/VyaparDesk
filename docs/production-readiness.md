# Phase 8 release-readiness assessment

**Assessment date:** 27 October 2026
**Decision:** **Not ready for controlled staging until the high-priority operational blockers below are closed.** The code passes the local checks listed in [phase-8-report.md](phase-8-report.md), and Phase 7 records an isolated PostgreSQL recovery/concurrency drill. Neither is evidence of a configured or exercised deployment. This is not a production-readiness certification.

## Evidence and status meanings

“Verified” means checked in source or actually exercised in a documented isolated test. “Partially verified” means only some cases or a non-deployment environment were checked. “Requires deployment-specific configuration” means the repository cannot establish it. “Requires manual or professional review” means an operator or qualified GST professional must decide/validate. “Not implemented” means no application or deployment mechanism currently provides it.

## Readiness matrix

| Area | Severity | Status | Evidence and consequence / action |
|---|---|---|
| 1. Secret management | High | Partially verified | `DJANGO_ENVIRONMENT=staging/production` skips checkout `.env`; those modes require DEBUG=false. `.env.example` is development-only. No secret manager exists. Inject per-environment secrets and define access/rotation/recovery before staging. |
| 2. HTTPS and TLS | High | Requires deployment-specific configuration | Production settings require SSL redirect and positive HSTS. No TLS endpoint/certificate/proxy is configured or tested. Select TLS termination and verify origin-to-app transport. |
| 3. Allowed hosts and CSRF origins | High | Partially verified | Explicit environment settings are parsed; production rejects wildcard hosts and non-HTTPS trusted origins. A synthetic, process-only production settings probe ran; no real staging host exists. Configure exact host/origin values and test browser CSRF on HTTPS. |
| 4. Session and cookie security | Medium | Verified (source/tests), deployment-dependent | Session cookie is HttpOnly/Lax and Secure when DEBUG=false; CSRF cookie is intentionally JS-readable, Lax and Secure in production mode. Backend tests cover session/CSRF behavior. Verify through the actual TLS proxy before release. |
| 5. PostgreSQL credentials and network access | High | Requires deployment-specific configuration | `DATABASE_URL` is environment-driven; PostgreSQL uses a 5-second default connect timeout and Django connection health checks. Phase 7 tested an isolated PostgreSQL 18 cluster. Production credential rotation, verified TLS, network ACLs, and least-privilege roles remain unreviewed. |
| 6. Database migrations | High | Partially verified | Custom user is `accounts.User`; `accounts.0001_initial` precedes billing migrations. No migration drift was found under test settings. Fresh DB was migrated in Phase 7; no staging migration has been rehearsed. Back up and inspect migration plan before each release. |
| 7. Frontend static-file serving | High | Partially verified | Django production settings use WhiteNoise compressed-manifest storage; earlier synthetic `collectstatic --dry-run` completed. The Windows IIS template was removed with the abandoned LAN setup on 30 October 2026. Frontend hosting, proxy routing, TLS, and deep links require a new deployment design and verification. |
| 8. Backend process management | High | Partially implemented | Waitress remains in `backend/requirements-runtime.txt`. Windows service templates and installers were removed on 30 October 2026. Service identity, secret ACLs, automatic startup, and restart behavior remain deployment requirements. |
| 9. Health checks | Medium | Partially verified | `/health/` is database-independent liveness; `/ready/` runs `SELECT 1` and returns generic 200/503. SQLite tests cover both. Verify PostgreSQL/provider probe behavior in staging. |
| 10. Logging and error monitoring | High | Not implemented | No production LOGGING handlers, redaction policy, retention, alert routing, or error-monitoring integration is configured. Establish these without logging request bodies, credentials, GSTINs, or full customer details. |
| 11. Scheduled backups | High | Not implemented | The application has no backup scheduler. Configure a deployment-owned PostgreSQL backup job and alert on failure. |
| 12. Off-machine/separately protected backups | High | Not verified | Phase 7 dump/restore used synthetic data in a temporary local cluster. No remote, encrypted, separately permissioned backup target exists in this project. |
| 13. Backup retention | High | Requires deployment-specific configuration | No production retention policy is set. Approve daily/weekly/monthly retention, deletion controls, and legal/accounting retention requirements. |
| 14. Restore verification | High | Partially verified | Phase 7 records a successful synthetic PostgreSQL 18 dump, separate restore, Django check, migration/data counts, and fresh migrations. No production backup or real deployment restore was tested. Repeat on the chosen platform and on a schedule. |
| 15. Recovery objectives | High | Requires manual decision | No approved RPO/RTO exists. Proposed starting targets are in [backup-and-recovery.md](backup-and-recovery.md), explicitly pending approval. |
| 16. Owner isolation and authorization | Medium | Verified (source/tests) | Protected views resolve the current user's shop and scope invoice/payment/reversal/catalogue/dashboard/export queries; API tests exercise cross-owner access for catalogue items and invoices. No external penetration test was performed. |
| 17. CSV exports and data access | Medium | Verified (source/tests), limited scope | Export requires dates, scopes to the owner, and formula-prefix protects text. Backend tests cover ownership and formula-like values. Review exported columns and access policy with business owner. |
| 18. Deployment and rollback | High | Not implemented | No CI/CD, release artifact, migration gate, deployment automation, or tested staging rollback exists. Use the controlled manual runbook; prefer forward-fix or switch to a verified backup only after explicit data-owner approval. |
| 19. Dependency maintenance | Medium | Partially verified | Frontend has `package-lock.json`; backend runtime/development requirements remain range-based. The Windows-specific runtime lock was removed with the abandoned LAN setup. Historical local tests/build and `pip check` passed; these are not new cleanup verification results. A future release needs a reproducible lock, artifact verification, and dependency review. |
| 20. GST scope and printing | High | Requires professional review | Tests/source cover the documented limited calculation and snapshot-backed A4/80/58 mm layouts. The catalogue reuses those categories/rate constraints but does not classify supplies or extend GST scope. GST scope document lists missing statutory fields and transaction exceptions. Obtain qualified review; do not claim universal GST compliance. |
| 21. Login throttling | High | Partially verified | A cache-backed application guard returns 429 after 5 failed attempts for an account/address pair within 15 minutes and resets after success. Django LocMemCache is per process and clears on restart; reliable multi-worker enforcement still requires trusted-edge throttling and an operational cache/edge decision. |

## Findings by priority

### Critical blockers

- **None confirmed in this source and local test review.** This is not a declaration that the service is safe to expose publicly; deployment controls and external testing remain absent.

### High-priority blockers before any staging release

1. No customer Windows Server 2022 host, TLS certificate, exact production environment, protected secret mechanism, Windows service manager, IIS/ARR routing, or LAN firewall policy has been configured or rehearsed.
2. No operational backup scheduler, separately protected/off-machine storage, retention, failure alert, or approved RPO/RTO exists.
3. No production log/error monitoring, database readiness probe, or backup/disk alerting is configured.
4. A per-process login throttle now exists, but is not a distributed enforcement boundary. Put tested rate limiting at a trusted edge before public exposure; do not trust client-supplied forwarded headers.
5. Production PostgreSQL access restrictions, TLS, role grants, and secret rotation have not been verified.
6. The invoice output is a limited application document, not a universal statutory GST invoice/bill of supply. See [GST scope](gst-invoice-scope.md).

### Medium / lower priority

- Backend dependencies are range-based rather than reproducibly locked; frontend lockfile exists.
- Same-origin relative API paths are assumed; split frontend/API origins need code/config review and are not currently supported.
- `/health/` is liveness and `/ready/` is database readiness in the application; platform probes and alerting remain unconfigured.
- HSTS include-subdomains and preload must remain off unless every affected subdomain and preload eligibility have been deliberately reviewed. Preload can persist browser-side after server configuration changes; do not enable casually.
- No load, failover, real network interruption, or external dependency security audit was performed.

## Recommended small-application architecture

Use one browser origin: static React assets served by a TLS reverse proxy/static host, with `/api/` and `/admin/` routed privately to one Django application service; connect that service to PostgreSQL over a private, authenticated network. Keep PostgreSQL inaccessible from the public internet. Store secrets in the selected host's secret facility. Send structured, redacted logs to restricted storage. Keep encrypted backups in a separate account/location with independent access.

This avoids CORS/session complexity and matches the app's relative `/api/` calls. See [deployment-architecture.md](deployment-architecture.md) for alternatives and responsibilities. No provider is selected and no pricing is asserted.

## Release gate

Do not call a staging release controlled until the operator has configured HTTPS, hosts/origins, secrets, PostgreSQL access, process/static serving, readiness/monitoring, backups/alerts, and a staging database; rehearsed migrations/rollback; and passed the smoke tests in [deployment-runbook.md](deployment-runbook.md). Phases 8 and 9 performed no deployment.



## Phase 9 configuration notes

- Set `DJANGO_ENVIRONMENT=development` for local dotenv loading. Set it to `staging` or `production` in the hosting environment; those modes skip the checkout `.env`, require `DJANGO_DEBUG=false`, an explicit host list and an HTTPS frontend origin, and do not default credentials from the local file.
- PostgreSQL uses `conn_health_checks=True` and a positive `DJANGO_DATABASE_CONNECT_TIMEOUT` (default 5 seconds). Configure the provider's verified TLS mode in `DATABASE_URL`/its certificate configuration; private networking and role grants remain external setup.
- HSTS include-subdomains and preload remain disabled. Decide them only after verifying every affected host and the long-lived browser consequences.
- `/ready/` is a database readiness signal; it is not a substitute for hosting probes, database alerts, or a startup migration gate.

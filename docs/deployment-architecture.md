# Deployment architecture options

This is a planning document only. No provider, domain, service, or paid resource has been selected or created.

## Recommended shape

For a small single-shop billing application, start with a **single-origin, three-component deployment**:

1. **React static frontend:** build `frontend/dist/`; serve it from a static host or the same reverse proxy that fronts Django.
2. **Django application:** one modest web service running the existing Django application. Route `/api/`, `/admin/`, `/health/`, and `/static/` to/through it as appropriate. The app expects same-origin relative `/api/` requests.
3. **PostgreSQL:** managed PostgreSQL or a separately operated database on a private network. Allow inbound database traffic only from the application and approved administration paths.
4. **HTTPS termination:** terminate TLS at a trusted reverse proxy or hosting edge. The proxy must overwrite untrusted forwarded-protocol headers. Configure Django's proxy SSL header only after that behavior is verified.
5. **Secrets:** inject the Django key, database URL and any operational credentials through the selected host's secret mechanism. Do not copy the local `.env` into a deployment or browser bundle.
6. **Static assets:** serve the Vite build and run Django `collectstatic`. WhiteNoise is configured for Django static files outside debug mode. Frontend hosting and reverse-proxy configuration must be selected and tested in the next deployment design.
7. **Operations:** use a liveness probe plus a database-readiness check, restricted redacted logs, alerting, and scheduled encrypted backups stored separately from the primary database.

This shape matches the browser's session-cookie and CSRF model and avoids cross-origin credentials/CORS configuration.

## Hosting options

| Option | Operational complexity | Security/reliability responsibilities | Cost considerations |
|---|---|---|---|
| One virtual machine with reverse proxy, Django process, and PostgreSQL | Lowest component count, but requires OS, patch, TLS, service, disk, and backup administration | Operator owns database hardening, recovery, monitoring, firewall, upgrades, and availability. A single host is a single failure domain unless backups are separate. | Often fewer billed components, but operator time and recovery burden are material; pricing depends on provider and size. |
| Managed application service + managed PostgreSQL + static hosting | Moderate setup; clear component boundaries | Provider handles some platform/database operations, but owner still configures secrets, access, backups, restore drills, application security, and alerting. Verify TLS, network and backup semantics from provider documentation. | Multiple service charges; do not estimate without current provider/region/usage selection. |
| Split self-managed app and database servers | Higher setup and ongoing operations than one VM | Operator configures private network, patching, database replication/backup, TLS, monitoring, access roles and recovery across hosts. | More infrastructure and operator time; costs depend on sizing and region. |

Avoid Kubernetes and microservices: current scope has one Django app and a browser client, with no demonstrated scaling or organizational need for that operational overhead.

## Component responsibilities

- **HTTPS edge:** certificate renewal, HTTP-to-HTTPS redirect, request-size/time limits, trusted forwarding headers and optional edge login rate limiting. Must not expose the database.
- **Django:** session auth, CSRF, validation, owner authorization, authoritative financial calculations, migrations and HTTP responses. Keep `DEBUG=false`; exact hosts and HTTPS CSRF origins are environment-specific.
- **PostgreSQL:** durable state, constraints and row locks. Use a least-privilege application role, private access, provider-appropriate TLS verification, monitored capacity, and separately administered backup credentials.
- **Static host/proxy:** immutable frontend build assets and Django static assets. Cache hashed frontend assets; ensure index HTML and API paths are routed correctly.
- **Logging/monitoring:** access-controlled logs and error/latency/availability alerts. Do not record passwords, session/CSRF tokens, full request bodies, or unnecessary customer/GST details.
- **Backups:** schedule outside application request handling. Encrypt before or during transfer/storage, separate credentials from production DB credentials, verify archive integrity, alert on failures, and periodically restore to a disposable database.
- **Updates/rollback:** build an immutable release artifact, record source revision and migration set, back up, review migration plan, deploy to staging first, and keep a previous app artifact. Database rollback is not equivalent to application rollback; prefer forward repair unless an explicitly approved restore plan is used.

## Deployment configuration not supplied here

The attempted Windows LAN packaging and installation approach was withdrawn at the user's request on 30 October 2026. Its installers, release artifacts, IIS template, and Windows service template were removed. Waitress and production-mode WhiteNoise support remain in the application. No replacement deployment approach has been implemented. Customer networking, TLS, secret storage, process management, backups, and recovery still require a new design and verification.


## Phase 9 implementation status

The application now separates liveness (`/health/`) from DB readiness (`/ready/`). A positive PostgreSQL connect timeout and Django connection health checks are configured. A login throttle is implemented with Django's default process-local cache; it is defense-in-depth only. Configure edge throttling and prevent direct public access to Django. The code exposes WSGI/ASGI entry points but does not include a production server or supervisor; select and test those in a private Linux staging runtime. No hosting/provider or process service is selected here.

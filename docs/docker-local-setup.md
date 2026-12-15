# Local single-PC Docker setup

This is a local-only packaging path for a Windows 11 PC with Docker Desktop and Linux container support. It is not a LAN, staging, or production deployment. It binds the browser entry point to `127.0.0.1` only; PostgreSQL and Django have no host-published ports. The PostgreSQL data is stored in a persistent Docker volume.

## Start

From the repository folder in PowerShell:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\customer-tools\Start-VyaparDeskDocker.ps1
```

The script checks that Docker Compose and its engine are available, creates an ignored `.env.docker` file with fresh local secrets if needed, builds the frontend and backend images, starts PostgreSQL, applies the checked-in Django migrations, collects static files, and waits for the readiness URL. It does not read or alter the repository's `.env` file or any host PostgreSQL instance. The initial image build downloads base images and package dependencies, so Internet access is required for first setup.

The app is available at `https://localhost:8443`. Caddy creates a local certificate authority in the persistent `caddy_data` volume. The browser may warn until that local CA is trusted in the current Windows user certificate store. Trust only the certificate produced for this installation; do not disable browser certificate checks as a general workaround. For local UI testing only, the setup script's readiness probe skips certificate validation.

To trust this installation's local CA for the current Windows user, after setup completes:

```powershell
docker compose --env-file .env.docker cp web:/data/caddy/pki/authorities/local/root.crt "$env:TEMP\VyaparDeskLocalRoot.crt"
Import-Certificate -FilePath "$env:TEMP\VyaparDeskLocalRoot.crt" -CertStoreLocation Cert:\CurrentUser\Root
```

Only import the root certificate copied from this local Caddy container. This adds a trust anchor for the current Windows account. If the application is removed, the certificate can be removed from that account's **Current User > Trusted Root Certification Authorities** store after confirming it is the VyaparDesk local CA.

Create the first login account in an interactive PowerShell session:

```powershell
docker compose --env-file .env.docker exec backend python manage.py createsuperuser
```

Then sign in through the browser and complete Shop settings. The backend has no public registration endpoint, so account creation is an explicit setup step.

## Stop, restart, and preserve data

```powershell
docker compose --env-file .env.docker stop
docker compose --env-file .env.docker start
docker compose --env-file .env.docker ps
```

Stop containers with `stop`; ordinary `down` also preserves named volumes. **Do not run `docker compose down --volumes` or delete Docker volumes** unless the owner explicitly intends to erase all local VyaparDesk data. Back up the PostgreSQL volume before upgrades or moving this installation to another PC. A container image or source ZIP alone does not contain invoice records.

The local install uses HTTPS at the browser edge and secure session/CSRF cookies. Containers communicate over private Docker bridge networks; database traffic stays within the isolated Docker network. Waitress trusts forwarded HTTPS only from peers on its private frontend network, where only Caddy is attached. PostgreSQL is private to the internal Docker network and is not TLS-enabled; this is limited to same-host isolated container traffic and is not a staging/production database configuration. This setup is for one-PC local use only. It has no tested LAN access, automated backup, installer signing, customer upgrade/rollback automation, or support for production customer data. Perform and verify a backup before any upgrade, and keep real customer data out until a supported backup and recovery process is in place.

The backend starts by applying normal Django migrations. On first startup this initializes the new Docker database volume. On later image updates, migrations may update that volume; inspect release notes and take/verify a backup first. A failed migration stops backend startup without deleting the volume. Do not remove the volume to “fix” a migration failure.

## Diagnostics

```powershell
docker compose --env-file .env.docker ps
docker compose --env-file .env.docker logs --tail 100 backend
docker compose --env-file .env.docker logs --tail 100 web
docker compose --env-file .env.docker logs --tail 100 db
curl.exe --insecure --silent --show-error https://localhost:8443/health/
curl.exe --insecure --silent --show-error https://localhost:8443/ready/
```

Do not paste `.env.docker` contents into support messages. Logs should be reviewed before sharing and checked for business data.

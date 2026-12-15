# PostgreSQL backup and recovery

These commands are for Windows PowerShell and PostgreSQL 18. A database dump contains all rows in its source; use only a dedicated synthetic-data database for a recovery drill. Do not copy real customer or shop data into a test database. A successful archive listing is not proof of a successful backup or restore.

Backups contain PostgreSQL database objects and data. They do not contain this repository, `.env`, secret-manager values, PostgreSQL server configuration, or uploaded files. This application currently defines no uploaded-file/media storage. Preserve source/configuration separately and protect secrets through the approved secret manager; never put them in a dump transcript, command history, or documentation.

The commands use explicit user/database placeholders and `--password` so PostgreSQL prompts interactively. Never substitute a password into a command. A protected `PGPASSFILE` may be used instead; protect it with Windows ACLs and do not print it.

## Backup a synthetic-data database (PowerShell)

Use a purpose-built source database that contains synthetic records only. Run from the repository root and store the archive outside Git in an access-controlled location. Substitute the source database name and role, but not a password.

```powershell
$ErrorActionPreference = 'Stop'
$pgBin = 'C:\Program Files\PostgreSQL\18\bin'
$sourceDb = '<SYNTHETIC_SOURCE_DB>'
$dbUser = '<DB_USER>'
$backupDir = Join-Path $env:USERPROFILE 'VyaparDeskBackups'
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupFile = Join-Path $backupDir "vyapardesk-$stamp.dump"
if (Test-Path -LiteralPath $backupFile) { throw 'Refusing to overwrite an existing backup.' }

& (Join-Path $pgBin 'pg_dump.exe') --format=custom --password --host=127.0.0.1 --port=5432 --username=$dbUser --dbname=$sourceDb --file=$backupFile
if ($LASTEXITCODE -ne 0) { throw 'pg_dump failed; do not use this archive.' }
if (-not (Test-Path -LiteralPath $backupFile) -or (Get-Item -LiteralPath $backupFile).Length -le 0) { throw 'Backup file is missing or empty.' }

$listing = "$backupFile.list.txt"
& (Join-Path $pgBin 'pg_restore.exe') --list $backupFile | Set-Content -LiteralPath $listing -Encoding utf8
if ($LASTEXITCODE -ne 0) { throw 'Archive listing failed; do not use this archive.' }
if ((Get-Item -LiteralPath $listing).Length -le 0) { throw 'Archive listing is empty.' }
Get-FileHash -Algorithm SHA256 -LiteralPath $backupFile | Select-Object Algorithm, Hash
Get-Item -LiteralPath $backupFile, $listing | Select-Object Name, Length, LastWriteTime
```

The SHA-256 value helps detect later file corruption; it does not establish recoverability. Keep the archive and checksum together in protected storage. Never upload the archive to a public location.

## Restore into a separate empty database

An administrator must provision a uniquely named, empty disposable restore database owned by (or writable by) the restore role. The restore role must be able to create the database objects. Do not grant broad permanent privileges solely for this drill. Verify that the target name is not the development database and does not already exist. `createdb` intentionally fails if the name already exists. Do not use `--clean`, `--create`, or a development database as the target.

```powershell
$ErrorActionPreference = 'Stop'
$pgBin = 'C:\Program Files\PostgreSQL\18\bin'
$backupFile = 'C:\Users\<USER>\VyaparDeskBackups\<BACKUP_FILE>.dump'
$dbUser = '<DB_USER>'
$restoreDb = 'vyapardesk_restore_test_' + [guid]::NewGuid().ToString('N')
if (-not (Test-Path -LiteralPath $backupFile) -or (Get-Item -LiteralPath $backupFile).Length -le 0) { throw 'Backup is missing or empty.' }

& (Join-Path $pgBin 'createdb.exe') --password --host=127.0.0.1 --port=5432 --username=$dbUser --maintenance-db=postgres $restoreDb
if ($LASTEXITCODE -ne 0) { throw 'Could not create the new disposable restore database; no restore was attempted.' }

& (Join-Path $pgBin 'pg_restore.exe') --password --exit-on-error --no-owner --host=127.0.0.1 --port=5432 --username=$dbUser --dbname=$restoreDb $backupFile
if ($LASTEXITCODE -ne 0) { throw "Restore failed in $restoreDb. Keep the disposable database for investigation; do not point the application at it." }

& (Join-Path $pgBin 'psql.exe') --password --host=127.0.0.1 --port=5432 --username=$dbUser --dbname=$restoreDb --command='SELECT count(*) AS migration_rows FROM django_migrations;'
if ($LASTEXITCODE -ne 0) { throw 'Could not query migration history after restore.' }
& (Join-Path $pgBin 'psql.exe') --password --host=127.0.0.1 --port=5432 --username=$dbUser --dbname=$restoreDb --command="SELECT status, count(*) FROM billing_invoice GROUP BY status ORDER BY status;"
if ($LASTEXITCODE -ne 0) { throw 'Could not query invoice counts after restore.' }
```

Before treating the archive as recoverable, also compare the restored migration set with the source and run Django checks against the restore target. For that check, set `DATABASE_URL` only in the current PowerShell process to a password-free URL for `$restoreDb` and use a protected `PGPASSFILE` for authentication; do not print either environment variable. Run `python manage.py check --database default` and `python manage.py showmigrations --plan` from `backend/`. Confirm expected synthetic record counts without selecting or logging customer fields. Do not configure Django from the normal `.env` for this check unless the connection is explicitly overridden to the disposable restore database.

Keep the disposable database until the drill is reviewed. Cleanup is a separate destructive operation and is not part of this procedure: before a DBA drops it, independently verify the exact database name and confirm no application uses it. Never use a wildcard or drop the configured development database.

If backup, listing, restore, query, or Django verification fails, stop and preserve the archive and disposable target for diagnosis. A non-empty file or `pg_restore --list` alone is not a verified backup.

## Recovery and rollback

1. Stop application writes at the reverse proxy or maintenance layer and record the incident time.
2. Preserve the current state with a new backup before repair, if the source remains accessible.
3. Restore the last known-good archive into a separate database first; validate archive integrity, restore exit status, schema, migration history, synthetic or approved representative record counts, and application checks there.
4. Decide whether to repair forward or switch the application to a verified restored database. Obtain explicit operational approval before changing a live `DATABASE_URL` or replacing a live database.
5. Roll back application code independently where possible. Do not assume reversing a Django migration restores data safely.
6. Record the recovered backup timestamp, migration state, and payment/invoice records requiring reconciliation. A payment reversal is not a real-world refund.

## Migration safety

Before deployment, take and verify a backup, review `python manage.py migrate --plan`, inspect every migration, rehearse against a restored/staging database, and confirm recovery steps. Apply migrations in a controlled maintenance window if they could conflict with writes. Phase 7 successfully restored a synthetic backup and applied fresh migrations in an isolated temporary PostgreSQL 18 cluster; neither operation targeted the development database. A deployment-specific migration/restore rehearsal remains required before release.

## Deployment backup operations (Phase 8 planning)

The Phase 7 drill proves that the documented PostgreSQL archive/restore workflow worked with **synthetic records in an isolated PostgreSQL 18 temporary cluster**. It does not establish an automated, encrypted, off-machine backup service or recovery of production data. No backup scheduler is part of this application.

Before staging, the deployment owner must choose and operate a strategy with these controls:

- Schedule encrypted PostgreSQL backups outside the web request path (for example, a host scheduler or managed database backup facility). Confirm provider retention, point-in-time recovery, exportability, encryption at rest/in transit, and restore process from current official documentation after the provider is selected.
- Use a dedicated backup identity and separate storage account/container with least privilege; production application credentials must not be able to delete all backup generations. Limit restore access and audit it. Do not keep the only copy on the database host.
- Protect encryption keys independently from backup objects. Document key access, rotation, escrow/recovery, and incident revocation. Never place secrets or key material in the repository, logs, or dump filename.
- Define retention only after business/legal review. A proposed starting policy is 7 daily, 5 weekly, and 12 monthly restore points, subject to approval and applicable recordkeeping rules. Prevent automated retention from deleting the last known-good copy.
- Alert an accountable operator on missed/failed backups, unexpected size change, storage-capacity threshold, checksum/listing failure, and overdue restore exercise. A job should fail closed if the archive is absent/empty or overwriting a prior archive.
- Periodically restore into a newly provisioned disposable database, verify archive and migration history, run Django checks and safe synthetic/non-sensitive integrity queries, and record elapsed recovery time. Never use the development database as a restore target.
- Recover application source/build artifact, environment configuration, secrets, certificates, proxy settings, and any future uploaded files separately from PostgreSQL data. Current application source defines no uploaded media, but deployment additions must update this inventory.
- Keep the application release and schema migration history compatible with the backup generation. Test restores with the relevant application version; inspect migration plans before upgrades. A failed deployment should normally roll back the app artifact while preserving compatible schema, not blindly reverse migrations.

### Recovery objectives (proposals, not approved requirements)

No RPO/RTO is currently approved or measured. For discussion only, a small single-shop deployment might start with **RPO 24 hours** (maximum expected data loss since the last daily backup) and **RTO 8 business hours** (time to restore service), then tighten after business impact and operational cost are assessed. These are proposed targets, not achieved guarantees. Point-in-time recovery and a shorter RPO require provider-specific configuration and restore exercises. Obtain user/operator approval before treating any target as a service commitment.

The Phase 7 local drill used a temporary local cluster and a temporary dump artifact; it is not off-machine storage. The current documents contain commands for manual PowerShell backup/restore, not a scheduled production job. For the exact isolated Phase 7 evidence and commands, see [phase-7-verification.md](phase-7-verification.md). The future release sequence is in [deployment-runbook.md](deployment-runbook.md).



## Phase 9 status

No backup scheduler, encryption key service, remote storage, retention enforcement, failure alert, or provider integration was added or configured. The synthetic Phase 7 local PostgreSQL drill remains the only restore evidence; this phase did not rerun it and did not access the development database. The development log-ignore rules do not protect operational backups—staging must use separate storage permissions, encryption, retention and restore monitoring as described above.

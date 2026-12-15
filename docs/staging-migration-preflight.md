# Staging database and migration preflight

This is a **future operator procedure**. Nothing in this file was run against a database during the repository review. Do not point any command at the development database. Apply migrations only to an owner-approved, separately provisioned staging database containing synthetic data.

## 1. Preconditions

- [ ] Confirm that the deployment artifact contains all source and migrations. In the inspected checkout, migrations are local but untracked; resolve source preservation/versioning separately before a Git-based deploy.
- [ ] Identify the exact staging database and environment without printing its connection URL. Verify it is separate from development and production.
- [ ] Confirm the custom user model remains `accounts.User`; the initial `accounts.0001_initial` migration must be available/applied before dependent billing tables. Do not change the configured user model.
- [ ] Assign separate least-privilege runtime and migration roles if the provider supports them. Restrict DB ingress to the staging app network and require the provider's TLS connection mode.
- [ ] Announce a staging maintenance window and stop/disable staging writes for migration rehearsal.

## 2. Backup and verify it before migration

Before the rehearsal migration, create a provider-native snapshot or PostgreSQL dump for the **staging database only**. Record the timestamp, target identifier, application release, and migration state without recording the connection string or secret.

- [ ] Confirm the backup command/provider operation exited successfully and produced a non-empty artifact.
- [ ] Verify archive integrity (for `pg_dump -Fc`, run `pg_restore --list` and check its exit status and non-empty listing).
- [ ] Verify recoverability by restoring to a new, uniquely named, isolated disposable database with synthetic data. Do not use `--clean` or overwrite the source.
- [ ] Compare restored migration history and safe synthetic row counts, then run Django checks against that restore target.
- [ ] Preserve the known-good backup and restore target through the rehearsal. A file existing or listing successfully alone does not prove restore success.
- [ ] Do not proceed if the backup/restore check fails. Investigate without deleting the source or prior artifacts.

See [backup-and-recovery.md](backup-and-recovery.md) for the manual PostgreSQL PowerShell procedure and recovery cautions.

## 3. Read-only migration-state and data preflight

From `backend/`, with `DJANGO_SETTINGS_MODULE=config.settings` and the protected environment configured to point only to the approved staging database:

```powershell
python manage.py check --deploy
python manage.py showmigrations --plan --database default
python manage.py migrate --plan --database default
python manage.py migrate --check --database default
python manage.py makemigrations --check --dry-run
```

These commands report settings, recorded/unapplied migrations, a proposed plan, and model/migration consistency; they are preflight only. `showmigrations`, `migrate --plan`, and `migrate --check` may connect to the configured database but do not apply schema changes. Confirm the configured target is staging before using them. The local review did not query development migration history.

Review each migration file and its dependencies. Current local latest migrations are `accounts.0001_initial` and `billing.0006_alter_invoicepayment_recorded_by_and_more`. The latter changes `InvoicePayment.recorded_by` and `PaymentReversal.reversed_by` to non-null `PROTECT` references. For an already-used staging database, run this read-only query in the staging database:

```sql
SELECT
  (SELECT count(*) FROM billing_invoicepayment WHERE recorded_by_id IS NULL) AS payments_without_actor,
  (SELECT count(*) FROM billing_paymentreversal WHERE reversed_by_id IS NULL) AS reversals_without_actor;
```

If either count is non-zero, **stop**. Do not invent an actor, edit existing audit history, or apply `billing.0006`. Make an explicit audited data-correction decision and migration plan first. A fresh empty staging database should have no such records, but verify rather than assume.

## 4. Apply only after explicit staging approval

After backup verification, review, preflight, and approval:

```powershell
python manage.py migrate --noinput --database default
```

Run this only while the active protected environment points to the approved staging DB. Do not include development credentials in shell history or logs. Avoid broad/wildcard connection overrides. Do not apply this command as part of app startup.

## 5. Post-migration verification

Against staging only:

```powershell
python manage.py check --deploy
python manage.py showmigrations --plan --database default
python manage.py migrate --check --database default
python manage.py check --database default
```

Then run the approved staging smoke suite with synthetic accounts: login/logout/CSRF, owner isolation, draft and preview, idempotent finalization, sequence/date behavior, snapshot stability, cancellation, payment/reversal, dashboard/export, and A4/80 mm/58 mm print rendering. Verify `/health/` and `/ready/`, HTTPS/cookies, access gate and origin-bypass denial. Record exact outcomes; SQLite tests do not establish PostgreSQL locking/concurrency behavior.

## 6. Failure and rollback plan

1. On failure, stop staging writes at ingress/process level and retain logs with credentials, cookies, request bodies, and invoice data redacted.
2. Preserve the failed database state and migration error for diagnosis; do not rerun blindly and do not delete database/artifacts.
3. Inspect the failed migration, `django_migrations` state, database constraints, and provider logs read-only. Decide with the operator whether a forward-fix is safest.
4. Roll back the application release only if that code supports the current schema. **Application rollback does not reverse a database migration.**
5. Reversing migrations is not equivalent to restoring a database: reverse operations can drop tables, columns, payment history, or information that cannot be reconstructed. Prefer a forward fix when schema/data changes have already committed.
6. If data restoration is required, restore the verified backup to a separate new database first, validate it, then obtain explicit approval before changing the staging connection. Never restore over development or production.
7. Verify application, migration, invoice/payment counts from synthetic records, auth/access controls, and readiness before reopening staging.

Do not accept real business data until a deployment-specific backup and isolated restore exercise has been successfully completed and reviewed.

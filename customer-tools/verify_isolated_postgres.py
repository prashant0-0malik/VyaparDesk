"""Approved synthetic PostgreSQL drill. Never uses the checkout .env or existing cluster."""

import argparse
import csv
import hashlib
import json
import os
import secrets
import socket
import subprocess
import sys
from pathlib import Path
from urllib.parse import quote, urlencode


def seed():
    backend = Path(__file__).resolve().parents[1] / "backend"
    if str(backend) not in sys.path:
        sys.path.insert(0, str(backend))
    import django

    django.setup()
    from django.conf import settings
    from django.utils import timezone

    from apps.accounts.models import Shop, User
    from apps.billing.payments import record_payment
    from apps.billing.serializers import InvoiceWriteSerializer
    from apps.billing.services import create_draft, finalize_invoice

    assert settings.AUTH_USER_MODEL == "accounts.User"
    user = User.objects.create_user(username="recovery-synthetic-owner")
    shop = Shop.objects.create(owner=user, shop_name="Synthetic Recovery Shop",
                               is_gst_registered=True, gstin="27AAPFU0939F1ZV")
    serializer = InvoiceWriteSerializer(data={
        "invoice_date": timezone.localdate().isoformat(), "place_of_supply": "27",
        "pricing_mode": "tax_exclusive", "customer_name": "Synthetic customer",
        "customer_address": "Synthetic address",
        "lines": [{"description": "Synthetic item", "quantity": "1.000",
                   "unit_price": "100.0000", "discount_type": "none",
                   "discount_value": "0.00", "tax_category": "taxable", "tax_rate": "18.00"}],
    }, context={"shop": shop})
    serializer.is_valid(raise_exception=True)
    draft = create_draft(shop, user, serializer.validated_data)
    finalize_invoice(shop.pk, user, draft.public_id, "synthetic-recovery-key")
    from decimal import Decimal

    paid = record_payment(shop_id=shop.pk, invoice_public_id=draft.public_id,
                          actor=user, amount=Decimal("30.00"), method="cash")
    assert paid["balance_due"] == "88.00"
    print("Synthetic finalized invoice and partial payment created.")


def drill(work, pg_bin, port, tls_cert=None, tls_key=None, tls_ca=None, test_python=None):
    import psycopg
    from psycopg import sql

    repository = Path(__file__).resolve().parents[1]
    work = work.resolve()
    pg_bin = Path(pg_bin).resolve(strict=True)
    if not pg_bin.is_dir():
        raise ValueError("PostgreSQL binary directory is unavailable")
    test_python = Path(test_python).resolve(strict=True) if test_python else Path(sys.executable)
    if not work.is_relative_to(repository / "tmp"):
        raise ValueError("Test work must be a new directory below repository/tmp")
    with socket.socket() as probe:
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        probe.bind(("127.0.0.1", port))
    work.mkdir(parents=True, exist_ok=False)
    identity = subprocess.check_output(["whoami", "/user", "/fo", "csv", "/nh"], text=True)
    sid = next(csv.reader(identity.splitlines()))[1]
    if not sid.startswith("S-1-"):
        raise RuntimeError("Could not establish Windows file owner")
    subprocess.run(["icacls", str(work), "/inheritance:r", "/grant:r",
                    f"*{sid}:(OI)(CI)F", "*S-1-5-18:(OI)(CI)F"],
                   check=True, capture_output=True, timeout=15)
    cluster = work / "cluster"
    password = secrets.token_urlsafe(40)
    password_file = work / "synthetic-initdb-password.txt"
    with password_file.open("x") as stream:
        stream.write(password + "\n")
    env = os.environ.copy()
    # Exclude inherited libpq connection/option settings from all child tools.
    env = {key: value for key, value in env.items() if not key.upper().startswith("PG")}
    tls_files = (tls_cert, tls_key, tls_ca)
    if any(tls_files) and not all(tls_files):
        raise ValueError("TLS requires a certificate, private key and CA certificate")
    tls_enabled = all(tls_files)
    env.update(
        PGHOST="localhost" if tls_enabled else "127.0.0.1",
        PGPORT=str(port), PGUSER="vd_drill_admin", PGPASSWORD=password,
        PGSSLMODE="verify-full" if tls_enabled else "disable",
        PGCONNECT_TIMEOUT="5", PYTHON_DOTENV_DISABLED="1",
        DJANGO_SETTINGS_MODULE="config.settings", DJANGO_ENVIRONMENT="development",
        DJANGO_DEBUG="true", DJANGO_SECRET_KEY=secrets.token_urlsafe(64),
        DJANGO_ALLOWED_HOSTS="localhost,testserver",
        FRONTEND_ORIGIN="http://localhost:5173",
    )
    if tls_enabled:
        env["PGSSLROOTCERT"] = str(tls_ca.resolve())
    host = "localhost" if tls_enabled else "127.0.0.1"
    base = f"postgresql://vd_drill_admin:{password}@{host}:{port}/"
    ssl_query = ""
    if tls_enabled:
        ssl_query = "?" + urlencode({"sslmode": "verify-full",
                                     "sslrootcert": str(tls_ca.resolve())},
                                    quote_via=quote, safe="")

    def database_url(name):
        return base + name + ssl_query

    env["DATABASE_URL"] = database_url("vd_drill_source")

    def execute(label, command, *, input_text=None, timeout=120):
        if label == "start":
            # Windows postgres can inherit pg_ctl's pipe handles, preventing
            # communicate() from reaching EOF for the lifetime of the server.
            result = subprocess.run(command, cwd=repository / "backend", env=env,
                                    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                    stderr=subprocess.DEVNULL, text=True, timeout=timeout)
        else:
            result = subprocess.run(command, cwd=repository / "backend", env=env,
                                    input=input_text, text=True, capture_output=True,
                                    timeout=timeout)
        # Synthetic output only, with generated connection credentials redacted.
        output = ((result.stdout or "") + (result.stderr or "")).replace(password, "[redacted]")
        output = output.replace(env["DJANGO_SECRET_KEY"], "[redacted]")
        with (work / (label + ".log")).open("x", encoding="utf-8") as stream:
            stream.write(output)
        if result.returncode:
            raise RuntimeError(f"{label} failed; inspect its redacted test log")
        print(f"PASS: {label}", flush=True)
        return output

    def connect(database):
        return psycopg.connect(host=host, port=port, user="vd_drill_admin",
                               password=password, dbname=database,
                               sslmode="verify-full" if tls_enabled else "disable",
                               sslrootcert=str(tls_ca.resolve()) if tls_enabled else None,
                               connect_timeout=5, autocommit=True)

    def fingerprint(database):
        counts, digest = {}, hashlib.sha256()
        with connect(database) as conn:
            tables = conn.execute("SELECT tablename FROM pg_tables WHERE schemaname='public' "
                                  "ORDER BY tablename").fetchall()
            for (table,) in tables:
                if not table.startswith(("accounts_", "billing_", "django_migrations")):
                    continue
                rows = conn.execute(sql.SQL("SELECT row_to_json(t)::text FROM {} t ORDER BY id")
                                    .format(sql.Identifier(table))).fetchall()
                counts[table] = len(rows)
                digest.update(json.dumps([table, rows]).encode())
        return {"counts": counts, "sha256": digest.hexdigest()}

    started = False
    try:
        execute("initdb", [str(pg_bin / "initdb.exe"), "-D", str(cluster),
                "--username=vd_drill_admin", "--auth=scram-sha-256",
                "--pwfile=" + str(password_file),
                "--encoding=UTF8", "--no-locale", "--no-instructions"])
        # Only this new cluster's configuration is changed. No trust authentication.
        with (cluster / "postgresql.conf").open("a") as stream:
            stream.write(f"\nlisten_addresses='127.0.0.1'\nport={port}\n")
            if tls_enabled:
                cert_path = str(tls_cert.resolve()).replace("\\", "/").replace("'", "''")
                key_path = str(tls_key.resolve()).replace("\\", "/").replace("'", "''")
                stream.write(
                    f"ssl=on\nssl_cert_file='{cert_path}'\nssl_key_file='{key_path}'\n"
                )
            else:
                stream.write("ssl=off\n")
        execute("start", [str(pg_bin / "pg_ctl.exe"), "-D", str(cluster), "-l",
                           str(work / "postgres.log"), "-w", "-t", "30", "start"])
        started = True
        with connect("postgres") as conn:
            actual = conn.execute("SHOW data_directory").fetchone()[0]
            assert Path(actual).resolve() == cluster
            if tls_enabled:
                assert conn.execute(
                    "SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()"
                ).fetchone()[0] is True
            for name in ("vd_drill_source", "vd_drill_restore"):
                conn.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
        python = sys.executable
        execute("migrate-fresh", [python, "manage.py", "migrate", "--noinput"])
        execute("check-fresh", [python, "manage.py", "check"])
        execute("migration-drift", [python, "manage.py", "makemigrations", "--check", "--dry-run"])
        concurrency = execute("concurrency", [str(test_python), "-m", "pytest", "-c", "pytest-postgres.ini",
                              "apps/billing/tests/test_postgres_concurrency.py", "-q"], timeout=180)
        assert "2 passed" in concurrency and "skipped" not in concurrency
        execute("seed", [python, str(Path(__file__).resolve()), "--seed"])
        before = fingerprint("vd_drill_source")
        assert before["counts"]["billing_invoice"] == 1
        assert before["counts"]["billing_invoicepayment"] == 1
        dump = work / "synthetic.dump"
        execute("backup", [str(pg_bin / "pg_dump.exe"), "-Fc", "-d", "vd_drill_source",
                           "-f", str(dump)])
        assert dump.stat().st_size > 0
        execute("backup-list", [str(pg_bin / "pg_restore.exe"), "--list", str(dump)])
        execute("restore", [str(pg_bin / "pg_restore.exe"), "--exit-on-error", "--no-owner",
                            "-d", "vd_drill_restore", str(dump)])
        after = fingerprint("vd_drill_restore")
        assert before == after
        env["DATABASE_URL"] = database_url("vd_drill_restore")
        execute("check-restored", [python, "manage.py", "check"])
        execute("migrations-restored", [python, "manage.py", "migrate", "--check"])
        report = {"python": sys.version.split()[0], "port": port,
                  "postgres": subprocess.check_output([str(pg_bin / "postgres.exe"), "--version"],
                                                      text=True).strip(),
                  "fingerprint": before, "backup_bytes": dump.stat().st_size,
                  "backup_sha256": hashlib.sha256(dump.read_bytes()).hexdigest(),
                  "concurrency": "2 passed", "restored_data_matches": True,
                  "tls_tested": tls_enabled, "tls_verify_full": tls_enabled,
                  "existing_database_accessed": False}
        (work / "result.json").write_text(json.dumps(report, indent=2))
        print("PASS: restored application records and migration history match source.", flush=True)
    finally:
        if started or (cluster / "postmaster.pid").exists():
            execute("stop", [str(pg_bin / "pg_ctl.exe"), "-D", str(cluster),
                             "-m", "fast", "-w", "-t", "30", "stop"])
        print("Synthetic artifacts retained; no service registered.", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", action="store_true")
    parser.add_argument("--work", type=Path)
    parser.add_argument("--pg-bin", type=Path)
    parser.add_argument("--port", type=int, default=55441)
    parser.add_argument("--tls-cert", type=Path)
    parser.add_argument("--tls-key", type=Path)
    parser.add_argument("--tls-ca", type=Path)
    parser.add_argument("--test-python", type=Path,
                        help="Optional isolated Python environment containing pytest")
    args = parser.parse_args()
    if args.seed:
        seed()
    elif args.work and args.pg_bin and 1024 <= args.port <= 65535 and args.port != 5432:
        drill(args.work, args.pg_bin, args.port, args.tls_cert, args.tls_key, args.tls_ca,
              args.test_python)
    else:
        parser.error("Provide a new work directory, PostgreSQL binaries and a non-5432 port")

import os
import subprocess
import sys
from pathlib import Path
from unittest.mock import patch

import pytest
from django.conf import settings
from django.db import OperationalError
from django.test import Client

pytestmark = pytest.mark.django_db


def test_raw_database_url_is_not_published_as_a_django_setting():
    # Django DEBUG error pages render settings values. Keep the credential-bearing
    # connection URL as a local variable so it cannot appear in that settings dump.
    assert not hasattr(settings, "DATABASE_URL")


def test_liveness_does_not_depend_on_database():
    client = Client()

    with patch("config.urls.connection.cursor", side_effect=OperationalError("private detail")):
        response = client.get("/health/")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_readiness_checks_database_and_returns_generic_failure():
    client = Client()

    ready = client.get("/ready/")
    assert ready.status_code == 200
    assert ready.json() == {"status": "ready"}

    with patch("config.urls.connection.cursor", side_effect=OperationalError("private detail")):
        unavailable = client.get("/ready/")

    assert unavailable.status_code == 503
    assert unavailable.json() == {"status": "not_ready"}
    assert b"private detail" not in unavailable.content


def test_staging_settings_do_not_fall_back_to_checkout_dotenv():
    backend_dir = Path(__file__).resolve().parent.parent
    environment = os.environ.copy()
    environment.update(
        {
            "DJANGO_ENVIRONMENT": "staging",
            "DJANGO_SETTINGS_MODULE": "config.settings",
            "DJANGO_DEBUG": "false",
            "DJANGO_SECRET_KEY": "x" * 64,
            "DJANGO_ALLOWED_HOSTS": "staging.example.test",
            "FRONTEND_ORIGIN": "https://staging.example.test",
            "DJANGO_SECURE_SSL_REDIRECT": "true",
            "DJANGO_SECURE_PROXY_SSL_HEADER": "HTTP_X_FORWARDED_PROTO,https",
            "DJANGO_SECURE_HSTS_SECONDS": "3600",
        }
    )
    environment.pop("DATABASE_URL", None)

    result = subprocess.run(
        [sys.executable, "-c", "import config.settings"],
        cwd=backend_dir,
        env=environment,
        capture_output=True,
        text=True,
        check=False,
    )

    assert result.returncode != 0
    assert "DATABASE_URL must be set" in result.stderr


def test_debug_false_never_falls_back_to_checkout_dotenv():
    backend_dir = Path(__file__).resolve().parent.parent
    environment = os.environ.copy()
    environment.update(
        {
            "DJANGO_ENVIRONMENT": "development",
            "DJANGO_DEBUG": "false",
            "DJANGO_SECRET_KEY": "x" * 64,
            "DJANGO_ALLOWED_HOSTS": "staging.example.test",
            "FRONTEND_ORIGIN": "https://staging.example.test",
            "DJANGO_SECURE_SSL_REDIRECT": "true",
            "DJANGO_SECURE_HSTS_SECONDS": "3600",
        }
    )
    environment.pop("DATABASE_URL", None)

    result = subprocess.run(
        [sys.executable, "-c", "import config.settings"],
        cwd=backend_dir,
        env=environment,
        capture_output=True,
        text=True,
        check=False,
    )

    assert result.returncode != 0
    assert "DATABASE_URL must be set" in result.stderr


@pytest.mark.parametrize(
    ("database_url", "expected_error"),
    [
        (
            "sqlite:///staging.sqlite3",
            "Staging and production require a PostgreSQL DATABASE_URL.",
        ),
        (
            "postgresql://test:placeholder@db.invalid/vyapardesk?sslmode=prefer",
            "Staging and production DATABASE_URL must require TLS",
        ),
    ],
)
def test_staging_rejects_non_postgresql_or_non_tls_database_urls(
    database_url, expected_error
):
    backend_dir = Path(__file__).resolve().parent.parent
    environment = os.environ.copy()
    environment.update(
        {
            "DJANGO_ENVIRONMENT": "staging",
            "DJANGO_DEBUG": "false",
            "DJANGO_SECRET_KEY": "x" * 64,
            "DJANGO_ALLOWED_HOSTS": "staging.example.test",
            "FRONTEND_ORIGIN": "https://staging.example.test",
            "DJANGO_SECURE_SSL_REDIRECT": "true",
            "DJANGO_SECURE_HSTS_SECONDS": "3600",
            "DATABASE_URL": database_url,
        }
    )

    result = subprocess.run(
        [sys.executable, "-c", "import config.settings"],
        cwd=backend_dir,
        env=environment,
        capture_output=True,
        text=True,
        check=False,
    )

    assert result.returncode != 0
    assert expected_error in result.stderr
    assert "placeholder" not in result.stderr


def test_staging_accepts_postgresql_with_tls_without_connecting():
    backend_dir = Path(__file__).resolve().parent.parent
    environment = os.environ.copy()
    environment.update(
        {
            "DJANGO_ENVIRONMENT": "staging",
            "DJANGO_SETTINGS_MODULE": "config.settings",
            "DJANGO_DEBUG": "false",
            "DJANGO_SECRET_KEY": "x" * 64,
            "DJANGO_ALLOWED_HOSTS": "staging.example.test",
            "FRONTEND_ORIGIN": "https://staging.example.test",
            "DJANGO_SECURE_SSL_REDIRECT": "true",
            "DJANGO_SECURE_PROXY_SSL_HEADER": "HTTP_X_FORWARDED_PROTO,https",
            "DJANGO_SECURE_HSTS_SECONDS": "3600",
            "DATABASE_URL": (
                "postgresql://test:placeholder@db.invalid/vyapardesk?sslmode=require"
            ),
        }
    )

    result = subprocess.run(
        [
            sys.executable,
            "-c",
            (
                "import config.settings as s; "
                "import tempfile, sys; from pathlib import Path; "
                "s.STATIC_ROOT = Path(tempfile.mkdtemp(" 
                "prefix='vyapardesk-test-static-', dir=Path(sys.prefix))); "
                "import django; django.setup(); "
                "from django.core.management import call_command; "
                "call_command('collectstatic', interactive=False, verbosity=0); "
                "from django.test import Client; c = Client(); "
                "secure = c.get('/health/', HTTP_HOST='staging.example.test', "
                "HTTP_X_FORWARDED_PROTO='https'); "
                "assert secure.status_code == 200; "
                "assert secure['Strict-Transport-Security'].startswith('max-age=3600'); "
                "plain = c.get('/health/', HTTP_HOST='staging.example.test'); "
                "assert plain.status_code == 301; "
                "static = c.get('/static/admin/css/base.css', "
                "HTTP_HOST='staging.example.test', HTTP_X_FORWARDED_PROTO='https'); "
                "assert static.status_code == 200; "
                "assert s.MIDDLEWARE[1] == 'whitenoise.middleware.WhiteNoiseMiddleware'; "
                "assert s.STORAGES['staticfiles']['BACKEND'] == "
                "'whitenoise.storage.CompressedManifestStaticFilesStorage'"
            ),
        ],
        cwd=backend_dir,
        env=environment,
        capture_output=True,
        text=True,
        check=False,
    )

    assert result.returncode == 0, result.stderr

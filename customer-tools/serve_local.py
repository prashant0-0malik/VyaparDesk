"""Dedicated single-PC backend entry point; no provisioning or migration side effects."""

import os
import sys
from pathlib import Path
from urllib.parse import urlsplit


def validate_local_environment(environ):
    required = {
        "DJANGO_ENVIRONMENT": "production",
        "DJANGO_DEBUG": "false",
        "DJANGO_ALLOWED_HOSTS": "localhost",
        "FRONTEND_ORIGIN": "https://localhost:8443",
        "DJANGO_SECURE_SSL_REDIRECT": "true",
        "DJANGO_SECURE_PROXY_SSL_HEADER": "HTTP_X_FORWARDED_PROTO,https",
    }
    if any(environ.get(key) != value for key, value in required.items()):
        raise ValueError("Local production settings are missing or inconsistent")
    if environ.get("DJANGO_SETTINGS_MODULE", "config.settings") != "config.settings":
        raise ValueError("Only the normal application settings module is permitted")
    try:
        database = urlsplit(environ.get("DATABASE_URL", ""))
        dedicated = (
            database.scheme in {"postgres", "postgresql"}
            and database.hostname == "localhost"
            and database.port == 55432
            and database.path == "/vyapardesk_local"
            and database.username == "vyapardesk_app"
            and bool(database.password)
            and not database.fragment
        )
        # Do not allow libpq query options to override endpoint/identity selection.
        from urllib.parse import parse_qs

        options = parse_qs(database.query, keep_blank_values=True, strict_parsing=True)
        allowed_options = {"sslmode", "sslrootcert"}
        dedicated = dedicated and set(options).issubset(allowed_options)
        dedicated = dedicated and all(len(values) == 1 for values in options.values())
        dedicated = dedicated and options.get("sslmode") == ["verify-full"]
        dedicated = dedicated and bool(options.get("sslrootcert", [""])[0])
    except (ValueError, TypeError):
        raise ValueError("Invalid dedicated database configuration") from None
    if not dedicated:
        raise ValueError("Use only the separately provisioned local application database")


def run(environ, get_application, serve):
    validate_local_environment(environ)
    application = get_application()  # Django enforces remaining production controls.
    serve(
        application,
        host="127.0.0.1",
        port=18000,
        threads=4,
        trusted_proxy="127.0.0.1",
        trusted_proxy_count=1,
        trusted_proxy_headers={"x-forwarded-proto"},
        clear_untrusted_proxy_headers=True,
        expose_tracebacks=False,
    )


if __name__ == "__main__":
    # This entry point sits next to the packaged backend/ directory.
    backend = Path(__file__).resolve().parent.parent / "backend"
    sys.path.insert(0, str(backend))
    try:
        validate_local_environment(os.environ)
        os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
        from django.core.wsgi import get_wsgi_application
        from waitress import serve

        run(os.environ, get_wsgi_application, serve)
    except KeyboardInterrupt:
        pass
    except Exception:
        # Do not expose secret-bearing settings or connection exception details.
        raise SystemExit("Local backend startup failed. Review protected configuration and ports.")

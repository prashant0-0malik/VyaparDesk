"""Environment-driven Django settings for local development and deployment."""
import os
from pathlib import Path
from urllib.parse import urlsplit

import dj_database_url
from django.core.exceptions import ImproperlyConfigured
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent

DJANGO_ENVIRONMENT = os.environ.get("DJANGO_ENVIRONMENT", "development").strip().lower()
if DJANGO_ENVIRONMENT not in {"development", "staging", "production"}:
    raise ImproperlyConfigured(
        "DJANGO_ENVIRONMENT must be development, staging, or production."
    )

# A local dotenv file is a development convenience only. Explicit staging and
# production environments never fall back to credentials in the checkout.
dotenv_enabled = (
    DJANGO_ENVIRONMENT == "development"
    and os.environ.get("DJANGO_DEBUG", "true").strip().lower() != "false"
)
if dotenv_enabled:
    load_dotenv(BASE_DIR.parent / ".env", override=False)

def env_bool(name, default):
    value = os.environ.get(name)
    if value is None:
        return default
    normalized = value.strip().lower()
    if normalized not in {"true", "false"}:
        raise ImproperlyConfigured(f"{name} must be 'true' or 'false'.")
    return normalized == "true"


SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "")
DEBUG = env_bool("DJANGO_DEBUG", DJANGO_ENVIRONMENT == "development")
if DJANGO_ENVIRONMENT != "development" and DEBUG:
    raise ImproperlyConfigured("DJANGO_DEBUG must be false outside development.")
if not SECRET_KEY:
    raise RuntimeError("DJANGO_SECRET_KEY must be set; see .env.example")

ALLOWED_HOSTS = [host.strip() for host in os.environ.get(
    "DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1"
).split(",") if host.strip()]
CSRF_TRUSTED_ORIGINS = [origin.strip() for origin in os.environ.get(
    "FRONTEND_ORIGIN", "http://localhost:5173"
).split(",") if origin.strip()]

SECURE_SSL_REDIRECT = env_bool("DJANGO_SECURE_SSL_REDIRECT", not DEBUG)
SECURE_HSTS_SECONDS = int(os.environ.get("DJANGO_SECURE_HSTS_SECONDS", "0"))
SECURE_HSTS_INCLUDE_SUBDOMAINS = env_bool(
    "DJANGO_SECURE_HSTS_INCLUDE_SUBDOMAINS", False
)
SECURE_HSTS_PRELOAD = env_bool("DJANGO_SECURE_HSTS_PRELOAD", False)
proxy_ssl_header = os.environ.get("DJANGO_SECURE_PROXY_SSL_HEADER", "").strip()
if proxy_ssl_header:
    proxy_header_parts = tuple(part.strip() for part in proxy_ssl_header.split(","))
    if len(proxy_header_parts) != 2 or not proxy_header_parts[0].startswith("HTTP_"):
        raise ImproperlyConfigured(
            "DJANGO_SECURE_PROXY_SSL_HEADER must be 'HTTP_HEADER_NAME,https-value'."
        )
    SECURE_PROXY_SSL_HEADER = proxy_header_parts
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "strict-origin-when-cross-origin"
X_FRAME_OPTIONS = "DENY"

if not DEBUG:
    if len(SECRET_KEY) < 50 or any(
        marker in SECRET_KEY.lower()
        for marker in ("replace-me", "replace-with", "change-me", "django-insecure")
    ):
        raise ImproperlyConfigured(
            "Production requires a strong, non-placeholder DJANGO_SECRET_KEY."
        )
    if not ALLOWED_HOSTS or "*" in ALLOWED_HOSTS:
        raise ImproperlyConfigured("Production requires explicit DJANGO_ALLOWED_HOSTS values.")
    if DJANGO_ENVIRONMENT != "development" and not os.environ.get("DJANGO_ALLOWED_HOSTS"):
        raise ImproperlyConfigured(
            "Staging and production require an explicit DJANGO_ALLOWED_HOSTS value."
        )
    if DJANGO_ENVIRONMENT != "development" and not os.environ.get("FRONTEND_ORIGIN"):
        raise ImproperlyConfigured(
            "Staging and production require an explicit HTTPS FRONTEND_ORIGIN value."
        )
    if not CSRF_TRUSTED_ORIGINS or any(
        urlsplit(origin).scheme != "https" or not urlsplit(origin).netloc
        for origin in CSRF_TRUSTED_ORIGINS
    ):
        raise ImproperlyConfigured("Production FRONTEND_ORIGIN values must use HTTPS.")
    if not SECURE_SSL_REDIRECT:
        raise ImproperlyConfigured("Production must redirect HTTP requests to HTTPS.")
    if SECURE_HSTS_SECONDS < 1:
        raise ImproperlyConfigured(
            "Production requires DJANGO_SECURE_HSTS_SECONDS after HTTPS is verified."
        )

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "apps.accounts",
    "apps.billing",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]
if not DEBUG:
    # WhiteNoise serves Django's collected admin/static assets.
    MIDDLEWARE.insert(1, "whitenoise.middleware.WhiteNoiseMiddleware")

ROOT_URLCONF = "config.urls"
TEMPLATES = [{
    "BACKEND": "django.template.backends.django.DjangoTemplates",
    "DIRS": [],
    "APP_DIRS": True,
    "OPTIONS": {"context_processors": [
        "django.template.context_processors.request",
        "django.contrib.auth.context_processors.auth",
        "django.contrib.messages.context_processors.messages",
    ]},
}]
WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

# Keep the credential-bearing DSN out of Django's uppercase settings namespace:
# development DEBUG error pages render setting values in technical responses.
database_url = os.environ.get("DATABASE_URL", "")
if not database_url:
    raise RuntimeError("DATABASE_URL must be set; see .env.example")
try:
    database_connect_timeout = int(os.environ.get("DJANGO_DATABASE_CONNECT_TIMEOUT", "5"))
except ValueError as exc:
    raise ImproperlyConfigured(
        "DJANGO_DATABASE_CONNECT_TIMEOUT must be a positive integer."
    ) from exc
if database_connect_timeout <= 0:
    raise ImproperlyConfigured(
        "DJANGO_DATABASE_CONNECT_TIMEOUT must be a positive integer."
    )

database_config = dj_database_url.parse(
    database_url,
    conn_max_age=60,
    conn_health_checks=True,
)
if DJANGO_ENVIRONMENT != "development":
    if database_config["ENGINE"] != "django.db.backends.postgresql":
        raise ImproperlyConfigured(
            "Staging and production require a PostgreSQL DATABASE_URL."
        )
    sslmode = database_config.get("OPTIONS", {}).get("sslmode", "").lower()
    if sslmode not in {"require", "verify-ca", "verify-full"}:
        raise ImproperlyConfigured(
            "Staging and production DATABASE_URL must require TLS with "
            "sslmode=require, verify-ca, or verify-full."
        )
if database_config["ENGINE"] == "django.db.backends.postgresql":
    database_config.setdefault("OPTIONS", {}).setdefault(
        "connect_timeout", database_connect_timeout
    )
DATABASES = {"default": database_config}

# Set before the first migration. Changing this later requires a deliberate data migration.
AUTH_USER_MODEL = "accounts.User"

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]
LANGUAGE_CODE = "en-in"
TIME_ZONE = "Asia/Kolkata"
USE_I18N = True
USE_TZ = True
STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
if not DEBUG:
    STORAGES = {
        "default": {
            "BACKEND": "django.core.files.storage.FileSystemStorage",
        },
        "staticfiles": {
            "BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage",
        },
    }
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "rest_framework.authentication.SessionAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": [
        "rest_framework.permissions.IsAuthenticated",
    ],
}

# JavaScript must read the CSRF token to send it in X-CSRFToken. Session
# identifiers remain HttpOnly. Local HTTP is allowed only while DEBUG is true.
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_SECURE = not DEBUG
SESSION_COOKIE_AGE = int(os.environ.get("DJANGO_SESSION_COOKIE_AGE", str(8 * 60 * 60)))
if SESSION_COOKIE_AGE <= 0:
    raise ImproperlyConfigured("DJANGO_SESSION_COOKIE_AGE must be a positive number of seconds.")
SESSION_SAVE_EVERY_REQUEST = True
CSRF_COOKIE_HTTPONLY = False
CSRF_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SECURE = not DEBUG
CSRF_FAILURE_VIEW = "apps.accounts.views.csrf_failure"

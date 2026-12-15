"""Isolated SQLite settings used only by Playwright end-to-end tests."""

import os

os.environ["DJANGO_SECRET_KEY"] = "phase5-e2e-only-not-a-production-secret"
os.environ["DJANGO_DEBUG"] = "true"
os.environ["DATABASE_URL"] = "postgresql://e2e:e2e@127.0.0.1:5432/e2e"
os.environ["DJANGO_ALLOWED_HOSTS"] = "localhost,127.0.0.1"
os.environ["FRONTEND_ORIGIN"] = (
    f"http://127.0.0.1:{os.environ.get('VYAPARDESK_E2E_FRONTEND_PORT', '5173')}"
)

from .settings import *  # noqa: E402,F403

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": os.environ["VYAPARDESK_E2E_DB"],
        "OPTIONS": {"timeout": 20},
    }
}

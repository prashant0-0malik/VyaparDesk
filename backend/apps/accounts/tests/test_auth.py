import json

import pytest
from django.conf import settings
from django.core.cache import cache
from django.test import Client
from django.urls import reverse

pytestmark = pytest.mark.django_db


def csrf_token(client):
    response = client.get(reverse("csrf-token"))
    assert response.status_code == 200
    return client.cookies[settings.CSRF_COOKIE_NAME].value


def test_csrf_endpoint_sets_readable_lax_cookie():
    client = Client(enforce_csrf_checks=True)
    response = client.get(reverse("csrf-token"))

    cookie = response.cookies[settings.CSRF_COOKIE_NAME]
    assert response.status_code == 200
    assert not bool(cookie["httponly"])
    assert cookie["samesite"] == "Lax"
    assert bool(cookie["secure"]) is settings.CSRF_COOKIE_SECURE


def test_login_rejects_missing_csrf_token(django_user_model):
    django_user_model.objects.create_user(username="shopkeeper", password="StrongPass!234")
    client = Client(enforce_csrf_checks=True)

    response = client.post(
        reverse("login"),
        data=json.dumps({"username": "shopkeeper", "password": "StrongPass!234"}),
        content_type="application/json",
    )

    assert response.status_code == 403
    assert response.json()["detail"] == "CSRF verification failed."


def test_login_current_user_and_logout_use_session_and_csrf(django_user_model):
    django_user_model.objects.create_user(
        username="shopkeeper", email="shop@example.test", password="StrongPass!234"
    )
    client = Client(enforce_csrf_checks=True)
    token = csrf_token(client)

    response = client.post(
        reverse("login"),
        data=json.dumps({"username": "shopkeeper", "password": "StrongPass!234"}),
        content_type="application/json",
        HTTP_X_CSRFTOKEN=token,
    )

    assert response.status_code == 200
    assert response.json()["user"]["username"] == "shopkeeper"
    session_cookie = response.cookies[settings.SESSION_COOKIE_NAME]
    assert session_cookie["httponly"] is True
    assert session_cookie["samesite"] == "Lax"
    assert bool(session_cookie["secure"]) is settings.SESSION_COOKIE_SECURE
    assert int(session_cookie["max-age"]) == settings.SESSION_COOKIE_AGE
    assert settings.SESSION_COOKIE_AGE == 8 * 60 * 60
    assert settings.SESSION_SAVE_EVERY_REQUEST is True

    current = client.get(reverse("current-user"))
    assert current.status_code == 200
    assert current.json()["email"] == "shop@example.test"

    fresh_token = csrf_token(client)
    rejected = client.post(reverse("logout"))
    assert rejected.status_code == 403

    logged_out = client.post(reverse("logout"), HTTP_X_CSRFTOKEN=fresh_token)
    assert logged_out.status_code == 204
    assert client.get(reverse("current-user")).status_code == 403


def test_invalid_credentials_are_generic_and_do_not_authenticate():
    client = Client(enforce_csrf_checks=True)
    token = csrf_token(client)
    response = client.post(
        reverse("login"),
        data=json.dumps({"username": "unknown", "password": "wrong"}),
        content_type="application/json",
        HTTP_X_CSRFTOKEN=token,
    )

    assert response.status_code == 401
    assert response.json() == {"detail": "Invalid username or password."}
    assert client.get(reverse("current-user")).status_code == 403


def test_repeated_login_failures_are_throttled_without_disclosing_account_state(
    django_user_model,
):
    cache.clear()
    django_user_model.objects.create_user(username="throttle-owner", password="StrongPass!234")
    client = Client(enforce_csrf_checks=True)
    token = csrf_token(client)

    for _ in range(5):
        response = client.post(
            reverse("login"),
            data=json.dumps({"username": "throttle-owner", "password": "wrong"}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=token,
        )
        assert response.status_code == 401
        assert response.json() == {"detail": "Invalid username or password."}

    blocked = client.post(
        reverse("login"),
        data=json.dumps({"username": "throttle-owner", "password": "StrongPass!234"}),
        content_type="application/json",
        HTTP_X_CSRFTOKEN=token,
    )
    assert blocked.status_code == 429
    assert blocked["Retry-After"] == "900"
    assert blocked.json() == {"detail": "Too many login attempts. Try again later."}
    assert client.get(reverse("current-user")).status_code == 403
    cache.clear()


def test_successful_login_resets_the_failed_attempt_window(django_user_model):
    cache.clear()
    django_user_model.objects.create_user(username="throttle-reset", password="StrongPass!234")
    client = Client(enforce_csrf_checks=True)
    token = csrf_token(client)

    for _ in range(4):
        failed = client.post(
            reverse("login"),
            data=json.dumps({"username": "throttle-reset", "password": "wrong"}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=token,
        )
        assert failed.status_code == 401

    successful = client.post(
        reverse("login"),
        data=json.dumps({"username": "throttle-reset", "password": "StrongPass!234"}),
        content_type="application/json",
        HTTP_X_CSRFTOKEN=token,
    )
    assert successful.status_code == 200
    client.logout()
    token = csrf_token(client)

    for _ in range(4):
        failed = client.post(
            reverse("login"),
            data=json.dumps({"username": "throttle-reset", "password": "wrong"}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=token,
        )
        assert failed.status_code == 401
    cache.clear()


def test_protected_endpoints_reject_unauthenticated_requests():
    client = Client(enforce_csrf_checks=True)

    assert client.get(reverse("current-user")).status_code == 403
    assert client.get(reverse("shop-settings")).status_code == 403
    assert client.put(
        reverse("shop-settings"),
        data=json.dumps({"shop_name": "Other shop"}),
        content_type="application/json",
    ).status_code == 403

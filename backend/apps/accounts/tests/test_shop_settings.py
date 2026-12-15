import json

import pytest
from django.test import Client
from django.urls import reverse

pytestmark = pytest.mark.django_db

VALID_GSTIN = "27AAPFU0939F1ZV"


def put_settings(client, payload, token=None):
    headers = {"HTTP_X_CSRFTOKEN": token} if token else {}
    return client.put(
        reverse("shop-settings"),
        data=json.dumps(payload),
        content_type="application/json",
        **headers,
    )


def csrf_token(client):
    client.get(reverse("csrf-token"))
    return client.cookies["csrftoken"].value


def test_shop_settings_get_and_save_profile(django_user_model):
    user = django_user_model.objects.create_user(username="owner", password="Password!234")
    client = Client(enforce_csrf_checks=True)
    client.force_login(user)

    empty = client.get(reverse("shop-settings"))
    assert empty.status_code == 200
    assert empty.json() == {"configured": False, "shop": None}

    payload = {
        "shop_name": "  Corner Store  ",
        "address": " Main Road ",
        "phone": "+91 98765 43210",
        "email": "owner@example.test",
        "is_gst_registered": False,
        "gstin": "",
    }
    response = put_settings(client, payload, csrf_token(client))

    assert response.status_code == 200
    assert response.json()["configured"] is True
    assert response.json()["shop"]["shop_name"] == "Corner Store"
    assert response.json()["shop"]["address"] == "Main Road"
    assert response.json()["shop"]["is_gst_registered"] is False
    assert user.shop.shop_name == "Corner Store"


def test_gst_registration_requires_well_formed_gstin(django_user_model):
    user = django_user_model.objects.create_user(username="registered", password="Password!234")
    client = Client(enforce_csrf_checks=True)
    client.force_login(user)
    token = csrf_token(client)
    common = {
        "shop_name": "Registered Shop",
        "address": "",
        "phone": "",
        "email": "",
        "is_gst_registered": True,
        "gstin": "not-a-gstin",
    }

    invalid = put_settings(client, common, token)
    assert invalid.status_code == 400
    assert "gstin" in invalid.json()

    common["gstin"] = VALID_GSTIN.lower()
    valid = put_settings(client, common, token)
    assert valid.status_code == 200
    assert valid.json()["shop"]["gstin"] == VALID_GSTIN


@pytest.mark.parametrize(
    ("field", "value"),
    [("phone", "call me"), ("email", "not-an-email"), ("shop_name", "   ")],
)
def test_invalid_shop_fields_are_rejected(django_user_model, field, value):
    user = django_user_model.objects.create_user(username="settings", password="Password!234")
    client = Client(enforce_csrf_checks=True)
    client.force_login(user)
    payload = {
        "shop_name": "Valid Shop",
        "address": "",
        "phone": "",
        "email": "",
        "is_gst_registered": False,
        "gstin": "",
    }
    payload[field] = value

    response = put_settings(client, payload, csrf_token(client))

    assert response.status_code == 400
    assert field in response.json()


def test_shop_settings_write_requires_csrf(django_user_model):
    user = django_user_model.objects.create_user(username="csrf", password="Password!234")
    client = Client(enforce_csrf_checks=True)
    client.force_login(user)

    response = put_settings(client, {
        "shop_name": "Corner Shop",
        "address": "",
        "phone": "",
        "email": "",
        "is_gst_registered": False,
        "gstin": "",
    })

    assert response.status_code == 403


def test_shop_profile_is_scoped_to_current_user_and_owner_is_not_writable(django_user_model):
    owner = django_user_model.objects.create_user(username="owner-a", password="Password!234")
    other = django_user_model.objects.create_user(username="owner-b", password="Password!234")
    client = Client(enforce_csrf_checks=True)
    client.force_login(owner)
    payload = {
        "shop_name": "Owner A Shop",
        "address": "",
        "phone": "",
        "email": "",
        "is_gst_registered": False,
        "gstin": "",
    }
    assert put_settings(client, payload, csrf_token(client)).status_code == 200

    client.force_login(other)
    assert client.get(reverse("shop-settings")).json() == {"configured": False, "shop": None}
    payload["owner"] = owner.pk
    response = put_settings(client, payload, csrf_token(client))

    assert response.status_code == 400
    assert "owner" in response.json()
    assert owner.shop.shop_name == "Owner A Shop"

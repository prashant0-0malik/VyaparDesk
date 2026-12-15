import pytest
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import Shop, User
from apps.billing.models import Customer, Invoice

pytestmark = pytest.mark.django_db
VALID_GSTIN = "27AAPFU0939F1ZV"


def make_owner(username):
    user = User.objects.create_user(username=username, password="safe-test-password")
    shop = Shop.objects.create(
        owner=user, shop_name=f"{username} shop", is_gst_registered=True, gstin=VALID_GSTIN
    )
    client = APIClient()
    client.force_authenticate(user)
    return shop, user, client


def customer_payload(**changes):
    return {
        "name": "Asha Traders",
        "phone": "+91 98765 43210",
        "email": "asha@example.test",
        "address": "12 Market Road",
        "city": "Jaipur",
        "state": "Rajasthan",
        "pin_code": "302001",
        "gstin": "08AABCU9603R1ZM",
        **changes,
    }


def invoice_payload(customer_id=None):
    return {
        "invoice_date": timezone.localdate().isoformat(),
        "place_of_supply": "27",
        "pricing_mode": "tax_exclusive",
        "customer_id": customer_id,
        "customer_name": "Asha Traders",
        "customer_address": "12 Market Road",
        "customer_phone": "+91 98765 43210",
        "customer_email": "asha@example.test",
        "customer_city": "Jaipur",
        "customer_state": "Rajasthan",
        "customer_pin_code": "302001",
        "customer_gstin": "08AABCU9603R1ZM",
        "lines": [{
            "description": "Manual taxable item",
            "quantity": "1.000",
            "unit_price": "100.0000",
            "discount_type": "none",
            "discount_value": "0.00",
            "tax_category": "taxable",
            "tax_rate": "18.00",
        }],
    }


def test_customers_are_authenticated_shop_scoped_and_searchable():
    first_shop, _, owner = make_owner("customer-owner-a")
    _, _, other = make_owner("customer-owner-b")
    created = owner.post(reverse("customer-list-create"), customer_payload(), format="json")
    assert created.status_code == 201
    assert "shop" not in created.json()
    assert owner.get(reverse("customer-list-create"), {"search": "asha"}).json()["count"] == 1
    assert owner.get(reverse("customer-list-create"), {"search": "302001"}).json()["count"] == 0

    other.post(reverse("customer-list-create"), customer_payload(name="Other buyer"), format="json")
    assert owner.get(reverse("customer-list-create")).json()["count"] == 1
    detail = reverse("customer-detail", args=(created.json()["id"],))
    assert other.get(detail).status_code == 404
    assert other.patch(detail, {"name": "Changed"}, format="json").status_code == 404
    deactivation = reverse("customer-deactivate", args=(created.json()["id"],))
    assert other.post(deactivation).status_code == 404
    assert Customer.objects.filter(shop=first_shop).count() == 1

    anonymous = APIClient()
    assert anonymous.get(reverse("customer-list-create")).status_code in (401, 403)
    anonymous_create = anonymous.post(
        reverse("customer-list-create"), customer_payload(), format="json"
    )
    assert anonymous_create.status_code in (401, 403)


def test_customer_validation_and_same_phone_is_not_a_uniqueness_key():
    shop, _, client = make_owner("customer-validation")
    endpoint = reverse("customer-list-create")
    for invalid in (
        customer_payload(name="  "),
        customer_payload(phone="not-a-phone"),
        customer_payload(email="bad-email"),
        customer_payload(pin_code="012345"),
        customer_payload(gstin="invalid"),
        customer_payload(shop_id=shop.pk),
        customer_payload(is_active=False),
    ):
        assert client.post(endpoint, invalid, format="json").status_code == 400
    first = client.post(endpoint, customer_payload(), format="json")
    second = client.post(endpoint, customer_payload(name="Asha Branch", email=""), format="json")
    assert first.status_code == second.status_code == 201


def test_customer_place_of_supply_is_optional_and_validated_as_a_state_code():
    _, _, client = make_owner("customer-place-of-supply")
    endpoint = reverse("customer-list-create")

    created = client.post(
        endpoint, customer_payload(place_of_supply="08"), format="json"
    )
    assert created.status_code == 201, created.json()
    assert created.json()["place_of_supply"] == "08"

    listed = client.get(endpoint, {"search": "Asha"})
    assert listed.status_code == 200
    assert listed.json()["results"][0]["place_of_supply"] == "08"

    invalid = client.post(
        endpoint, customer_payload(name="Invalid state", place_of_supply="99"), format="json"
    )
    assert invalid.status_code == 400
    assert "place_of_supply" in invalid.json()

    # Existing customer profiles remain valid when the optional default is unknown.
    without_default = client.post(
        endpoint, customer_payload(name="No default state"), format="json"
    )
    assert without_default.status_code == 201, without_default.json()
    assert without_default.json()["place_of_supply"] == ""


def test_activation_search_and_inactive_selection_rules():
    _, _, client = make_owner("customer-status")
    customer = client.post(
        reverse("customer-list-create"), customer_payload(), format="json"
    ).json()
    detail = reverse("customer-detail", args=(customer["id"],))
    deactivated = client.post(reverse("customer-deactivate", args=(customer["id"],)))
    assert deactivated.json()["is_active"] is False
    assert client.get(reverse("customer-list-create"), {"search": "Asha"}).json()["count"] == 0
    assert client.get(reverse("customer-list-create"), {"active": "false"}).json()["count"] == 1
    activated = client.post(reverse("customer-activate", args=(customer["id"],)))
    assert activated.json()["is_active"] is True
    assert client.patch(detail, {"is_active": False}, format="json").status_code == 400


def test_customer_defaults_copy_to_draft_and_final_snapshot_then_remain_stable():
    _, _, client = make_owner("customer-invoice-snapshot")
    endpoint = reverse("customer-list-create")
    customer = client.post(endpoint, customer_payload(), format="json").json()
    created = client.post(
        reverse("invoice-list-create"), invoice_payload(customer["id"]), format="json"
    )
    assert created.status_code == 201, created.json()
    invoice_id = created.json()["id"]
    assert created.json()["customer"] == {
        "id": customer["id"], "name": "Asha Traders", "address": "12 Market Road",
        "phone": "+91 98765 43210", "email": "asha@example.test", "city": "Jaipur",
        "state": "Rajasthan", "pin_code": "302001", "gstin": "08AABCU9603R1ZM",
    }

    detail = reverse("customer-detail", args=(customer["id"],))
    client.patch(
        detail,
        customer_payload(name="Asha Traders New", address="99 New Road"),
        format="json",
    )
    draft = client.get(reverse("invoice-detail", args=(invoice_id,))).json()
    assert draft["customer"]["name"] == "Asha Traders"
    assert draft["customer"]["address"] == "12 Market Road"

    # Invoice-specific customer copy can be edited without changing the saved profile.
    editable = invoice_payload(customer["id"])
    editable["customer_name"] = "Asha Traders - invoice copy"
    saved = client.put(reverse("invoice-detail", args=(invoice_id,)), editable, format="json")
    assert saved.status_code == 200, saved.json()
    assert saved.json()["customer"]["name"] == "Asha Traders - invoice copy"

    finalized = client.post(
        reverse("invoice-finalize", args=(invoice_id,)), data={}, format="json",
        HTTP_IDEMPOTENCY_KEY="customer-snapshot-01",
    )
    assert finalized.status_code == 200
    snapshot = finalized.json()
    client.patch(detail, customer_payload(name="Latest profile name"), format="json")
    fetched = client.get(reverse("invoice-detail", args=(invoice_id,))).json()
    assert fetched["finalized_snapshot"] == snapshot
    assert fetched["finalized_snapshot"]["customer"]["name"] == "Asha Traders - invoice copy"
    assert Invoice.objects.get(public_id=invoice_id).customer_record_id is not None


def test_foreign_or_inactive_customer_cannot_be_selected_but_manual_customer_remains_supported():
    owner_shop, _, owner = make_owner("customer-invoice-owner")
    _, _, other = make_owner("customer-invoice-other")
    customer = other.post(reverse("customer-list-create"), customer_payload(), format="json").json()
    payload = invoice_payload(customer["id"])
    response = owner.post(reverse("invoice-list-create"), payload, format="json")
    assert response.status_code == 400
    assert "customer_id" in response.json()

    own_customer = owner.post(
        reverse("customer-list-create"), customer_payload(), format="json"
    ).json()
    owner.post(reverse("customer-deactivate", args=(own_customer["id"],)))
    payload["customer_id"] = own_customer["id"]
    assert owner.post(reverse("invoice-list-create"), payload, format="json").status_code == 400

    payload["customer_id"] = None
    manual = owner.post(reverse("invoice-list-create"), payload, format="json")
    assert manual.status_code == 201
    assert manual.json()["customer"]["id"] is None
    assert Customer.objects.filter(shop=owner_shop).count() == 1

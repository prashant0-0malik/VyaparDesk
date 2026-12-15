from datetime import timedelta
from decimal import Decimal

import pytest
from django.test import Client
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import Shop, User
from apps.billing.models import (
    FinalizationIdempotency,
    Invoice,
    InvoiceAuditEvent,
    InvoiceSequence,
    InvoiceStatus,
)

pytestmark = pytest.mark.django_db

VALID_GSTIN = "27AAPFU0939F1ZV"


def make_shop(username, *, registered=True):
    user = User.objects.create_user(username=username, password="secure-test-password")
    shop = Shop.objects.create(
        owner=user,
        shop_name=f"{username} Store",
        address="1 Test Road",
        phone="9876543210",
        email="shop@example.test",
        is_gst_registered=registered,
        gstin=VALID_GSTIN if registered else "",
    )
    client = APIClient()
    client.force_authenticate(user)
    return user, shop, client


def payload(*, invoice_date=None, category="taxable", rate="18.00", price="100.0000"):
    return {
        "invoice_date": invoice_date or timezone.localdate().isoformat(),
        "place_of_supply": "27",
        "pricing_mode": "tax_exclusive",
        "customer_name": "Walk-in customer",
        "customer_address": "Market Road",
        "customer_phone": "9876543210",
        "customer_gstin": "",
        "lines": [
            {
                "description": "Item one",
                "quantity": "1.000",
                "unit_price": price,
                "discount_type": "none",
                "discount_value": "0.00",
                "tax_category": category,
                "tax_rate": rate,
            }
        ],
    }


def create_draft(client, data=None):
    return client.post(reverse("invoice-list-create"), data or payload(), format="json")


def finalize(client, invoice_id, key="request-key-0001"):
    return client.post(
        reverse("invoice-finalize", args=(invoice_id,)),
        data={},
        format="json",
        HTTP_IDEMPOTENCY_KEY=key,
    )


def test_preview_and_draft_create_calculate_without_trusting_client_totals():
    _, _, client = make_shop("preview-owner")
    data = payload()
    data["grand_total"] = "0.01"

    invalid = create_draft(client, data)
    assert invalid.status_code == 400
    assert "grand_total" in invalid.json()
    data.pop("grand_total")

    preview = client.post(reverse("invoice-preview"), data, format="json")
    assert preview.status_code == 200
    assert preview.json()["totals"]["grand_total"] == "118.00"
    assert Invoice.objects.count() == 0

    created = create_draft(client, data)
    assert created.status_code == 201
    assert created.json()["status"] == "draft"
    assert created.json()["totals"]["tax_total"] == "18.00"
    assert Invoice.objects.count() == 1


def test_max_supported_quantity_and_price_fit_persisted_money_columns():
    _, _, client = make_shop("large-amount-owner", registered=False)
    data = payload(category="non_gst", rate="0.00", price="9999999999.9999")
    data["lines"][0]["quantity"] = "999999999.999"

    response = create_draft(client, data)

    assert response.status_code == 201
    line = Invoice.objects.get(public_id=response.json()["id"]).lines.get()
    assert line.line_total == Decimal("9999999999989900000.00")


def test_draft_can_be_replaced_and_deleted_but_finalized_invoice_cannot():
    _, _, client = make_shop("draft-owner")
    created = create_draft(client)
    invoice_id = created.json()["id"]
    changed = payload(price="125.0000")
    updated = client.put(reverse("invoice-detail", args=(invoice_id,)), changed, format="json")
    assert updated.status_code == 200
    assert updated.json()["totals"]["grand_total"] == "147.50"

    response = finalize(client, invoice_id)
    assert response.status_code == 200
    assert response.json()["invoice_number"] == "VD/2026-27/000001"

    assert (
        client.put(
            reverse("invoice-detail", args=(invoice_id,)), payload(), format="json"
        ).status_code
        == 409
    )
    assert client.delete(reverse("invoice-detail", args=(invoice_id,))).status_code == 409

    another_draft = create_draft(client)
    assert another_draft.status_code == 201
    assert (
        client.delete(reverse("invoice-detail", args=(another_draft.json()["id"],))).status_code
        == 204
    )


def test_financial_year_boundary_and_idempotent_retries():
    _, _, client = make_shop("fy-owner")
    before_april = create_draft(client, payload(invoice_date="2026-03-31")).json()
    after_april = create_draft(client, payload(invoice_date="2026-04-01")).json()

    first = finalize(client, before_april["id"], "fy-key-before-0001")
    next_year = finalize(client, after_april["id"], "fy-key-after-0001")
    assert first.status_code == next_year.status_code == 200
    assert first.json()["invoice_number"] == "VD/2025-26/000001"
    assert next_year.json()["invoice_number"] == "VD/2026-27/000001"

    replay = finalize(client, before_april["id"], "fy-key-before-0001")
    assert replay.status_code == 200
    assert replay.headers["Idempotency-Replayed"] == "true"
    assert replay.json() == first.json()
    assert FinalizationIdempotency.objects.count() == 2


def test_finalized_snapshot_survives_later_shop_settings_changes():
    _, shop, client = make_shop("snapshot-owner")
    invoice = create_draft(client, payload()).json()
    finalized = finalize(client, invoice["id"], "snapshot-key-0001")
    assert finalized.json()["pricing_mode"] == "tax_exclusive"

    shop.shop_name = "Renamed after finalization"
    shop.address = "New address"
    shop.save(update_fields=("shop_name", "address"))
    fetched = client.get(reverse("invoice-detail", args=(invoice["id"],)))

    snapshot = fetched.json()["finalized_snapshot"]
    assert snapshot["shop"]["shop_name"] == "snapshot-owner Store"
    assert snapshot["shop"]["address"] == "1 Test Road"
    assert snapshot["place_of_supply"] == "27"
    assert snapshot["pricing_mode"] == "tax_exclusive"


def test_idempotency_key_reuse_with_another_request_is_conflict():
    _, _, client = make_shop("idem-owner")
    first = create_draft(client).json()
    second = create_draft(client, payload(price="101.0000")).json()
    assert finalize(client, first["id"], "shared-idempotency-key").status_code == 200

    conflict = finalize(client, second["id"], "shared-idempotency-key")
    assert conflict.status_code == 409
    assert Invoice.objects.get(public_id=second["id"]).status == InvoiceStatus.DRAFT


def test_missing_idempotency_key_and_future_invoice_date_are_rejected():
    _, _, client = make_shop("validation-owner")
    draft = create_draft(client).json()
    missing_key = client.post(
        reverse("invoice-finalize", args=(draft["id"],)), data={}, format="json"
    )
    assert missing_key.status_code == 400

    future = create_draft(
        client,
        payload(invoice_date=(timezone.localdate() + timedelta(days=1)).isoformat()),
    )
    assert future.status_code == 400


def test_owner_isolation_applies_to_invoice_and_finalize_operations():
    _, _, first_client = make_shop("owner-one")
    _, _, other_client = make_shop("owner-two")
    invoice = create_draft(first_client).json()

    assert other_client.get(reverse("invoice-detail", args=(invoice["id"],))).status_code == 404
    assert (
        other_client.put(
            reverse("invoice-detail", args=(invoice["id"],)), payload(), format="json"
        ).status_code
        == 404
    )
    assert finalize(other_client, invoice["id"]).status_code == 404
    assert other_client.get(reverse("invoice-list-create")).json() == []


def test_invoice_writes_require_session_csrf_and_authentication():
    user, _, _ = make_shop("csrf-billing-owner")
    browser = Client(enforce_csrf_checks=True)
    browser.force_login(user)
    write_url = reverse("invoice-list-create")

    rejected = browser.post(write_url, payload(), content_type="application/json")
    assert rejected.status_code == 403

    browser.get(reverse("csrf-token"))
    token = browser.cookies["csrftoken"].value
    accepted = browser.post(
        write_url,
        payload(),
        content_type="application/json",
        HTTP_X_CSRFTOKEN=token,
    )
    assert accepted.status_code == 201

    anonymous = Client()
    assert anonymous.get(reverse("invoice-list-create")).status_code == 403


def test_cancellation_requires_reason_and_links_replacement_without_refund():
    _, _, client = make_shop("cancel-owner")
    original = create_draft(client).json()
    replacement = create_draft(client, payload(price="80.0000")).json()
    finalize(client, original["id"], "cancel-original-key")
    finalize(client, replacement["id"], "cancel-replacement-key")

    cancel_url = reverse("invoice-cancel", args=(original["id"],))
    assert client.post(cancel_url, {}, format="json").status_code == 400
    cancelled = client.post(
        cancel_url,
        {
            "reason": "Customer details were entered incorrectly",
            "replacement_invoice": replacement["id"],
        },
        format="json",
    )

    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "cancelled"
    assert cancelled.json()["cancellation"]["replacement_invoice"] == replacement["id"]
    original_model = Invoice.objects.get(public_id=original["id"])
    assert original_model.invoice_number == "VD/2026-27/000001"
    assert original_model.status == InvoiceStatus.CANCELLED
    event = InvoiceAuditEvent.objects.get(invoice=original_model, event_type="cancelled")
    assert event.details["refund_recorded"] is False

    retry = finalize(client, original["id"], "cancel-original-key")
    assert retry.json()["status"] == "finalized"
    later = create_draft(client).json()
    later_finalized = finalize(client, later["id"], "cancel-next-number")
    assert later_finalized.json()["invoice_number"] == "VD/2026-27/000003"


def test_failed_finalization_rolls_back_number_and_idempotency_record():
    _, shop, client = make_shop("rollback-owner")
    draft = create_draft(client).json()
    shop.is_gst_registered = False
    shop.gstin = ""
    shop.save(update_fields=("is_gst_registered", "gstin"))

    failed = finalize(client, draft["id"], "rollback-key-0001")

    assert failed.status_code == 400
    invoice = Invoice.objects.get(public_id=draft["id"])
    assert invoice.status == InvoiceStatus.DRAFT
    assert invoice.invoice_number is None
    assert InvoiceSequence.objects.count() == 0
    assert FinalizationIdempotency.objects.count() == 0
    assert not InvoiceAuditEvent.objects.filter(invoice=invoice).exists()


def test_numbering_settings_are_shop_scoped_and_validated():
    _, _, client = make_shop("number-settings")
    settings_url = reverse("invoice-numbering")
    assert client.get(settings_url).json() == {"prefix": "VD", "sequence_width": 6}
    updated = client.put(
        settings_url,
        {"prefix": "STORE-7", "sequence_width": 5},
        format="json",
    )
    assert updated.status_code == 200
    invoice = create_draft(client).json()
    finalized = finalize(client, invoice["id"], "config-key-0001")
    assert finalized.json()["invoice_number"] == "STORE-7/2026-27/00001"

    bad = client.put(settings_url, {"prefix": "bad prefix", "sequence_width": 3}, format="json")
    assert bad.status_code == 400

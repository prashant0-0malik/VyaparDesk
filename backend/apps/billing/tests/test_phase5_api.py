import csv
from datetime import datetime
from datetime import timezone as dt_timezone
from decimal import Decimal
from io import StringIO

import pytest
from django.core.exceptions import ValidationError
from django.test import Client
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import Shop, User
from apps.billing.models import Invoice, InvoiceAuditEvent, InvoicePayment

pytestmark = pytest.mark.django_db
VALID_GSTIN = "27AAPFU0939F1ZV"


def make_shop(username):
    user = User.objects.create_user(username=username, password="secure-test-password")
    shop = Shop.objects.create(
        owner=user,
        shop_name=f"{username} Store",
        is_gst_registered=True,
        gstin=VALID_GSTIN,
    )
    client = APIClient()
    client.force_authenticate(user)
    return user, shop, client


def make_finalized(
    client,
    *,
    customer="Walk-in customer",
    invoice_date=None,
    unit_price="100.00",
    tax_category="taxable",
    tax_rate="18.00",
):
    payload = {
        "invoice_date": invoice_date or timezone.localdate().isoformat(),
        "place_of_supply": "27",
        "pricing_mode": "tax_exclusive",
        "customer_name": customer,
        "lines": [
            {
                "description": "Manual item",
                "quantity": "1.000",
                "unit_price": unit_price,
                "discount_type": "none",
                "discount_value": "0.00",
                "tax_category": tax_category,
                "tax_rate": tax_rate,
            }
        ],
    }
    created = client.post(reverse("invoice-list-create"), payload, format="json")
    assert created.status_code == 201
    finalized = client.post(
        reverse("invoice-finalize", args=(created.json()["id"],)),
        data={},
        format="json",
        HTTP_IDEMPOTENCY_KEY=f"key-{created.json()['id']}",
    )
    assert finalized.status_code == 200
    return finalized.json()


def add_payment(client, invoice_id, amount, method="cash"):
    return client.post(
        reverse("invoice-payments", args=(invoice_id,)),
        {"amount": amount, "method": method},
        format="json",
    )


def test_partial_payments_paid_state_and_overpayment_rejection():
    _, _, client = make_shop("payment-owner")
    invoice = make_finalized(client)

    first = add_payment(client, invoice["id"], "60.00", "upi")
    assert first.status_code == 201
    assert first.json()["payment_status"] == "partially_paid"
    assert first.json()["balance_due"] == "58.00"

    overpayment = add_payment(client, invoice["id"], "59.00", "card")
    assert overpayment.status_code == 400
    assert InvoicePayment.objects.count() == 1

    paid = add_payment(client, invoice["id"], "58.00", "other")
    assert paid.status_code == 201
    assert paid.json()["payment_status"] == "paid"
    assert paid.json()["paid_total"] == "118.00"
    assert len(paid.json()["payments"]) == 2


def test_zero_total_invoice_without_payments_remains_unpaid():
    _, _, client = make_shop("zero-total-owner")
    invoice = make_finalized(
        client,
        unit_price="0.00",
        tax_category="non_gst",
        tax_rate="0.00",
    )

    summary = client.get(reverse("invoice-payments", args=(invoice["id"],)))

    assert summary.status_code == 200
    assert summary.json()["paid_total"] == "0.00"
    assert summary.json()["balance_due"] == "0.00"
    assert summary.json()["payment_status"] == "unpaid"


def test_full_reversal_is_audited_immutable_and_reopens_balance():
    user, _, client = make_shop("reversal-owner")
    invoice = make_finalized(client)
    paid = add_payment(client, invoice["id"], "118.00")
    payment_id = paid.json()["payments"][0]["id"]
    payment = InvoicePayment.objects.get(public_id=payment_id)

    url = reverse("payment-reverse", args=(payment_id,))
    assert client.post(url, {}, format="json").status_code == 400
    reversed_result = client.post(url, {"reason": "Entered against wrong invoice"}, format="json")

    assert reversed_result.status_code == 200
    assert reversed_result.json()["payment_status"] == "unpaid"
    assert reversed_result.json()["paid_total"] == "0.00"
    assert reversed_result.json()["payments"][0]["amount"] == "118.00"
    assert reversed_result.json()["payments"][0]["reversal"]["reversed_by"] == user.username
    with pytest.raises(ValidationError, match="immutable"):
        payment.amount = Decimal("0.00")
        payment.save()
    assert client.post(url, {"reason": "second try"}, format="json").status_code == 409
    audit = InvoiceAuditEvent.objects.get(
        invoice__public_id=invoice["id"], event_type="payment_reversed"
    )
    assert audit.actor == user
    assert audit.details["actual_refund_recorded"] is False


def test_payment_and_reversal_endpoints_are_owner_scoped_and_csrf_protected():
    user, _, first_client = make_shop("payment-private-owner")
    _, _, other_client = make_shop("payment-private-other")
    invoice = make_finalized(first_client)
    payment = add_payment(first_client, invoice["id"], "20.00").json()["payments"][0]

    assert other_client.get(reverse("invoice-payments", args=(invoice["id"],))).status_code == 404
    assert (
        other_client.post(
            reverse("payment-reverse", args=(payment["id"],)),
            {"reason": "not owner"},
            format="json",
        ).status_code
        == 404
    )

    browser = Client(enforce_csrf_checks=True)
    browser.force_login(user)
    url = reverse("invoice-payments", args=(invoice["id"],))
    assert (
        browser.post(
            url, {"amount": "1.00", "method": "cash"}, content_type="application/json"
        ).status_code
        == 403
    )
    browser.get(reverse("csrf-token"))
    token = browser.cookies["csrftoken"].value
    response = browser.post(
        url,
        {"amount": "1.00", "method": "cash"},
        content_type="application/json",
        HTTP_X_CSRFTOKEN=token,
    )
    assert response.status_code == 201


def test_dashboard_keeps_cancelled_invoice_value_separate_and_reversals_reduce_collections():
    _, _, client = make_shop("dashboard-owner")
    invoice = make_finalized(client)
    payment = add_payment(client, invoice["id"], "25.00").json()["payments"][0]
    cancel = client.post(
        reverse("invoice-cancel", args=(invoice["id"],)),
        {"reason": "Duplicate invoice"},
        format="json",
    )
    assert cancel.status_code == 200
    snapshot = cancel.json()["finalized_snapshot"]

    query = f"?start_date={invoice['invoice_date']}&end_date={invoice['invoice_date']}"
    summary = client.get(reverse("dashboard-summary") + query).json()
    assert summary["invoice_counts"] == {"total": 1, "drafts": 0, "finalized": 0, "cancelled": 1}
    assert summary["invoice_values"] == {
        "finalized": "0.00",
        "cancelled_excluded_from_finalized": "118.00",
    }
    assert summary["net_amount_collected"] == "25.00"

    reversed_result = client.post(
        reverse("payment-reverse", args=(payment["id"],)),
        {"reason": "Corrected payment entry"},
        format="json",
    )
    assert reversed_result.status_code == 200
    after_reversal = client.get(reverse("dashboard-summary") + query).json()
    assert after_reversal["net_amount_collected"] == "0.00"
    assert Invoice.objects.get(public_id=invoice["id"]).finalized_snapshot == snapshot


def test_collection_date_filters_use_asia_kolkata_local_calendar_day():
    _, _, client = make_shop("collection-local-date")
    invoice = make_finalized(client, invoice_date="2026-10-26")
    payment = add_payment(client, invoice["id"], "20.00").json()["payments"][0]
    row = InvoicePayment.objects.get(public_id=payment["id"])
    InvoicePayment.objects.filter(pk=row.pk).update(
        received_at=datetime(2026, 10, 25, 20, 0, tzinfo=dt_timezone.utc)
    )

    on_local_day = client.get(
        reverse("dashboard-summary"),
        {"start_date": "2026-10-26", "end_date": "2026-10-26"},
    )
    previous_local_day = client.get(
        reverse("dashboard-summary"),
        {"start_date": "2026-10-25", "end_date": "2026-10-25"},
    )

    assert on_local_day.json()["net_amount_collected"] == "20.00"
    assert previous_local_day.json()["net_amount_collected"] == "0.00"


def test_csv_export_is_date_filtered_owner_scoped_and_escapes_formula_prefixes():
    _, _, client = make_shop("csv-owner")
    other_user, _, other_client = make_shop("csv-other")
    injected = make_finalized(client, customer="=HYPERLINK(\"https://bad.invalid\")")
    make_finalized(client, customer="\ufeff=SUM(1,1)")
    export_url = reverse("invoice-export")
    response = client.get(
        export_url,
        {"start_date": injected["invoice_date"], "end_date": injected["invoice_date"]},
        HTTP_ACCEPT="text/csv",
    )

    assert response.status_code == 200
    assert response["Content-Type"].startswith("text/csv")
    rows = list(csv.DictReader(StringIO(response.content.decode("utf-8"))))
    assert len(rows) == 2
    assert any(row["customer_name"].startswith("'=HYPERLINK") for row in rows)
    assert any(row["customer_name"].startswith("'\ufeff=SUM") for row in rows)
    assert all(row["invoice_value"] == "118.00" for row in rows)
    assert all(row["payment_status"] == "unpaid" for row in rows)

    foreign = other_client.get(
        export_url,
        {"start_date": injected["invoice_date"], "end_date": injected["invoice_date"]},
    )
    assert foreign.status_code == 200
    assert len(list(csv.DictReader(StringIO(foreign.content.decode("utf-8"))))) == 0
    assert other_user is not None
    assert client.get(export_url).status_code == 400
    assert (
        client.get(export_url, {"start_date": "2026-04-02", "end_date": "2026-04-01"}).status_code
        == 400
    )

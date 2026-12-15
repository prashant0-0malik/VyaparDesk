import pytest
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import Shop, User
from apps.billing.models import CatalogueItem, Invoice

pytestmark = pytest.mark.django_db

VALID_GSTIN = "27AAPFU0939F1ZV"


def make_shop(username, *, registered=True):
    user = User.objects.create_user(username=username, password="secure-test-password")
    shop = Shop.objects.create(
        owner=user,
        shop_name=f"{username} Store",
        is_gst_registered=registered,
        gstin=VALID_GSTIN if registered else "",
    )
    client = APIClient()
    client.force_authenticate(user)
    return shop, client


def item_payload(**overrides):
    return {
        "name": "Notebook A5",
        "sku": "NOTE-A5",
        "unit_price": "50.0000",
        "tax_category": "taxable",
        "tax_rate": "18.00",
        **overrides,
    }


def invoice_payload(lines):
    return {
        "invoice_date": timezone.localdate().isoformat(),
        "place_of_supply": "27",
        "pricing_mode": "tax_exclusive",
        "customer_name": "Synthetic customer",
        "customer_address": "1 Test Road",
        "customer_phone": "9876543210",
        "customer_gstin": "",
        "lines": lines,
    }


def line(
    description,
    price,
    *,
    quantity="1.000",
    discount_type="none",
    discount_value="0.00",
    category="taxable",
    rate="18.00",
):
    return {
        "description": description,
        "quantity": quantity,
        "unit_price": price,
        "discount_type": discount_type,
        "discount_value": discount_value,
        "tax_category": category,
        "tax_rate": rate,
    }


def test_owner_can_create_list_search_and_page_through_only_their_items():
    first_shop, first_client = make_shop("catalogue-owner-one")
    _, second_client = make_shop("catalogue-owner-two")
    created = first_client.post(reverse("catalogue-list-create"), item_payload(), format="json")
    assert created.status_code == 201
    assert created.json()["name"] == "Notebook A5"
    assert created.json()["unit_price"] == "50.0000"
    assert "shop" not in created.json()

    second_client.post(
        reverse("catalogue-list-create"), item_payload(name="Other notebook"), format="json"
    )
    listed = first_client.get(reverse("catalogue-list-create"))
    assert listed.json()["count"] == 1
    assert [row["name"] for row in listed.json()["results"]] == ["Notebook A5"]
    assert first_client.get(reverse("catalogue-list-create"), {"search": "note-a5"}).json()[
        "count"
    ] == 1
    assert CatalogueItem.objects.filter(shop=first_shop).count() == 1


def test_catalogue_access_is_authenticated_and_foreign_items_are_not_found():
    _, owner_client = make_shop("catalogue-owner")
    _, other_client = make_shop("catalogue-outsider")
    item = owner_client.post(reverse("catalogue-list-create"), item_payload(), format="json").json()
    detail = reverse("catalogue-detail", args=(item["id"],))
    assert other_client.get(detail).status_code == 404
    assert other_client.patch(detail, {"name": "Changed"}, format="json").status_code == 404
    assert other_client.patch(detail, {"is_active": False}, format="json").status_code == 404

    anonymous = APIClient()
    assert anonymous.get(reverse("catalogue-list-create")).status_code in (401, 403)
    assert (
        anonymous.post(reverse("catalogue-list-create"), item_payload(), format="json").status_code
        in (401, 403)
    )


def test_catalogue_validates_names_decimal_precision_and_tax_rules():
    _, client = make_shop("catalogue-validation")
    endpoint = reverse("catalogue-list-create")
    for invalid in (
        item_payload(name="   "),
        item_payload(unit_price="-1.00"),
        item_payload(unit_price=50),
        item_payload(tax_category="taxable", tax_rate="0.00"),
        item_payload(tax_category="exempt", tax_rate="5.00"),
        item_payload(tax_category="not_a_category"),
        item_payload(id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
        item_payload(shop_id=999),
    ):
        assert client.post(endpoint, invalid, format="json").status_code == 400

    _, unregistered_client = make_shop("catalogue-unregistered", registered=False)
    assert (
        unregistered_client.post(endpoint, item_payload(), format="json").status_code == 400
    )
    zero_rated = unregistered_client.post(
        endpoint,
        item_payload(tax_category="zero_rated", tax_rate="0.00"),
        format="json",
    )
    assert zero_rated.status_code == 400
    exempt = unregistered_client.post(
        endpoint,
        item_payload(tax_category="exempt", tax_rate="0.00"),
        format="json",
    )
    assert exempt.status_code == 201
    assert exempt.json()["tax_category"] == "exempt"
    assert exempt.json()["tax_category"] != "non_gst"


def test_inactive_items_are_hidden_from_selection_but_can_be_reactivated():
    _, client = make_shop("catalogue-inactive")
    item = client.post(reverse("catalogue-list-create"), item_payload(), format="json").json()
    detail = reverse("catalogue-detail", args=(item["id"],))
    assert client.patch(detail, {"is_active": False}, format="json").json()["is_active"] is False
    assert client.get(reverse("catalogue-list-create"), {"search": "notebook"}).json()["count"] == 0
    assert client.get(reverse("catalogue-list-create"), {"active": "false"}).json()["count"] == 1
    assert client.patch(detail, {"is_active": True}, format="json").json()["is_active"] is True
    assert client.get(reverse("catalogue-list-create"), {"search": "notebook"}).json()["count"] == 1


def test_catalogue_edit_changes_future_defaults_not_saved_draft_or_final_snapshot():
    _, client = make_shop("catalogue-snapshot")
    endpoint = reverse("catalogue-list-create")
    catalog = client.post(endpoint, item_payload(), format="json").json()
    server_default = client.get(endpoint, {"search": "NOTE-A5"}).json()["results"][0]
    draft_input = invoice_payload(
        [
            line(
                server_default["name"],
                server_default["unit_price"],
                quantity="2.000",
                discount_type="percent",
                discount_value="10.00",
                rate=server_default["tax_rate"],
            ),
            line("Manual drawing pad", "25.0000", category="non_gst", rate="0.00"),
        ]
    )
    created = client.post(reverse("invoice-list-create"), draft_input, format="json")
    assert created.status_code == 201
    assert created.json()["lines"][0]["description"] == "Notebook A5"
    assert created.json()["lines"][0]["unit_price"] == "50.0000"
    assert created.json()["lines"][0]["discount_amount"] == "10.00"
    assert created.json()["lines"][1]["description"] == "Manual drawing pad"
    assert created.json()["totals"]["grand_total"] == "131.20"

    detail = reverse("catalogue-detail", args=(catalog["id"],))
    changed = client.patch(
        detail,
        {"name": "Notebook premium", "unit_price": "60.0000", "tax_rate": "12.00"},
        format="json",
    )
    assert changed.status_code == 200
    assert client.get(reverse("invoice-detail", args=(created.json()["id"],))).json()["lines"][0][
        "unit_price"
    ] == "50.0000"
    search_result = client.get(endpoint, {"search": "premium"}).json()["results"][0]
    assert search_result["unit_price"] == "60.0000"

    finalized = client.post(
        reverse("invoice-finalize", args=(created.json()["id"],)),
        data={},
        format="json",
        HTTP_IDEMPOTENCY_KEY="catalogue-finalize-001",
    )
    assert finalized.status_code == 200
    saved_snapshot = finalized.json()
    client.patch(detail, {"name": "Notebook future", "unit_price": "75.0000"}, format="json")
    fetched = client.get(reverse("invoice-detail", args=(created.json()["id"],))).json()
    assert fetched["finalized_snapshot"] == saved_snapshot
    assert fetched["finalized_snapshot"]["lines"][0]["description"] == "Notebook A5"
    assert fetched["finalized_snapshot"]["lines"][0]["unit_price"] == "50.0000"
    assert Invoice.objects.get(public_id=created.json()["id"]).lines.count() == 2


def test_catalogue_source_is_saved_hidden_from_manual_editor_and_defaults_stay_stable():
    shop, client = make_shop("catalogue-source-owner")
    _, outsider = make_shop("catalogue-source-outsider")
    catalogue = client.post(
        reverse("catalogue-list-create"), item_payload(), format="json"
    ).json()
    foreign_catalogue = outsider.post(
        reverse("catalogue-list-create"), item_payload(name="Foreign item"), format="json"
    ).json()

    selected_line = line(
        "Forged client description",
        "1.0000",
        quantity="2.000",
        discount_type="percent",
        discount_value="10.00",
        category="non_gst",
        rate="0.00",
    )
    selected_line["catalogue_item_id"] = catalogue["id"]
    created = client.post(
        reverse("invoice-list-create"), invoice_payload([selected_line]), format="json"
    )
    assert created.status_code == 201
    saved_line = created.json()["lines"][0]
    assert saved_line["catalogue_item_id"] == catalogue["id"]
    assert saved_line["description"] == "Notebook A5"
    assert saved_line["unit_price"] == "50.0000"
    assert saved_line["tax_category"] == "taxable"
    assert saved_line["tax_rate"] == "18.00"
    assert saved_line["discount_value"] == "10.00"
    assert created.json()["totals"]["grand_total"] == "106.20"

    foreign_line = {**selected_line, "catalogue_item_id": foreign_catalogue["id"]}
    foreign_response = client.post(
        reverse("invoice-list-create"), invoice_payload([foreign_line]), format="json"
    )
    assert foreign_response.status_code == 400

    changed = client.patch(
        reverse("catalogue-detail", args=(catalogue["id"],)),
        {"name": "Notebook premium", "unit_price": "60.0000", "tax_rate": "12.00"},
        format="json",
    )
    assert changed.status_code == 200

    update_line = {
        "catalogue_item_id": catalogue["id"],
        "description": saved_line["description"],
        "quantity": "3.000",
        "unit_price": saved_line["unit_price"],
        "discount_type": saved_line["discount_type"],
        "discount_value": saved_line["discount_value"],
        "tax_category": saved_line["tax_category"],
        "tax_rate": saved_line["tax_rate"],
    }
    detail = reverse("invoice-detail", args=(created.json()["id"],))
    updated = client.put(detail, invoice_payload([update_line]), format="json")
    assert updated.status_code == 200
    assert updated.json()["lines"][0]["catalogue_item_id"] == catalogue["id"]
    assert updated.json()["lines"][0]["description"] == "Notebook A5"
    assert updated.json()["lines"][0]["unit_price"] == "50.0000"
    assert updated.json()["lines"][0]["quantity"] == "3.000"

    client.patch(
        reverse("catalogue-detail", args=(catalogue["id"],)),
        {"is_active": False},
        format="json",
    )
    inactive_new_line = {**selected_line, "catalogue_item_id": catalogue["id"]}
    inactive_response = client.post(
        reverse("invoice-list-create"), invoice_payload([inactive_new_line]), format="json"
    )
    assert inactive_response.status_code == 400

    finalized = client.post(
        reverse("invoice-finalize", args=(created.json()["id"],)),
        data={},
        format="json",
        HTTP_IDEMPOTENCY_KEY="catalogue-source-finalize-1",
    )
    assert finalized.status_code == 200
    snapshot = finalized.json()
    assert snapshot["lines"][0]["catalogue_item_id"] == catalogue["id"]
    assert snapshot["lines"][0]["unit_price"] == "50.0000"
    saved_line = Invoice.objects.get(shop=shop, public_id=created.json()["id"]).lines.get()
    assert saved_line.catalogue_item_id is not None
    client.patch(
        reverse("catalogue-detail", args=(catalogue["id"],)),
        {"name": "Future notebook", "unit_price": "75.0000"},
        format="json",
    )
    assert client.get(detail).json()["finalized_snapshot"] == snapshot


def test_catalogue_line_can_use_validated_invoice_price_override_without_overriding_tax_defaults():
    _, client = make_shop("catalogue-price-override")
    catalogue = client.post(
        reverse("catalogue-list-create"), item_payload(), format="json"
    ).json()
    selected = line(
        "Forged description",
        "45.0000",
        category="non_gst",
        rate="0.00",
    )
    selected.update(
        catalogue_item_id=catalogue["id"],
        catalogue_price_override=True,
    )

    response = client.post(
        reverse("invoice-preview"), invoice_payload([selected]), format="json"
    )

    assert response.status_code == 200
    assert response.json()["lines"][0]["description"] == "Notebook A5"
    assert response.json()["lines"][0]["unit_price"] == "45.0000"
    assert response.json()["lines"][0]["tax_category"] == "taxable"
    assert response.json()["lines"][0]["tax_rate"] == "18.00"
    assert response.json()["totals"]["grand_total"] == "53.10"


def test_catalogue_search_and_pagination_parameters_are_bounded():
    _, client = make_shop("catalogue-pagination")
    endpoint = reverse("catalogue-list-create")
    for index in range(3):
        response = client.post(endpoint, item_payload(name=f"Item {index}"), format="json")
        assert response.status_code == 201
    first_page = client.get(endpoint, {"limit": 2, "offset": 0}).json()
    assert len(first_page["results"]) == 2
    assert first_page["next_offset"] == 2
    assert client.get(endpoint, {"limit": 51}).status_code == 400
    assert client.get(endpoint, {"search": "x" * 101}).status_code == 400
    assert client.get(endpoint, {"offset": 1_000_001}).status_code == 400


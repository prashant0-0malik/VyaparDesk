from datetime import date
from decimal import Decimal

import pytest
from rest_framework.exceptions import ValidationError

from apps.accounts.models import Shop, User
from apps.billing.calculations import calculate_invoice
from apps.billing.models import DiscountType, PricingMode, TaxCategory
from apps.billing.serializers import InvoiceWriteSerializer

pytestmark = pytest.mark.django_db

VALID_GSTIN = "27AAPFU0939F1ZV"


def shop(registered=True, gstin=VALID_GSTIN):
    owner = User.objects.create_user(username=f"owner-{Shop.objects.count()}", password="safe-pass")
    return Shop.objects.create(
        owner=owner,
        shop_name="Test Shop",
        is_gst_registered=registered,
        gstin=gstin if registered else "",
    )


def invoice_input(**overrides):
    result = {
        "invoice_date": date(2026, 4, 1),
        "place_of_supply": "27",
        "pricing_mode": PricingMode.EXCLUSIVE,
        "customer_name": "Customer",
        "customer_address": "",
        "customer_phone": "",
        "customer_gstin": "",
        "lines": [
            {
                "description": "Rice",
                "quantity": Decimal("1.000"),
                "unit_price": Decimal("100.0000"),
                "discount_type": DiscountType.NONE,
                "discount_value": Decimal("0.00"),
                "tax_category": TaxCategory.TAXABLE,
                "tax_rate": Decimal("18.00"),
            }
        ],
    }
    result.update(overrides)
    return result


def test_half_up_currency_rounding_and_quantity_unit_price_precision():
    registered_shop = shop()
    data = invoice_input(
        lines=[
            {
                "description": "fractional item",
                "quantity": Decimal("0.333"),
                "unit_price": Decimal("10.0050"),
                "discount_type": DiscountType.NONE,
                "discount_value": Decimal("0.00"),
                "tax_category": TaxCategory.TAXABLE,
                "tax_rate": Decimal("18.00"),
            }
        ]
    )

    result = calculate_invoice(data, registered_shop)

    assert result["lines"][0]["line_subtotal"] == Decimal("3.33")
    assert result["lines"][0]["taxable_value"] == Decimal("3.33")
    assert result["lines"][0]["cgst_amount"] == Decimal("0.30")
    assert result["lines"][0]["sgst_amount"] == Decimal("0.30")
    assert result["totals"]["grand_total"] == Decimal("3.93")


def test_half_cent_tax_rounds_half_up_and_split_preserves_total():
    registered_shop = shop()
    data = invoice_input(
        lines=[
            {
                "description": "rounding boundary",
                "quantity": Decimal("1.000"),
                "unit_price": Decimal("0.1000"),
                "discount_type": DiscountType.NONE,
                "discount_value": Decimal("0.00"),
                "tax_category": TaxCategory.TAXABLE,
                "tax_rate": Decimal("5.00"),
            }
        ]
    )

    result = calculate_invoice(data, registered_shop)

    assert result["lines"][0]["line_subtotal"] == Decimal("0.10")
    assert result["totals"]["cgst_total"] + result["totals"]["sgst_total"] == Decimal("0.01")
    assert result["totals"]["grand_total"] == Decimal("0.11")


def test_intra_territory_tax_uses_utgst_component():
    territory_shop = shop(gstin="04AAPFU0939F1ZV")
    data = invoice_input(place_of_supply="04")

    result = calculate_invoice(data, territory_shop)

    assert result["lines"][0]["cgst_amount"] == Decimal("9.00")
    assert result["lines"][0]["sgst_amount"] == Decimal("0")
    assert result["lines"][0]["utgst_amount"] == Decimal("9.00")
    assert result["totals"]["tax_total"] == Decimal("18.00")


def test_inclusive_tax_discount_and_interstate_igst():
    registered_shop = shop()
    data = invoice_input(
        pricing_mode=PricingMode.INCLUSIVE,
        place_of_supply="29",
        customer_gstin="27AAPFU0939F1ZV",
        lines=[
            {
                "description": "inclusive line",
                "quantity": Decimal("1.000"),
                "unit_price": Decimal("118.0000"),
                "discount_type": DiscountType.PERCENT,
                "discount_value": Decimal("10.00"),
                "tax_category": TaxCategory.TAXABLE,
                "tax_rate": Decimal("18.00"),
            }
        ],
    )

    result = calculate_invoice(data, registered_shop)

    line = result["lines"][0]
    assert line["line_subtotal"] == Decimal("118.00")
    assert line["discount_amount"] == Decimal("11.80")
    assert line["taxable_value"] == Decimal("90.00")
    assert line["igst_amount"] == Decimal("16.20")
    assert line["cgst_amount"] == Decimal("0")
    assert line["line_total"] == Decimal("106.20")


def test_gst_categories_remain_distinct_and_non_taxable_categories_have_zero_rate():
    registered_shop = shop()
    lines = []
    for category in (
        TaxCategory.EXEMPT,
        TaxCategory.NIL_RATED,
        TaxCategory.NON_GST,
        TaxCategory.ZERO_RATED,
    ):
        lines.append(
            {
                "description": category,
                "quantity": Decimal("1.000"),
                "unit_price": Decimal("10.0000"),
                "discount_type": DiscountType.NONE,
                "discount_value": Decimal("0.00"),
                "tax_category": category,
                "tax_rate": Decimal("0.00"),
            }
        )

    result = calculate_invoice(invoice_input(lines=lines), registered_shop)

    assert {row["tax_category"] for row in result["tax_breakdown"]} == {
        "exempt",
        "nil_rated",
        "non_gst",
        "zero_rated",
    }
    assert result["totals"]["tax_total"] == Decimal("0")
    assert result["totals"]["taxable_total"] == Decimal("0")


def test_fixed_discount_cannot_exceed_line_value():
    registered_shop = shop()
    data = invoice_input(
        lines=[
            {
                "description": "over-discount",
                "quantity": Decimal("1.000"),
                "unit_price": Decimal("10.0000"),
                "discount_type": DiscountType.AMOUNT,
                "discount_value": Decimal("10.01"),
                "tax_category": TaxCategory.TAXABLE,
                "tax_rate": Decimal("5.00"),
            }
        ]
    )

    with pytest.raises(ValidationError, match="Discount cannot exceed"):
        calculate_invoice(data, registered_shop)


def test_fixed_discount_is_applied_before_tax():
    registered_shop = shop()
    data = invoice_input(
        lines=[
            {
                "description": "fixed discount",
                "quantity": Decimal("2.000"),
                "unit_price": Decimal("50.0000"),
                "discount_type": DiscountType.AMOUNT,
                "discount_value": Decimal("10.00"),
                "tax_category": TaxCategory.TAXABLE,
                "tax_rate": Decimal("5.00"),
            }
        ]
    )

    result = calculate_invoice(data, registered_shop)

    assert result["totals"]["subtotal"] == Decimal("100.00")
    assert result["totals"]["discount_total"] == Decimal("10.00")
    assert result["totals"]["taxable_total"] == Decimal("90.00")
    assert result["totals"]["tax_total"] == Decimal("4.50")
    assert result["totals"]["grand_total"] == Decimal("94.50")


def test_non_gst_shop_cannot_calculate_taxable_supply():
    unregistered_shop = shop(registered=False)

    with pytest.raises(ValidationError, match="require GST registration"):
        calculate_invoice(invoice_input(), unregistered_shop)


def test_legacy_or_unsupported_place_codes_are_rejected():
    registered_shop = shop()
    data = {
        "invoice_date": "2026-04-01",
        "place_of_supply": "28",
        "pricing_mode": PricingMode.EXCLUSIVE,
        "customer_name": "Customer",
        "lines": [
            {
                "description": "Taxable line",
                "quantity": "1.000",
                "unit_price": "10.0000",
                "tax_category": TaxCategory.TAXABLE,
                "tax_rate": "18.00",
            }
        ],
    }

    serializer = InvoiceWriteSerializer(data=data, context={"shop": registered_shop})

    assert not serializer.is_valid()
    assert "place_of_supply" in serializer.errors


def test_taxable_invoice_requires_explicit_place_of_supply_even_with_customer_gstin():
    registered_shop = shop()
    data = invoice_input()
    data.pop("place_of_supply")
    data["customer_gstin"] = "29AAPFU0939F1ZV"
    data["lines"] = [
        {
            **line,
            **{
                key: str(line[key])
                for key in ("quantity", "unit_price", "discount_value", "tax_rate")
            },
        }
        for line in data["lines"]
    ]

    serializer = InvoiceWriteSerializer(data=data, context={"shop": registered_shop})

    assert not serializer.is_valid()
    assert "place_of_supply" in serializer.errors
    data["place_of_supply"] = "29"
    serializer = InvoiceWriteSerializer(data=data, context={"shop": registered_shop})
    assert serializer.is_valid(), serializer.errors
    assert serializer.validated_data["place_of_supply"] == "29"


def test_taxable_consumer_invoice_requires_explicit_place_of_supply():
    registered_shop = shop()
    data = invoice_input()
    data.pop("place_of_supply")
    data["lines"] = [
        {
            **line,
            **{
                key: str(line[key])
                for key in ("quantity", "unit_price", "discount_value", "tax_rate")
            },
        }
        for line in data["lines"]
    ]

    serializer = InvoiceWriteSerializer(data=data, context={"shop": registered_shop})

    assert not serializer.is_valid()
    assert "place_of_supply" in serializer.errors


def test_api_decimal_inputs_reject_json_numbers_and_excess_precision():
    unregistered_shop = shop(registered=False)
    base = {
        "invoice_date": "2026-04-01",
        "place_of_supply": "27",
        "pricing_mode": PricingMode.EXCLUSIVE,
        "customer_name": "Customer",
        "lines": [
            {
                "description": "non-GST",
                "quantity": "1.000",
                "unit_price": "2.0000",
                "tax_category": TaxCategory.NON_GST,
                "tax_rate": "0.00",
            }
        ],
    }
    base.pop("pricing_mode")
    serializer = InvoiceWriteSerializer(data=base, context={"shop": unregistered_shop})
    assert serializer.is_valid()
    assert serializer.validated_data["pricing_mode"] == PricingMode.EXCLUSIVE
    base["lines"][0]["quantity"] = 1.0
    serializer = InvoiceWriteSerializer(data=base, context={"shop": unregistered_shop})
    assert not serializer.is_valid()
    base["lines"][0]["quantity"] = "1.0001"
    serializer = InvoiceWriteSerializer(data=base, context={"shop": unregistered_shop})
    assert not serializer.is_valid()
    base["lines"][0]["quantity"] = "1.000"
    base["lines"][0]["unit_price"] = "2.00001"
    serializer = InvoiceWriteSerializer(data=base, context={"shop": unregistered_shop})
    assert not serializer.is_valid()

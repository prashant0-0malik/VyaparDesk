"""Decimal-only invoice calculation rules for Phase 3."""

from collections import defaultdict
from decimal import ROUND_HALF_UP, Decimal, localcontext

from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework.exceptions import ValidationError

from apps.accounts.validators import normalize_and_validate_gstin

from .models import DiscountType, PricingMode, TaxCategory
from .state_codes import GST_PLACE_OF_SUPPLY_CODES, UTGST_PLACE_OF_SUPPLY_CODES

CENT = Decimal("0.01")
ZERO = Decimal("0")
ONE_HUNDRED = Decimal("100")


def money(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def _line_calculation(line, pricing_mode, seller_state, place_of_supply):
    quantity = line["quantity"]
    unit_price = line["unit_price"]
    tax_category = line["tax_category"]
    tax_rate = line["tax_rate"]
    discount_type = line["discount_type"]
    discount_value = line["discount_value"]

    if quantity <= ZERO:
        raise ValidationError({"lines": "Quantity must be greater than zero."})
    if unit_price < ZERO:
        raise ValidationError({"lines": "Unit price cannot be negative."})
    if discount_value < ZERO:
        raise ValidationError({"lines": "Discount cannot be negative."})
    if tax_category == TaxCategory.TAXABLE:
        if tax_rate <= ZERO or tax_rate > ONE_HUNDRED:
            raise ValidationError(
                {"lines": "Taxable lines require a rate above 0 and at most 100."}
            )
        if not seller_state:
            raise ValidationError({"lines": "GST-taxable lines require a GST-registered shop."})
    elif tax_rate != ZERO:
        raise ValidationError({"lines": "Only taxable lines may have a non-zero tax rate."})

    with localcontext() as context:
        context.prec = 40
        extended = quantity * unit_price
        if discount_type == DiscountType.PERCENT:
            if discount_value > ONE_HUNDRED:
                raise ValidationError({"lines": "Discount percentage cannot exceed 100."})
            raw_discount = extended * discount_value / ONE_HUNDRED
        elif discount_type == DiscountType.AMOUNT:
            raw_discount = discount_value
        elif discount_type == DiscountType.NONE:
            raw_discount = ZERO
            if discount_value != ZERO:
                raise ValidationError(
                    {"lines": "No-discount lines must use a zero discount value."}
                )
        else:
            raise ValidationError({"lines": "Unsupported discount type."})

        if raw_discount > extended:
            raise ValidationError({"lines": "Discount cannot exceed the line value."})

        subtotal = money(extended)
        discount = money(raw_discount)
        discounted = extended - raw_discount
        if pricing_mode == PricingMode.INCLUSIVE and tax_category == TaxCategory.TAXABLE:
            line_total = money(discounted)
            taxable = money(line_total / (Decimal("1") + tax_rate / ONE_HUNDRED))
            tax_total = line_total - taxable
        else:
            taxable = money(discounted)
            tax_total = (
                money(taxable * tax_rate / ONE_HUNDRED)
                if tax_category == TaxCategory.TAXABLE
                else ZERO
            )
            line_total = taxable + tax_total

    cgst = sgst = utgst = igst = ZERO
    if tax_total:
        if place_of_supply == seller_state:
            cgst = money(tax_total / Decimal("2"))
            state_component = tax_total - cgst
            if place_of_supply in UTGST_PLACE_OF_SUPPLY_CODES:
                utgst = state_component
            else:
                sgst = state_component
        else:
            igst = tax_total

    return {
        "line_subtotal": subtotal,
        "discount_amount": discount,
        "taxable_value": taxable,
        "cgst_amount": cgst,
        "sgst_amount": sgst,
        "utgst_amount": utgst,
        "igst_amount": igst,
        "line_total": line_total,
    }


def calculate_invoice(invoice_data, shop):
    """Calculate line and invoice totals from validated decimal inputs."""
    seller_state = None
    if shop.is_gst_registered:
        try:
            seller_state = normalize_and_validate_gstin(shop.gstin, True)[:2]
        except DjangoValidationError as exc:
            raise ValidationError(exc.message_dict) from exc
    if (
        any(
            line["tax_category"] in (TaxCategory.TAXABLE, TaxCategory.ZERO_RATED)
            for line in invoice_data["lines"]
        )
        and not seller_state
    ):
        raise ValidationError(
            {"lines": "Taxable and zero-rated supplies require GST registration."}
        )
    if (
        any(
            line["tax_category"] in (TaxCategory.TAXABLE, TaxCategory.ZERO_RATED)
            for line in invoice_data["lines"]
        )
        and seller_state not in GST_PLACE_OF_SUPPLY_CODES
    ):
        raise ValidationError(
            {"lines": "The shop GSTIN uses a state code unsupported by this billing scope."}
        )

    calculated_lines = []
    grouped = defaultdict(
        lambda: {
            "taxable_value": ZERO,
            "cgst_amount": ZERO,
            "sgst_amount": ZERO,
            "utgst_amount": ZERO,
            "igst_amount": ZERO,
        }
    )
    totals = {
        "subtotal": ZERO,
        "discount_total": ZERO,
        "taxable_total": ZERO,
        "cgst_total": ZERO,
        "sgst_total": ZERO,
        "utgst_total": ZERO,
        "igst_total": ZERO,
        "tax_total": ZERO,
        "grand_total": ZERO,
    }

    for line in invoice_data["lines"]:
        result = _line_calculation(
            line,
            invoice_data["pricing_mode"],
            seller_state,
            invoice_data["place_of_supply"],
        )
        calculated_lines.append({**line, **result})
        totals["subtotal"] += result["line_subtotal"]
        totals["discount_total"] += result["discount_amount"]
        if line["tax_category"] == TaxCategory.TAXABLE:
            totals["taxable_total"] += result["taxable_value"]
        totals["cgst_total"] += result["cgst_amount"]
        totals["sgst_total"] += result["sgst_amount"]
        totals["utgst_total"] += result["utgst_amount"]
        totals["igst_total"] += result["igst_amount"]
        totals["grand_total"] += result["line_total"]
        key = (line["tax_category"], line["tax_rate"])
        for field in grouped[key]:
            line_field = field
            grouped[key][field] += result[line_field]

    totals["tax_total"] = (
        totals["cgst_total"] + totals["sgst_total"] + totals["utgst_total"] + totals["igst_total"]
    )
    tax_rows = [
        {
            "tax_category": category,
            "tax_rate": rate,
            **amounts,
        }
        for (category, rate), amounts in sorted(grouped.items(), key=lambda item: item[0])
    ]
    return {"lines": calculated_lines, "totals": totals, "tax_breakdown": tax_rows}

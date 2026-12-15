import hashlib
import json
from datetime import date
from decimal import Decimal

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import APIException, NotFound, ValidationError

from apps.accounts.models import Shop
from apps.accounts.validators import normalize_and_validate_gstin

from .calculations import calculate_invoice
from .models import (
    FinalizationIdempotency,
    Invoice,
    InvoiceAuditEvent,
    InvoiceLine,
    InvoiceSequence,
    InvoiceStatus,
    NumberingConfig,
    TaxBreakdown,
)


class Conflict(APIException):
    status_code = 409
    default_detail = "The requested invoice state conflicts with its current state."
    default_code = "conflict"


def shop_for_user(user):
    try:
        return Shop.objects.get(owner=user)
    except Shop.DoesNotExist as exc:
        raise NotFound("Configure shop settings before creating invoices.") from exc


def financial_year_for(invoice_date: date) -> str:
    start_year = invoice_date.year if invoice_date.month >= 4 else invoice_date.year - 1
    return f"{start_year}-{(start_year + 1) % 100:02d}"


def _decimal_string(value):
    return format(value, "f") if isinstance(value, Decimal) else value


def invoice_input_from_model(invoice):
    return {
        "invoice_date": invoice.invoice_date,
        "place_of_supply": invoice.place_of_supply,
        "pricing_mode": invoice.pricing_mode,
        "customer_name": invoice.customer_name,
        "customer_address": invoice.customer_address,
        "customer_phone": invoice.customer_phone,
        "customer_email": invoice.customer_email,
        "customer_city": invoice.customer_city,
        "customer_state": invoice.customer_state,
        "customer_pin_code": invoice.customer_pin_code,
        "customer_gstin": invoice.customer_gstin,
        "customer_id": (
            str(invoice.customer_record.public_id) if invoice.customer_record_id else None
        ),
        "lines": [
            {
                "catalogue_item_id": (
                    str(line.catalogue_item.public_id) if line.catalogue_item_id else None
                ),
                "description": line.description,
                "quantity": line.quantity,
                "unit_price": line.unit_price,
                "discount_type": line.discount_type,
                "discount_value": line.discount_value,
                "tax_category": line.tax_category,
                "tax_rate": line.tax_rate,
            }
            for line in invoice.lines.select_related("catalogue_item").all()
        ],
    }


def invoice_fingerprint(invoice):
    source = invoice_input_from_model(invoice)

    def canonical(value):
        if isinstance(value, Decimal):
            return format(value, "f")
        if isinstance(value, date):
            return value.isoformat()
        if isinstance(value, dict):
            return {key: canonical(item) for key, item in sorted(value.items())}
        if isinstance(value, list):
            return [canonical(item) for item in value]
        return value

    body = {"invoice_id": str(invoice.public_id), "data": canonical(source)}
    encoded = json.dumps(body, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def apply_calculation(invoice, input_data, result):
    header_fields = (
        "invoice_date",
        "place_of_supply",
        "pricing_mode",
        "customer_name",
        "customer_address",
        "customer_phone",
        "customer_email",
        "customer_city",
        "customer_state",
        "customer_pin_code",
        "customer_gstin",
        "customer_record",
    )
    for field in header_fields:
        setattr(invoice, field, input_data[field])
    for field, value in result["totals"].items():
        setattr(invoice, field, value)
    invoice.save()

    invoice.lines.all().delete()
    for position, line in enumerate(result["lines"], start=1):
        line_data = {key: value for key, value in line.items() if key != "catalogue_item"}
        catalogue_item = input_data["lines"][position - 1].get("catalogue_item")
        InvoiceLine.objects.create(
            invoice=invoice,
            position=position,
            catalogue_item=catalogue_item,
            **line_data,
        )

    invoice.tax_breakdown.all().delete()
    for tax_row in result["tax_breakdown"]:
        TaxBreakdown.objects.create(invoice=invoice, **tax_row)
    return invoice


@transaction.atomic
def create_draft(shop, user, validated_data):
    calculation = calculate_invoice(validated_data, shop)
    invoice = Invoice.objects.create(
        shop=shop,
        created_by=user,
        invoice_date=validated_data["invoice_date"],
        place_of_supply=validated_data["place_of_supply"],
        pricing_mode=validated_data["pricing_mode"],
        customer_name=validated_data["customer_name"],
        customer_address=validated_data["customer_address"],
        customer_phone=validated_data["customer_phone"],
        customer_email=validated_data["customer_email"],
        customer_city=validated_data["customer_city"],
        customer_state=validated_data["customer_state"],
        customer_pin_code=validated_data["customer_pin_code"],
        customer_gstin=validated_data["customer_gstin"],
        customer_record=validated_data["customer_record"],
    )
    return apply_calculation(invoice, validated_data, calculation)


@transaction.atomic
def replace_draft(invoice, validated_data):
    try:
        invoice = (
            Invoice.objects.select_for_update()
            .select_related("shop")
            .get(pk=invoice.pk, shop=invoice.shop)
        )
    except Invoice.DoesNotExist as exc:
        raise NotFound("Invoice not found.") from exc
    if invoice.status != InvoiceStatus.DRAFT:
        raise Conflict("Finalized or cancelled invoices cannot be edited.")
    calculation = calculate_invoice(validated_data, invoice.shop)
    return apply_calculation(invoice, validated_data, calculation)


@transaction.atomic
def delete_draft(shop_id, invoice_public_id):
    shop = Shop.objects.select_for_update().get(pk=shop_id)
    invoice = (
        Invoice.objects.select_for_update().filter(shop=shop, public_id=invoice_public_id).first()
    )
    if invoice is None:
        raise NotFound("Invoice not found.")
    if invoice.status != InvoiceStatus.DRAFT:
        raise Conflict("Finalized or cancelled invoices cannot be deleted.")
    invoice.delete()


def _line_public_data(line):
    data = {
        "position": line.position,
        "description": line.description,
        "quantity": _decimal_string(line.quantity),
        "unit_price": _decimal_string(line.unit_price),
        "discount_type": line.discount_type,
        "discount_value": _decimal_string(line.discount_value),
        "tax_category": line.tax_category,
        "tax_rate": _decimal_string(line.tax_rate),
        "line_subtotal": _decimal_string(line.line_subtotal),
        "discount_amount": _decimal_string(line.discount_amount),
        "taxable_value": _decimal_string(line.taxable_value),
        "cgst_amount": _decimal_string(line.cgst_amount),
        "sgst_amount": _decimal_string(line.sgst_amount),
        "utgst_amount": _decimal_string(line.utgst_amount),
        "igst_amount": _decimal_string(line.igst_amount),
        "line_total": _decimal_string(line.line_total),
    }
    if line.catalogue_item_id:
        data["catalogue_item_id"] = str(line.catalogue_item.public_id)
    return data


def invoice_public_data(invoice, *, immutable=False):
    if immutable and invoice.finalized_snapshot:
        return invoice.finalized_snapshot
    data = {
        "id": str(invoice.public_id),
        "status": invoice.status,
        "invoice_number": invoice.invoice_number,
        "financial_year": invoice.financial_year,
        "sequence_number": invoice.sequence_number,
        "invoice_date": invoice.invoice_date.isoformat(),
        "place_of_supply": invoice.place_of_supply,
        "pricing_mode": invoice.pricing_mode,
        "customer": {
            "name": invoice.customer_name,
            "address": invoice.customer_address,
            "phone": invoice.customer_phone,
            "email": invoice.customer_email,
            "city": invoice.customer_city,
            "state": invoice.customer_state,
            "pin_code": invoice.customer_pin_code,
            "gstin": invoice.customer_gstin,
            "id": str(invoice.customer_record.public_id) if invoice.customer_record_id else None,
        },
        "lines": [_line_public_data(line) for line in invoice.lines.all()],
        "tax_breakdown": [
            {
                "tax_category": row.tax_category,
                "tax_rate": _decimal_string(row.tax_rate),
                "taxable_value": _decimal_string(row.taxable_value),
                "cgst_amount": _decimal_string(row.cgst_amount),
                "sgst_amount": _decimal_string(row.sgst_amount),
                "utgst_amount": _decimal_string(row.utgst_amount),
                "igst_amount": _decimal_string(row.igst_amount),
            }
            for row in invoice.tax_breakdown.all()
        ],
        "totals": {
            field: _decimal_string(getattr(invoice, field))
            for field in (
                "subtotal",
                "discount_total",
                "taxable_total",
                "cgst_total",
                "sgst_total",
                "utgst_total",
                "igst_total",
                "tax_total",
                "grand_total",
            )
        },
        "shop_snapshot": invoice.shop_snapshot,
        "finalized_snapshot": invoice.finalized_snapshot,
        "finalized_at": invoice.finalized_at.isoformat() if invoice.finalized_at else None,
        "cancellation": None,
    }
    if invoice.status == InvoiceStatus.CANCELLED:
        data["cancellation"] = {
            "reason": invoice.cancellation_reason,
            "cancelled_at": invoice.cancelled_at.isoformat() if invoice.cancelled_at else None,
            "replacement_invoice": (
                str(invoice.replacement_invoice.public_id) if invoice.replacement_invoice else None
            ),
        }
    return data


def _snapshot_for_finalized(invoice):
    lines = [_line_public_data(line) for line in invoice.lines.all()]
    tax_rows = invoice_public_data(invoice)["tax_breakdown"]
    totals = invoice_public_data(invoice)["totals"]
    return {
        "id": str(invoice.public_id),
        "status": InvoiceStatus.FINALIZED,
        "invoice_number": invoice.invoice_number,
        "financial_year": invoice.financial_year,
        "sequence_number": invoice.sequence_number,
        "invoice_date": invoice.invoice_date.isoformat(),
        "pricing_mode": invoice.pricing_mode,
        "place_of_supply": invoice.place_of_supply,
        "shop": {
            "shop_name": invoice.shop.shop_name,
            "address": invoice.shop.address,
            "phone": invoice.shop.phone,
            "email": invoice.shop.email,
            "is_gst_registered": invoice.shop.is_gst_registered,
            "gstin": invoice.shop.gstin,
        },
        "customer": {
            "name": invoice.customer_name,
            "address": invoice.customer_address,
            "phone": invoice.customer_phone,
            "email": invoice.customer_email,
            "city": invoice.customer_city,
            "state": invoice.customer_state,
            "pin_code": invoice.customer_pin_code,
            "gstin": invoice.customer_gstin,
            "id": str(invoice.customer_record.public_id) if invoice.customer_record_id else None,
        },
        "lines": lines,
        "tax_breakdown": tax_rows,
        "totals": totals,
        "finalized_at": invoice.finalized_at.isoformat(),
    }


@transaction.atomic
def finalize_invoice(shop_id, user, invoice_public_id, idempotency_key):
    # Locking the shop serializes first-sequence creation and all allocations for that shop.
    shop = Shop.objects.select_for_update().get(pk=shop_id)
    invoice = (
        Invoice.objects.select_for_update()
        .select_related("shop")
        .filter(shop=shop, public_id=invoice_public_id)
        .first()
    )
    if invoice is None:
        raise NotFound("Invoice not found.")

    fingerprint = invoice_fingerprint(invoice)
    existing_key = FinalizationIdempotency.objects.filter(shop=shop, key=idempotency_key).first()
    if existing_key:
        if existing_key.invoice_id == invoice.pk and existing_key.request_hash == fingerprint:
            return existing_key.response_snapshot, True
        raise Conflict("This idempotency key was already used for different request data.")
    if invoice.status != InvoiceStatus.DRAFT:
        raise Conflict("Only draft invoices can be finalized.")
    if invoice.invoice_date > timezone.localdate():
        raise ValidationError({"invoice_date": "Invoice date cannot be in the future."})

    if shop.is_gst_registered:
        try:
            normalize_and_validate_gstin(shop.gstin, True)
        except DjangoValidationError as exc:
            raise ValidationError(exc.message_dict) from exc

    config, _ = NumberingConfig.objects.select_for_update().get_or_create(shop=shop)
    financial_year = financial_year_for(invoice.invoice_date)
    sequence, _ = InvoiceSequence.objects.select_for_update().get_or_create(
        shop=shop, financial_year=financial_year
    )
    sequence.last_number += 1
    sequence.save(update_fields=("last_number",))
    invoice.financial_year = financial_year
    invoice.sequence_number = sequence.last_number
    invoice.invoice_number = (
        f"{config.prefix}/{financial_year}/{sequence.last_number:0{config.sequence_width}d}"
    )

    source = invoice_input_from_model(invoice)
    result = calculate_invoice(source, shop)
    for field, value in result["totals"].items():
        setattr(invoice, field, value)
    for saved_line, calculated_line in zip(invoice.lines.all(), result["lines"], strict=True):
        for field in (
            "line_subtotal",
            "discount_amount",
            "taxable_value",
            "cgst_amount",
            "sgst_amount",
            "utgst_amount",
            "igst_amount",
            "line_total",
        ):
            setattr(saved_line, field, calculated_line[field])
        saved_line.save(
            update_fields=(
                "line_subtotal",
                "discount_amount",
                "taxable_value",
                "cgst_amount",
                "sgst_amount",
                "utgst_amount",
                "igst_amount",
                "line_total",
            )
        )
    invoice.tax_breakdown.all().delete()
    for tax_row in result["tax_breakdown"]:
        TaxBreakdown.objects.create(invoice=invoice, **tax_row)

    invoice.status = InvoiceStatus.FINALIZED
    invoice.finalized_by = user
    invoice.finalized_at = timezone.now()
    invoice.shop_snapshot = {
        "shop_name": shop.shop_name,
        "address": shop.address,
        "phone": shop.phone,
        "email": shop.email,
        "is_gst_registered": shop.is_gst_registered,
        "gstin": shop.gstin,
    }
    invoice.save()
    snapshot = _snapshot_for_finalized(invoice)
    invoice.finalized_snapshot = snapshot
    invoice.save(update_fields=("finalized_snapshot",))
    InvoiceAuditEvent.objects.create(
        invoice=invoice,
        actor=user,
        event_type="finalized",
        details={
            "invoice_number": invoice.invoice_number,
            "financial_year": financial_year,
            "grand_total": snapshot["totals"]["grand_total"],
        },
    )
    FinalizationIdempotency.objects.create(
        shop=shop,
        key=idempotency_key,
        request_hash=fingerprint,
        invoice=invoice,
        response_snapshot=snapshot,
    )
    return snapshot, False


@transaction.atomic
def cancel_invoice(shop, user, invoice_public_id, reason, replacement_public_id=None):
    locked_shop = Shop.objects.select_for_update().get(pk=shop.pk)
    invoice = (
        Invoice.objects.select_for_update()
        .filter(shop=locked_shop, public_id=invoice_public_id)
        .first()
    )
    if invoice is None:
        raise NotFound("Invoice not found.")
    if invoice.status != InvoiceStatus.FINALIZED:
        raise Conflict("Only finalized invoices can be cancelled.")

    replacement = None
    if replacement_public_id:
        replacement = Invoice.objects.filter(
            shop=locked_shop,
            public_id=replacement_public_id,
            status=InvoiceStatus.FINALIZED,
        ).first()
        if replacement is None or replacement.pk == invoice.pk:
            raise ValidationError(
                {"replacement_invoice": "Select another finalized invoice belonging to this shop."}
            )

    invoice.status = InvoiceStatus.CANCELLED
    invoice.cancellation_reason = reason.strip()
    invoice.cancelled_at = timezone.now()
    invoice.replacement_invoice = replacement
    invoice.save(
        update_fields=(
            "status",
            "cancellation_reason",
            "cancelled_at",
            "replacement_invoice",
            "updated_at",
        )
    )
    InvoiceAuditEvent.objects.create(
        invoice=invoice,
        actor=user,
        event_type="cancelled",
        details={
            "reason": invoice.cancellation_reason,
            "replacement_invoice": str(replacement.public_id) if replacement else None,
            "refund_recorded": False,
        },
    )
    return invoice

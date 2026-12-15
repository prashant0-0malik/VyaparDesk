from decimal import Decimal

from django.db import transaction
from django.db.models import Sum
from rest_framework.exceptions import NotFound, ValidationError

from .models import (
    Invoice,
    InvoiceAuditEvent,
    InvoicePayment,
    InvoiceStatus,
    PaymentReversal,
)
from .services import Conflict


def money_string(value):
    return format(value.quantize(Decimal("0.01")), ".2f")


def _active_paid_total(invoice):
    total = (
        InvoicePayment.objects.filter(invoice=invoice, reversal__isnull=True).aggregate(
            value=Sum("amount")
        )["value"]
        or Decimal("0.00")
    )
    return total


def payment_status(invoice, paid_total=None):
    paid = _active_paid_total(invoice) if paid_total is None else paid_total
    if paid <= 0:
        return "unpaid"
    if paid >= invoice.grand_total:
        return "paid"
    return "partially_paid"


def payment_summary(invoice):
    paid = _active_paid_total(invoice)
    balance = max(invoice.grand_total - paid, Decimal("0.00"))
    payments = []
    payment_rows = invoice.payments.select_related("reversal", "recorded_by").order_by(
        "received_at", "pk"
    )
    for payment in payment_rows:
        reversal = getattr(payment, "reversal", None)
        payments.append(
            {
                "id": str(payment.public_id),
                "amount": money_string(payment.amount),
                "method": payment.method,
                "reference": payment.reference,
                "received_at": payment.received_at.isoformat(),
                "recorded_by": payment.recorded_by.username if payment.recorded_by else None,
                "reversal": (
                    {
                        "reason": reversal.reason,
                        "reversed_at": reversal.reversed_at.isoformat(),
                        "reversed_by": reversal.reversed_by.username
                        if reversal.reversed_by
                        else None,
                    }
                    if reversal
                    else None
                ),
            }
        )
    return {
        "invoice_id": str(invoice.public_id),
        "grand_total": money_string(invoice.grand_total),
        "paid_total": money_string(paid),
        "balance_due": money_string(balance),
        "payment_status": payment_status(invoice, paid),
        "payments": payments,
    }


@transaction.atomic
def record_payment(*, shop_id, invoice_public_id, actor, amount, method, reference=""):
    invoice = (
        Invoice.objects.select_for_update()
        .filter(shop_id=shop_id, public_id=invoice_public_id)
        .first()
    )
    if invoice is None:
        raise NotFound("Invoice not found.")
    if invoice.status != InvoiceStatus.FINALIZED:
        raise Conflict("Payments can only be recorded for finalized invoices.")
    if amount <= 0:
        raise ValidationError({"amount": "Payment amount must be greater than zero."})
    remaining = invoice.grand_total - _active_paid_total(invoice)
    if amount > remaining:
        raise ValidationError({"amount": "Payment cannot exceed the remaining balance."})
    payment = InvoicePayment.objects.create(
        invoice=invoice,
        amount=amount,
        method=method,
        reference=reference.strip(),
        recorded_by=actor,
    )
    InvoiceAuditEvent.objects.create(
        invoice=invoice,
        actor=actor,
        event_type="payment_recorded",
        details={
            "payment_id": str(payment.public_id),
            "amount": money_string(amount),
            "method": method,
        },
    )
    return payment_summary(invoice)


@transaction.atomic
def reverse_payment(*, shop_id, payment_public_id, actor, reason):
    payment = (
        InvoicePayment.objects.select_related("invoice")
        .filter(public_id=payment_public_id, invoice__shop_id=shop_id)
        .first()
    )
    if payment is None:
        raise NotFound("Payment not found.")
    invoice = Invoice.objects.select_for_update().get(pk=payment.invoice_id, shop_id=shop_id)
    payment = InvoicePayment.objects.select_for_update().get(pk=payment.pk)
    if hasattr(payment, "reversal"):
        raise Conflict("This payment has already been reversed.")
    reversal = PaymentReversal.objects.create(
        payment=payment,
        reason=reason.strip(),
        reversed_by=actor,
    )
    InvoiceAuditEvent.objects.create(
        invoice=invoice,
        actor=actor,
        event_type="payment_reversed",
        details={
            "payment_id": str(payment.public_id),
            "amount": format(payment.amount, "f"),
            "reversal_id": reversal.pk,
            "actual_refund_recorded": False,
        },
    )
    return payment_summary(invoice)


def collection_summary(shop_id, start_at=None, end_at=None):
    payments = InvoicePayment.objects.filter(invoice__shop_id=shop_id)
    reversals = PaymentReversal.objects.filter(payment__invoice__shop_id=shop_id)
    if start_at:
        payments = payments.filter(received_at__date__gte=start_at)
        reversals = reversals.filter(reversed_at__date__gte=start_at)
    if end_at:
        payments = payments.filter(received_at__date__lte=end_at)
        reversals = reversals.filter(reversed_at__date__lte=end_at)
    received = payments.aggregate(value=Sum("amount"))["value"] or Decimal("0.00")
    reversed_amount = reversals.aggregate(value=Sum("payment__amount"))["value"] or Decimal("0.00")
    return received - reversed_amount


def payment_date_bounds(request):
    from datetime import date

    start = request.query_params.get("start_date")
    end = request.query_params.get("end_date")
    try:
        start_date = date.fromisoformat(start) if start else None
        end_date = date.fromisoformat(end) if end else None
    except ValueError as exc:
        raise ValidationError({"date": "Dates must use YYYY-MM-DD format."}) from exc
    if (start and start_date.isoformat() != start) or (end and end_date.isoformat() != end):
        raise ValidationError({"date": "Dates must use YYYY-MM-DD format."})
    if start_date and end_date and start_date > end_date:
        raise ValidationError({"start_date": "Start date must be on or before end date."})
    return start_date, end_date

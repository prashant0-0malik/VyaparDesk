import csv
from datetime import date
from decimal import Decimal
from io import StringIO

from django.db.models import Count, Q, Sum
from django.http import HttpResponse
from rest_framework import status
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.renderers import BaseRenderer
from rest_framework.response import Response
from rest_framework.views import APIView

from .calculations import calculate_invoice
from .models import CatalogueItem, Customer, Invoice, InvoiceStatus, NumberingConfig
from .payments import (
    collection_summary,
    money_string,
    payment_date_bounds,
    payment_summary,
    record_payment,
    reverse_payment,
)
from .serializers import (
    CancellationSerializer,
    CatalogueItemSerializer,
    CustomerSerializer,
    InvoiceWriteSerializer,
    NumberingSettingsSerializer,
    PaymentInputSerializer,
    PaymentReversalSerializer,
)
from .services import (
    Conflict,
    cancel_invoice,
    create_draft,
    delete_draft,
    finalize_invoice,
    invoice_public_data,
    replace_draft,
    shop_for_user,
)


def json_values(value):
    if isinstance(value, Decimal):
        return format(value, "f")
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, dict):
        return {key: json_values(item) for key, item in value.items()}
    if isinstance(value, list):
        return [json_values(item) for item in value]
    return value


def owned_invoice(shop, public_id):
    invoice = (
        Invoice.objects.select_related("shop", "replacement_invoice", "customer_record")
        .prefetch_related("lines__catalogue_item", "tax_breakdown")
        .filter(shop=shop, public_id=public_id)
        .first()
    )
    if invoice is None:
        raise NotFound("Invoice not found.")
    return invoice


class CatalogueCollectionView(APIView):
    permission_classes = [IsAuthenticated]
    max_page_size = 50

    def get(self, request):
        shop = shop_for_user(request.user)
        queryset = CatalogueItem.objects.filter(shop=shop)
        active = request.query_params.get("active", "true")
        if active == "true":
            queryset = queryset.filter(is_active=True)
        elif active == "false":
            queryset = queryset.filter(is_active=False)
        elif active != "all":
            raise ValidationError({"active": "Use true, false, or all."})

        search = request.query_params.get("search", "").strip()
        if len(search) > 100:
            raise ValidationError({"search": "Search must be 100 characters or fewer."})
        if search:
            queryset = queryset.filter(Q(name__icontains=search) | Q(sku__icontains=search))

        try:
            limit = int(request.query_params.get("limit", self.max_page_size))
            offset = int(request.query_params.get("offset", 0))
        except ValueError as exc:
            raise ValidationError(
                {"pagination": "Limit and offset must be whole numbers."}
            ) from exc
        if not 1 <= limit <= self.max_page_size or not 0 <= offset <= 1_000_000:
            raise ValidationError(
                {"pagination": "Use a limit from 1 to 50 and an offset from 0 to 1000000."}
            )

        count = queryset.count()
        rows = queryset.order_by("name", "pk")[offset : offset + limit]
        next_offset = offset + limit if offset + limit < count else None
        return Response(
            {
                "count": count,
                "next_offset": next_offset,
                "results": CatalogueItemSerializer(rows, many=True).data,
            }
        )

    def post(self, request):
        shop = shop_for_user(request.user)
        serializer = CatalogueItemSerializer(data=request.data, context={"shop": shop})
        serializer.is_valid(raise_exception=True)
        item = serializer.save(shop=shop)
        return Response(CatalogueItemSerializer(item).data, status=status.HTTP_201_CREATED)


class CatalogueItemDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def _owned(self, shop, item_id):
        item = CatalogueItem.objects.filter(shop=shop, public_id=item_id).first()
        if item is None:
            raise NotFound("Catalogue item not found.")
        return item

    def get(self, request, item_id):
        item = self._owned(shop_for_user(request.user), item_id)
        return Response(CatalogueItemSerializer(item).data)

    def patch(self, request, item_id):
        shop = shop_for_user(request.user)
        item = self._owned(shop, item_id)
        serializer = CatalogueItemSerializer(
            item, data=request.data, partial=True, context={"shop": shop}
        )
        serializer.is_valid(raise_exception=True)
        item = serializer.save()
        return Response(CatalogueItemSerializer(item).data)


class CustomerCollectionView(APIView):
    permission_classes = [IsAuthenticated]
    max_page_size = 50

    def get(self, request):
        shop = shop_for_user(request.user)
        queryset = Customer.objects.filter(shop=shop)
        active = request.query_params.get("active", "true")
        if active == "true":
            queryset = queryset.filter(is_active=True)
        elif active == "false":
            queryset = queryset.filter(is_active=False)
        elif active != "all":
            raise ValidationError({"active": "Use true, false, or all."})
        search = request.query_params.get("search", "").strip()
        if len(search) > 100:
            raise ValidationError({"search": "Search must be 100 characters or fewer."})
        if search:
            queryset = queryset.filter(
                Q(name__icontains=search)
                | Q(phone__icontains=search)
                | Q(email__icontains=search)
                | Q(gstin__icontains=search)
            )
        try:
            limit = int(request.query_params.get("limit", self.max_page_size))
            offset = int(request.query_params.get("offset", 0))
        except ValueError as exc:
            raise ValidationError(
                {"pagination": "Limit and offset must be whole numbers."}
            ) from exc
        if not 1 <= limit <= self.max_page_size or not 0 <= offset <= 1_000_000:
            raise ValidationError(
                {"pagination": "Use a limit from 1 to 50 and an offset from 0 to 1000000."}
            )
        count = queryset.count()
        rows = queryset.order_by("name", "pk")[offset : offset + limit]
        return Response({
            "count": count,
            "next_offset": offset + limit if offset + limit < count else None,
            "results": CustomerSerializer(rows, many=True).data,
        })

    def post(self, request):
        shop = shop_for_user(request.user)
        serializer = CustomerSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        customer = serializer.save(shop=shop)
        return Response(CustomerSerializer(customer).data, status=status.HTTP_201_CREATED)


class CustomerDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def _owned(self, shop, customer_id):
        customer = Customer.objects.filter(shop=shop, public_id=customer_id).first()
        if customer is None:
            raise NotFound("Customer not found.")
        return customer

    def get(self, request, customer_id):
        customer = self._owned(shop_for_user(request.user), customer_id)
        return Response(CustomerSerializer(customer).data)

    def patch(self, request, customer_id):
        customer = self._owned(shop_for_user(request.user), customer_id)
        serializer = CustomerSerializer(customer, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        return Response(CustomerSerializer(serializer.save()).data)


class CustomerActivationView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, customer_id, action):
        if request.data:
            raise ValidationError({"detail": "Activation does not accept a request body."})
        customer = Customer.objects.filter(
            shop=shop_for_user(request.user), public_id=customer_id
        ).first()
        if customer is None:
            raise NotFound("Customer not found.")
        customer.is_active = action == "activate"
        customer.save(update_fields=("is_active", "updated_at"))
        return Response(CustomerSerializer(customer).data)


class InvoicePreviewView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        shop = shop_for_user(request.user)
        serializer = InvoiceWriteSerializer(data=request.data, context={"shop": shop})
        serializer.is_valid(raise_exception=True)
        result = calculate_invoice(serializer.validated_data, shop)
        preview_lines = []
        for line in result["lines"]:
            catalogue_item = line.get("catalogue_item")
            public_line = {key: value for key, value in line.items() if key != "catalogue_item"}
            if catalogue_item:
                public_line["catalogue_item_id"] = str(catalogue_item.public_id)
            preview_lines.append(public_line)
        return Response(
            json_values(
                {
                    "invoice_date": serializer.validated_data["invoice_date"],
                    "pricing_mode": serializer.validated_data["pricing_mode"],
                    "place_of_supply": serializer.validated_data["place_of_supply"],
                    "customer": {
                        "id": str(serializer.validated_data["customer_record"].public_id)
                        if serializer.validated_data["customer_record"] else None,
                        "name": serializer.validated_data["customer_name"],
                        "address": serializer.validated_data["customer_address"],
                        "phone": serializer.validated_data["customer_phone"],
                        "email": serializer.validated_data["customer_email"],
                        "city": serializer.validated_data["customer_city"],
                        "state": serializer.validated_data["customer_state"],
                        "pin_code": serializer.validated_data["customer_pin_code"],
                        "gstin": serializer.validated_data["customer_gstin"],
                    },
                    **result,
                    "lines": preview_lines,
                }
            )
        )


class InvoiceCollectionView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        shop = shop_for_user(request.user)
        invoices = (
            Invoice.objects.filter(shop=shop)
            .select_related("replacement_invoice", "customer_record")
            .prefetch_related("lines__catalogue_item", "tax_breakdown")
        )
        state = request.query_params.get("status")
        if state:
            if state not in InvoiceStatus.values:
                raise ValidationError({"status": "Unsupported invoice status."})
            invoices = invoices.filter(status=state)
        return Response([invoice_public_data(invoice) for invoice in invoices])

    def post(self, request):
        shop = shop_for_user(request.user)
        serializer = InvoiceWriteSerializer(data=request.data, context={"shop": shop})
        serializer.is_valid(raise_exception=True)
        invoice = create_draft(shop, request.user, serializer.validated_data)
        return Response(invoice_public_data(invoice), status=status.HTTP_201_CREATED)


class InvoiceDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, invoice_id):
        shop = shop_for_user(request.user)
        return Response(invoice_public_data(owned_invoice(shop, invoice_id)))

    def put(self, request, invoice_id):
        shop = shop_for_user(request.user)
        invoice = owned_invoice(shop, invoice_id)
        if invoice.status != InvoiceStatus.DRAFT:
            raise Conflict("Finalized or cancelled invoices cannot be edited.")
        serializer = InvoiceWriteSerializer(
            data=request.data, context={"shop": shop, "invoice": invoice}
        )
        serializer.is_valid(raise_exception=True)
        invoice = replace_draft(invoice, serializer.validated_data)
        return Response(invoice_public_data(invoice))

    def delete(self, request, invoice_id):
        shop = shop_for_user(request.user)
        delete_draft(shop.pk, invoice_id)
        return Response(status=status.HTTP_204_NO_CONTENT)


class InvoiceFinalizeView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, invoice_id):
        if request.data:
            raise ValidationError({"detail": "Finalization does not accept a request body."})
        key = request.headers.get("Idempotency-Key", "")
        if not 8 <= len(key) <= 128 or not key.isascii() or any(char.isspace() for char in key):
            raise ValidationError(
                {"Idempotency-Key": "Provide a non-empty 8–128 character key without spaces."}
            )
        shop = shop_for_user(request.user)
        snapshot, replay = finalize_invoice(shop.pk, request.user, invoice_id, key)
        return Response(
            snapshot,
            status=status.HTTP_200_OK,
            headers={
                "Idempotency-Replayed": "true" if replay else "false",
            },
        )


class InvoiceCancelView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, invoice_id):
        shop = shop_for_user(request.user)
        serializer = CancellationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        invoice = cancel_invoice(
            shop,
            request.user,
            invoice_id,
            serializer.validated_data["reason"],
            serializer.validated_data.get("replacement_invoice"),
        )
        return Response(invoice_public_data(invoice))


class NumberingSettingsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        shop = shop_for_user(request.user)
        config = NumberingConfig.objects.filter(shop=shop).first()
        return Response(
            {
                "prefix": config.prefix if config else "VD",
                "sequence_width": config.sequence_width if config else 6,
            }
        )

    def put(self, request):
        shop = shop_for_user(request.user)
        serializer = NumberingSettingsSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        config, _ = NumberingConfig.objects.get_or_create(shop=shop)
        config.prefix = serializer.validated_data["prefix"]
        config.sequence_width = serializer.validated_data["sequence_width"]
        config.save(update_fields=("prefix", "sequence_width", "updated_at"))
        return Response(
            {
                "prefix": config.prefix,
                "sequence_width": config.sequence_width,
            }
        )


class InvoicePaymentsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, invoice_id):
        shop = shop_for_user(request.user)
        return Response(payment_summary(owned_invoice(shop, invoice_id)))

    def post(self, request, invoice_id):
        shop = shop_for_user(request.user)
        serializer = PaymentInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        result = record_payment(
            shop_id=shop.pk,
            invoice_public_id=invoice_id,
            actor=request.user,
            **serializer.validated_data,
        )
        return Response(result, status=status.HTTP_201_CREATED)


class PaymentReversalView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, payment_id):
        shop = shop_for_user(request.user)
        serializer = PaymentReversalSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        result = reverse_payment(
            shop_id=shop.pk,
            payment_public_id=payment_id,
            actor=request.user,
            reason=serializer.validated_data["reason"],
        )
        return Response(result)


class DashboardSummaryView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        shop = shop_for_user(request.user)
        start_date, end_date = payment_date_bounds(request)
        invoices = Invoice.objects.filter(shop=shop)
        if start_date:
            invoices = invoices.filter(invoice_date__gte=start_date)
        if end_date:
            invoices = invoices.filter(invoice_date__lte=end_date)
        values = invoices.aggregate(
            finalized=Sum("grand_total", filter=Q(status=InvoiceStatus.FINALIZED)),
            cancelled=Sum("grand_total", filter=Q(status=InvoiceStatus.CANCELLED)),
        )
        counts = invoices.aggregate(
            total=Count("id"),
            drafts=Count("id", filter=Q(status=InvoiceStatus.DRAFT)),
            finalized=Count("id", filter=Q(status=InvoiceStatus.FINALIZED)),
            cancelled=Count("id", filter=Q(status=InvoiceStatus.CANCELLED)),
        )
        return Response(
            {
                "start_date": start_date.isoformat() if start_date else None,
                "end_date": end_date.isoformat() if end_date else None,
                "invoice_counts": counts,
                "invoice_values": {
                    "finalized": money_string(values["finalized"] or Decimal("0.00")),
                    "cancelled_excluded_from_finalized": money_string(
                        values["cancelled"] or Decimal("0.00")
                    ),
                },
                "net_amount_collected": money_string(
                    collection_summary(shop.pk, start_date, end_date)
                ),
            }
        )


class CsvRenderer(BaseRenderer):
    media_type = "text/csv"
    format = "csv"
    charset = "utf-8"

    def render(self, data, accepted_media_type=None, renderer_context=None):
        return data if data is not None else b""


class InvoiceCsvExportView(APIView):
    permission_classes = [IsAuthenticated]
    renderer_classes = [CsvRenderer]

    def get(self, request):
        shop = shop_for_user(request.user)
        start_date, end_date = payment_date_bounds(request)
        if not start_date or not end_date:
            raise ValidationError({"date": "Both start_date and end_date are required for export."})
        invoices = (
            Invoice.objects.filter(shop=shop, invoice_date__range=(start_date, end_date))
            .select_related("replacement_invoice")
            .order_by("invoice_date", "created_at")
            .prefetch_related("payments__reversal")
        )
        output = StringIO(newline="")
        writer = csv.writer(output)
        writer.writerow(
            [
                "invoice_number", "invoice_date", "status", "customer_name", "customer_address",
                "customer_phone", "customer_gstin", "pricing_mode", "subtotal", "tax_total",
                "invoice_value", "paid_total", "balance_due", "payment_status",
                "cancellation_reason", "replacement_invoice",
            ]
        )
        for invoice in invoices:
            summary = payment_summary(invoice)
            saved = invoice.finalized_snapshot or {}
            customer = saved.get("customer") or {
                "name": invoice.customer_name,
                "address": invoice.customer_address,
                "phone": invoice.customer_phone,
                "gstin": invoice.customer_gstin,
            }
            totals = saved.get("totals") or {
                "subtotal": format(invoice.subtotal, "f"),
                "tax_total": format(invoice.tax_total, "f"),
                "grand_total": format(invoice.grand_total, "f"),
            }
            values = [
                invoice.invoice_number or "",
                invoice.invoice_date.isoformat(),
                invoice.status,
                customer.get("name", ""),
                customer.get("address", ""),
                customer.get("phone", ""),
                customer.get("gstin", ""),
                invoice.pricing_mode,
                totals.get("subtotal", "0.00"),
                totals.get("tax_total", "0.00"),
                totals.get("grand_total", "0.00"),
                summary["paid_total"],
                summary["balance_due"],
                summary["payment_status"],
                invoice.cancellation_reason,
                invoice.replacement_invoice.invoice_number if invoice.replacement_invoice else "",
            ]
            writer.writerow([_csv_safe(value) for value in values])
        response = HttpResponse(output.getvalue(), content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = (
            f'attachment; filename="vyapardesk-invoices-{start_date.isoformat()}-'
            f'{end_date.isoformat()}.csv"'
        )
        response["X-Content-Type-Options"] = "nosniff"
        return response


def _csv_safe(value):
    text = str(value)
    probe = text.lstrip(" \t\r\n\x00\ufeff")
    if probe.startswith(("=", "+", "-", "@", "\t", "\r", "\n")):
        return "'" + text
    return text

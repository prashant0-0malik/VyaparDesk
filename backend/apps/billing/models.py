import uuid

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import Q

from apps.accounts.models import Shop


class PricingMode(models.TextChoices):
    EXCLUSIVE = "tax_exclusive", "Tax exclusive"
    INCLUSIVE = "tax_inclusive", "Tax inclusive"


class InvoiceStatus(models.TextChoices):
    DRAFT = "draft", "Draft"
    FINALIZED = "finalized", "Finalized"
    CANCELLED = "cancelled", "Cancelled"


class TaxCategory(models.TextChoices):
    TAXABLE = "taxable", "Taxable"
    EXEMPT = "exempt", "Exempt"
    NIL_RATED = "nil_rated", "Nil rated"
    NON_GST = "non_gst", "Non-GST"
    ZERO_RATED = "zero_rated", "Zero rated"


class DiscountType(models.TextChoices):
    NONE = "none", "None"
    AMOUNT = "amount", "Amount"
    PERCENT = "percent", "Percent"


class NumberingConfig(models.Model):
    shop = models.OneToOneField(Shop, on_delete=models.CASCADE, related_name="numbering_config")
    prefix = models.CharField(max_length=20, default="VD")
    sequence_width = models.PositiveSmallIntegerField(
        default=6, validators=[MinValueValidator(4), MaxValueValidator(10)]
    )
    updated_at = models.DateTimeField(auto_now=True)


class CatalogueItem(models.Model):
    """Reusable, shop-owned invoice-line defaults; never a live invoice reference."""

    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    shop = models.ForeignKey(Shop, on_delete=models.CASCADE, related_name="catalogue_items")
    name = models.CharField(max_length=240)
    sku = models.CharField(max_length=80, blank=True)
    unit_price = models.DecimalField(
        max_digits=14,
        decimal_places=4,
        validators=[MinValueValidator(0)],
    )
    tax_category = models.CharField(max_length=12, choices=TaxCategory.choices)
    tax_rate = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("name", "id")
        indexes = [
            models.Index(
                fields=("shop", "is_active", "name"),
                name="catalogue_shop_active_name_idx",
            ),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(unit_price__gte=0),
                name="catalogue_price_nonnegative",
            ),
            models.CheckConstraint(
                condition=(
                    Q(tax_category__in=TaxCategory.values)
                    & Q(tax_rate__gte=0, tax_rate__lte=100)
                    & (
                        Q(tax_category=TaxCategory.TAXABLE, tax_rate__gt=0)
                        | Q(
                            tax_category__in=(
                                TaxCategory.EXEMPT,
                                TaxCategory.NIL_RATED,
                                TaxCategory.NON_GST,
                                TaxCategory.ZERO_RATED,
                            ),
                            tax_rate=0,
                        )
                    )
                ),
                name="catalogue_tax_config_valid",
            ),
        ]


class Customer(models.Model):
    """Shop-owned customer contact defaults; invoices retain their own copies."""

    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    shop = models.ForeignKey(Shop, on_delete=models.CASCADE, related_name="customers")
    name = models.CharField(max_length=160)
    phone = models.CharField(max_length=20, blank=True)
    email = models.EmailField(max_length=254, blank=True)
    address = models.CharField(max_length=500, blank=True)
    city = models.CharField(max_length=120, blank=True)
    state = models.CharField(max_length=120, blank=True)
    place_of_supply = models.CharField(max_length=2, blank=True)
    pin_code = models.CharField(max_length=6, blank=True)
    gstin = models.CharField(max_length=15, blank=True)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("name", "id")
        indexes = [
            models.Index(
                fields=("shop", "is_active", "name"), name="customer_shop_active_name_idx"
            ),
        ]


class InvoiceSequence(models.Model):
    shop = models.ForeignKey(Shop, on_delete=models.CASCADE, related_name="invoice_sequences")
    financial_year = models.CharField(max_length=7)
    last_number = models.PositiveBigIntegerField(default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=("shop", "financial_year"), name="uniq_shop_invoice_fy_sequence"
            ),
        ]


class Invoice(models.Model):
    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    shop = models.ForeignKey(Shop, on_delete=models.PROTECT, related_name="invoices")
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="created_invoices",
    )
    finalized_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="finalized_invoices",
    )
    invoice_date = models.DateField()
    place_of_supply = models.CharField(max_length=2)
    pricing_mode = models.CharField(max_length=20, choices=PricingMode.choices)
    customer_name = models.CharField(max_length=160)
    customer_address = models.CharField(max_length=500, blank=True)
    customer_phone = models.CharField(max_length=20, blank=True)
    customer_record = models.ForeignKey(
        Customer,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="invoices",
    )
    customer_email = models.EmailField(max_length=254, blank=True)
    customer_city = models.CharField(max_length=120, blank=True)
    customer_state = models.CharField(max_length=120, blank=True)
    customer_pin_code = models.CharField(max_length=6, blank=True)
    customer_gstin = models.CharField(max_length=15, blank=True)
    status = models.CharField(
        max_length=12, choices=InvoiceStatus.choices, default=InvoiceStatus.DRAFT
    )
    invoice_number = models.CharField(max_length=50, null=True, blank=True)
    financial_year = models.CharField(max_length=7, blank=True)
    sequence_number = models.PositiveBigIntegerField(null=True, blank=True)
    subtotal = models.DecimalField(max_digits=24, decimal_places=2, default=0)
    discount_total = models.DecimalField(max_digits=24, decimal_places=2, default=0)
    taxable_total = models.DecimalField(max_digits=24, decimal_places=2, default=0)
    cgst_total = models.DecimalField(max_digits=24, decimal_places=2, default=0)
    sgst_total = models.DecimalField(max_digits=24, decimal_places=2, default=0)
    utgst_total = models.DecimalField(max_digits=24, decimal_places=2, default=0)
    igst_total = models.DecimalField(max_digits=24, decimal_places=2, default=0)
    tax_total = models.DecimalField(max_digits=24, decimal_places=2, default=0)
    grand_total = models.DecimalField(max_digits=24, decimal_places=2, default=0)
    shop_snapshot = models.JSONField(null=True, blank=True)
    finalized_snapshot = models.JSONField(null=True, blank=True)
    finalized_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    cancellation_reason = models.CharField(max_length=500, blank=True)
    replacement_invoice = models.ForeignKey(
        "self",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="replaced_invoices",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-invoice_date", "-created_at")
        constraints = [
            models.UniqueConstraint(
                fields=("shop", "invoice_number"),
                condition=Q(invoice_number__isnull=False),
                name="uniq_shop_invoice_number",
            ),
            models.UniqueConstraint(
                fields=("shop", "financial_year", "sequence_number"),
                condition=Q(sequence_number__isnull=False),
                name="uniq_shop_fy_invoice_sequence",
            ),
            models.CheckConstraint(
                condition=(
                    Q(status=InvoiceStatus.DRAFT, invoice_number__isnull=True)
                    | Q(
                        status__in=(InvoiceStatus.FINALIZED, InvoiceStatus.CANCELLED),
                        invoice_number__isnull=False,
                    )
                ),
                name="invoice_number_matches_lifecycle_status",
            ),
        ]


class InvoiceLine(models.Model):
    invoice = models.ForeignKey(Invoice, on_delete=models.CASCADE, related_name="lines")
    catalogue_item = models.ForeignKey(
        CatalogueItem,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="invoice_lines",
    )
    position = models.PositiveSmallIntegerField()
    description = models.CharField(max_length=240)
    quantity = models.DecimalField(max_digits=12, decimal_places=3)
    unit_price = models.DecimalField(max_digits=14, decimal_places=4)
    discount_type = models.CharField(
        max_length=10, choices=DiscountType.choices, default=DiscountType.NONE
    )
    discount_value = models.DecimalField(max_digits=22, decimal_places=2, default=0)
    tax_category = models.CharField(max_length=12, choices=TaxCategory.choices)
    tax_rate = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    line_subtotal = models.DecimalField(max_digits=24, decimal_places=2, default=0)
    discount_amount = models.DecimalField(max_digits=24, decimal_places=2, default=0)
    taxable_value = models.DecimalField(max_digits=24, decimal_places=2, default=0)
    cgst_amount = models.DecimalField(max_digits=24, decimal_places=2, default=0)
    sgst_amount = models.DecimalField(max_digits=24, decimal_places=2, default=0)
    utgst_amount = models.DecimalField(max_digits=24, decimal_places=2, default=0)
    igst_amount = models.DecimalField(max_digits=24, decimal_places=2, default=0)
    line_total = models.DecimalField(max_digits=24, decimal_places=2, default=0)

    class Meta:
        ordering = ("position", "id")
        constraints = [
            models.UniqueConstraint(
                fields=("invoice", "position"), name="uniq_invoice_line_position"
            ),
        ]


class TaxBreakdown(models.Model):
    invoice = models.ForeignKey(Invoice, on_delete=models.CASCADE, related_name="tax_breakdown")
    tax_category = models.CharField(max_length=12, choices=TaxCategory.choices)
    tax_rate = models.DecimalField(max_digits=5, decimal_places=2)
    taxable_value = models.DecimalField(max_digits=24, decimal_places=2, default=0)
    cgst_amount = models.DecimalField(max_digits=24, decimal_places=2, default=0)
    sgst_amount = models.DecimalField(max_digits=24, decimal_places=2, default=0)
    utgst_amount = models.DecimalField(max_digits=24, decimal_places=2, default=0)
    igst_amount = models.DecimalField(max_digits=24, decimal_places=2, default=0)

    class Meta:
        ordering = ("tax_category", "tax_rate")
        constraints = [
            models.UniqueConstraint(
                fields=("invoice", "tax_category", "tax_rate"), name="uniq_invoice_tax_breakdown"
            ),
        ]


class FinalizationIdempotency(models.Model):
    shop = models.ForeignKey(Shop, on_delete=models.PROTECT, related_name="finalization_keys")
    key = models.CharField(max_length=128)
    request_hash = models.CharField(max_length=64)
    invoice = models.OneToOneField(
        Invoice, on_delete=models.PROTECT, related_name="finalization_idempotency"
    )
    response_snapshot = models.JSONField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=("shop", "key"), name="uniq_shop_finalization_key"),
        ]


class InvoiceAuditEvent(models.Model):
    invoice = models.ForeignKey(Invoice, on_delete=models.PROTECT, related_name="audit_events")
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="invoice_audit_events",
    )
    event_type = models.CharField(max_length=24)
    details = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("created_at", "id")


class PaymentMethod(models.TextChoices):
    CASH = "cash", "Cash"
    UPI = "upi", "UPI"
    CARD = "card", "Card"
    OTHER = "other", "Other"


class InvoicePayment(models.Model):
    """Immutable record of a payment received; no gateway or refund is implied."""

    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    invoice = models.ForeignKey(Invoice, on_delete=models.PROTECT, related_name="payments")
    amount = models.DecimalField(max_digits=24, decimal_places=2)
    method = models.CharField(max_length=8, choices=PaymentMethod.choices)
    reference = models.CharField(max_length=120, blank=True)
    received_at = models.DateTimeField(auto_now_add=True)
    recorded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="recorded_invoice_payments",
    )

    def save(self, *args, **kwargs):
        if self.pk and type(self).objects.filter(pk=self.pk).exists():
            raise ValidationError("Payment records are immutable.")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValidationError("Payment records are immutable.")


class PaymentReversal(models.Model):
    """Audited full reversal of one payment; the original payment remains unchanged."""

    payment = models.OneToOneField(
        InvoicePayment, on_delete=models.PROTECT, related_name="reversal"
    )
    reason = models.CharField(max_length=500)
    reversed_at = models.DateTimeField(auto_now_add=True)
    reversed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="reversed_invoice_payments",
    )

    def save(self, *args, **kwargs):
        if self.pk and type(self).objects.filter(pk=self.pk).exists():
            raise ValidationError("Payment reversals are immutable.")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValidationError("Payment reversals are immutable.")

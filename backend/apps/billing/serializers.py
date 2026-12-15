import re
from decimal import Decimal

from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers

from apps.accounts.validators import GSTIN_PATTERN, normalize_and_validate_gstin

from .models import CatalogueItem, Customer, DiscountType, PaymentMethod, PricingMode, TaxCategory
from .state_codes import GST_PLACE_OF_SUPPLY_CODES


class DecimalStringField(serializers.DecimalField):
    """Require JSON strings so binary floats never enter financial calculations."""

    def to_internal_value(self, data):
        if not isinstance(data, str):
            self.fail("invalid")
        return super().to_internal_value(data)


class InvoiceLineInputSerializer(serializers.Serializer):
    catalogue_item_id = serializers.UUIDField(required=False)
    catalogue_price_override = serializers.BooleanField(required=False, default=False)
    description = serializers.CharField(max_length=240, trim_whitespace=True)
    quantity = DecimalStringField(max_digits=12, decimal_places=3, min_value=Decimal("0.001"))
    unit_price = DecimalStringField(max_digits=14, decimal_places=4, min_value=Decimal("0"))
    discount_type = serializers.ChoiceField(choices=DiscountType.choices, default=DiscountType.NONE)
    discount_value = DecimalStringField(
        max_digits=22, decimal_places=2, min_value=Decimal("0"), default=Decimal("0.00")
    )
    tax_category = serializers.ChoiceField(choices=TaxCategory.choices)
    tax_rate = DecimalStringField(
        max_digits=5, decimal_places=2, min_value=Decimal("0"), default=Decimal("0.00")
    )

    def validate_description(self, value):
        if not value:
            raise serializers.ValidationError("Description is required.")
        return value


class InvoiceWriteSerializer(serializers.Serializer):
    invoice_date = serializers.DateField()
    place_of_supply = serializers.RegexField(
        r"^(?:0[1-9]|[12][0-9]|3[0-8]|97)$", required=False
    )
    pricing_mode = serializers.ChoiceField(
        choices=PricingMode.choices,
        default=PricingMode.EXCLUSIVE,
    )
    customer_name = serializers.CharField(max_length=160, trim_whitespace=True)
    customer_address = serializers.CharField(
        max_length=500, allow_blank=True, required=False, default=""
    )
    customer_phone = serializers.CharField(
        max_length=20, allow_blank=True, required=False, default=""
    )
    customer_gstin = serializers.CharField(
        max_length=15, allow_blank=True, required=False, default=""
    )
    customer_id = serializers.UUIDField(required=False, allow_null=True, default=None)
    customer_email = serializers.EmailField(
        max_length=254, allow_blank=True, required=False, default=""
    )
    customer_city = serializers.CharField(
        max_length=120, allow_blank=True, required=False, default=""
    )
    customer_state = serializers.CharField(
        max_length=120, allow_blank=True, required=False, default=""
    )
    customer_pin_code = serializers.CharField(
        max_length=6, allow_blank=True, required=False, default=""
    )
    lines = InvoiceLineInputSerializer(many=True, min_length=1, max_length=100)

    def to_internal_value(self, data):
        if isinstance(data, dict):
            unknown = set(data) - set(self.fields)
            if unknown:
                raise serializers.ValidationError(
                    {key: "Unknown or read-only field." for key in sorted(unknown)}
                )
        return super().to_internal_value(data)

    def validate_invoice_date(self, value):
        from django.utils import timezone

        if value > timezone.localdate():
            raise serializers.ValidationError("Invoice date cannot be in the future.")
        return value

    def validate_place_of_supply(self, value):
        if value not in GST_PLACE_OF_SUPPLY_CODES:
            raise serializers.ValidationError("Enter a supported Indian place-of-supply code.")
        return value

    def validate_customer_name(self, value):
        if not value:
            raise serializers.ValidationError("Customer name is required.")
        return value

    def validate_customer_phone(self, value):
        value = value.strip()
        if value and not re.fullmatch(r"\+?[0-9][0-9 ()-]{6,18}", value):
            raise serializers.ValidationError("Enter a valid phone number.")
        return value

    def validate_customer_gstin(self, value):
        value = value.strip().upper()
        if value and not GSTIN_PATTERN.fullmatch(value):
            raise serializers.ValidationError("Enter a GSTIN in the 15-character format.")
        return value

    def validate_customer_pin_code(self, value):
        value = value.strip()
        if value and not re.fullmatch(r"[1-9][0-9]{5}", value):
            raise serializers.ValidationError("Enter a valid 6-digit PIN code.")
        return value

    def validate(self, attrs):
        shop = self.context["shop"]
        existing_invoice = self.context.get("invoice")
        customer_id = attrs.pop("customer_id", None)
        customer = None
        if customer_id is not None:
            customer = Customer.objects.filter(shop=shop, public_id=customer_id).first()
            if customer is None:
                raise serializers.ValidationError(
                    {"customer_id": "Select a customer from your customer list."}
                )
            is_existing_customer = bool(
                existing_invoice and existing_invoice.customer_record_id == customer.pk
            )
            if not customer.is_active and not is_existing_customer:
                raise serializers.ValidationError(
                    {"customer_id": "Select an active customer."}
                )
            if not is_existing_customer:
                # New selections resolve defaults from the authenticated shop's record.
                # Once linked to a draft, its copied invoice details are independently editable.
                attrs.update(
                    customer_name=customer.name,
                    customer_address=customer.address,
                    customer_phone=customer.phone,
                    customer_email=customer.email,
                    customer_city=customer.city,
                    customer_state=customer.state,
                    customer_pin_code=customer.pin_code,
                    customer_gstin=customer.gstin,
                )
        attrs["customer_record"] = customer
        existing_lines = (
            list(existing_invoice.lines.order_by("position")) if existing_invoice else []
        )
        for index, line in enumerate(attrs["lines"]):
            catalogue_item_id = line.pop("catalogue_item_id", None)
            catalogue_price_override = line.pop("catalogue_price_override", False)
            if catalogue_item_id is None:
                continue
            item = CatalogueItem.objects.filter(shop=shop, public_id=catalogue_item_id).first()
            if item is None:
                raise serializers.ValidationError(
                    {"lines": {index: {"catalogue_item_id": "Select an item from your catalogue."}}}
                )
            existing_line = existing_lines[index] if index < len(existing_lines) else None
            is_existing_line = bool(
                existing_line and existing_line.catalogue_item_id == item.pk
            )
            if not item.is_active and not is_existing_line:
                raise serializers.ValidationError(
                    {
                        "lines": {
                            index: {"catalogue_item_id": "Select an active catalogue item."}
                        }
                    }
                )
            if not is_existing_line:
                # New catalogue lines use server-owned current defaults. Existing draft
                # lines keep their saved price and tax values when defaults later change.
                # A validated sale-price override is explicitly editable; tax defaults
                # and item identity remain server-owned.
                line["description"] = item.name
                line["tax_category"] = item.tax_category
                line["tax_rate"] = item.tax_rate
                if not catalogue_price_override:
                    line["unit_price"] = item.unit_price
            line["catalogue_item"] = item

        if shop.is_gst_registered:
            try:
                normalize_and_validate_gstin(shop.gstin, True)
            except DjangoValidationError as exc:
                raise serializers.ValidationError(exc.message_dict) from exc
        if not shop.is_gst_registered and any(
            line["tax_category"] in (TaxCategory.TAXABLE, TaxCategory.ZERO_RATED)
            for line in attrs["lines"]
        ):
            raise serializers.ValidationError(
                {"lines": "Taxable and zero-rated supplies require a GST-registered shop."}
            )
        # A recipient GSTIN identifies its registration state, not necessarily
        # the place of supply for the transaction (for example, goods may be
        # delivered elsewhere and services follow transaction-specific rules).
        # Require an explicit place of supply for every taxable invoice.
        place_of_supply = attrs.get("place_of_supply")
        if not place_of_supply:
            if any(line["tax_category"] == TaxCategory.TAXABLE for line in attrs["lines"]):
                raise serializers.ValidationError(
                    {"place_of_supply": "Select the place of supply for taxable supplies."}
                )
            elif shop.is_gst_registered:
                place_of_supply = shop.gstin[:2]
            else:
                # Place of supply is not used for non-taxable lines. Preserve
                # the existing legacy placeholder for unregistered shops.
                place_of_supply = "27"
            if place_of_supply not in GST_PLACE_OF_SUPPLY_CODES:
                raise serializers.ValidationError(
                    {
                        "place_of_supply": "Select a supported place-of-supply state or territory."
                    }
                )
        attrs["place_of_supply"] = place_of_supply
        for index, line in enumerate(attrs["lines"]):
            rate = line["tax_rate"]
            discount = line["discount_value"]
            category = line["tax_category"]
            if line["discount_type"] == DiscountType.PERCENT and discount > Decimal("100"):
                raise serializers.ValidationError(
                    {"lines": {index: {"discount_value": "Discount percentage cannot exceed 100."}}}
                )
            if line["discount_type"] == DiscountType.NONE and discount:
                raise serializers.ValidationError(
                    {"lines": {index: {"discount_value": "No-discount lines must use zero."}}}
                )
            if category == TaxCategory.TAXABLE and not Decimal("0") < rate <= Decimal("100"):
                raise serializers.ValidationError(
                    {
                        "lines": {
                            index: {
                                "tax_rate": "Taxable lines require a rate above 0 and at most 100."
                            }
                        }
                    }
                )
            if category != TaxCategory.TAXABLE and rate != Decimal("0"):
                raise serializers.ValidationError(
                    {
                        "lines": {
                            index: {"tax_rate": "Only taxable lines may have a non-zero tax rate."}
                        }
                    }
                )
        return attrs


class CustomerSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    place_of_supply = serializers.ChoiceField(
        choices=tuple((code, code) for code in sorted(GST_PLACE_OF_SUPPLY_CODES)),
        required=False,
        allow_blank=True,
    )

    class Meta:
        model = Customer
        fields = (
            "id", "name", "phone", "email", "address", "city", "state",
            "place_of_supply", "pin_code",
            "gstin", "is_active", "created_at", "updated_at",
        )
        read_only_fields = ("id", "is_active", "created_at", "updated_at")

    def to_internal_value(self, data):
        if isinstance(data, dict):
            writable = set(self.fields) - set(self.Meta.read_only_fields)
            unknown = set(data) - writable
            if unknown:
                raise serializers.ValidationError(
                    {key: "Unknown or read-only field." for key in sorted(unknown)}
                )
        return super().to_internal_value(data)

    def validate_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Customer name is required.")
        return value

    def validate_phone(self, value):
        value = value.strip()
        if value and not re.fullmatch(r"\+?[0-9][0-9 ()-]{6,18}", value):
            raise serializers.ValidationError("Enter a valid phone number.")
        return value

    def validate_gstin(self, value):
        value = value.strip().upper()
        if value and not GSTIN_PATTERN.fullmatch(value):
            raise serializers.ValidationError("Enter a GSTIN in the 15-character format.")
        return value

    def validate_pin_code(self, value):
        value = value.strip()
        if value and not re.fullmatch(r"[1-9][0-9]{5}", value):
            raise serializers.ValidationError("Enter a valid 6-digit PIN code.")
        return value


class CatalogueItemSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    unit_price = DecimalStringField(max_digits=14, decimal_places=4, min_value=Decimal("0"))
    tax_rate = DecimalStringField(
        max_digits=5, decimal_places=2, min_value=Decimal("0"), default=Decimal("0.00")
    )

    class Meta:
        model = CatalogueItem
        fields = ("id", "name", "sku", "unit_price", "tax_category", "tax_rate", "is_active")
        read_only_fields = ("id",)

    def to_internal_value(self, data):
        if isinstance(data, dict):
            writable = set(self.fields) - set(self.Meta.read_only_fields)
            unknown = set(data) - writable
            if unknown:
                raise serializers.ValidationError(
                    {key: "Unknown or read-only field." for key in sorted(unknown)}
                )
        return super().to_internal_value(data)

    def validate_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Item name is required.")
        return value

    def validate_sku(self, value):
        return value.strip()

    def validate(self, attrs):
        item = self.instance
        category = attrs.get("tax_category", item.tax_category if item else None)
        rate = attrs.get("tax_rate", item.tax_rate if item else Decimal("0"))
        shop = self.context["shop"]
        if category == TaxCategory.TAXABLE and not Decimal("0") < rate <= Decimal("100"):
            raise serializers.ValidationError(
                {"tax_rate": "Taxable items require a rate above 0 and at most 100."}
            )
        if category != TaxCategory.TAXABLE and rate != Decimal("0"):
            raise serializers.ValidationError(
                {"tax_rate": "Only taxable items may have a non-zero tax rate."}
            )
        if not shop.is_gst_registered and category in (TaxCategory.TAXABLE, TaxCategory.ZERO_RATED):
            raise serializers.ValidationError(
                {"tax_category": "Taxable and zero-rated items require a GST-registered shop."}
            )
        return attrs


class NumberingSettingsSerializer(serializers.Serializer):
    prefix = serializers.RegexField(r"^[A-Z0-9][A-Z0-9/-]{0,19}$")
    sequence_width = serializers.IntegerField(min_value=4, max_value=10, default=6)

    def to_internal_value(self, data):
        if isinstance(data, dict):
            unknown = set(data) - set(self.fields)
            if unknown:
                raise serializers.ValidationError(
                    {key: "Unknown or read-only field." for key in sorted(unknown)}
                )
        return super().to_internal_value(data)


class CancellationSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=500, trim_whitespace=True)
    replacement_invoice = serializers.UUIDField(required=False, allow_null=True)

    def to_internal_value(self, data):
        if isinstance(data, dict):
            unknown = set(data) - set(self.fields)
            if unknown:
                raise serializers.ValidationError(
                    {key: "Unknown field." for key in sorted(unknown)}
                )
        return super().to_internal_value(data)

    def validate_reason(self, value):
        if not value:
            raise serializers.ValidationError("A cancellation reason is required.")
        return value


class PaymentInputSerializer(serializers.Serializer):
    amount = DecimalStringField(max_digits=24, decimal_places=2, min_value=Decimal("0.01"))
    method = serializers.ChoiceField(choices=PaymentMethod.choices)
    reference = serializers.CharField(max_length=120, allow_blank=True, required=False, default="")

    def to_internal_value(self, data):
        if isinstance(data, dict):
            unknown = set(data) - set(self.fields)
            if unknown:
                raise serializers.ValidationError(
                    {key: "Unknown field." for key in sorted(unknown)}
                )
        return super().to_internal_value(data)


class PaymentReversalSerializer(serializers.Serializer):
    reason = serializers.CharField(max_length=500, trim_whitespace=True)

    def to_internal_value(self, data):
        if isinstance(data, dict):
            unknown = set(data) - set(self.fields)
            if unknown:
                raise serializers.ValidationError(
                    {key: "Unknown field." for key in sorted(unknown)}
                )
        return super().to_internal_value(data)

    def validate_reason(self, value):
        if not value:
            raise serializers.ValidationError("A reversal reason is required.")
        return value

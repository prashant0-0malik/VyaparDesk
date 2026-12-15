import re

from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers

from .models import Shop, User
from .validators import normalize_and_validate_gstin


class UserSummarySerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ("id", "username", "email", "first_name", "last_name")


class ShopSettingsSerializer(serializers.ModelSerializer):
    class Meta:
        model = Shop
        fields = (
            "shop_name",
            "address",
            "phone",
            "email",
            "is_gst_registered",
            "gstin",
        )

    def validate_shop_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Shop name is required.")
        return value

    def validate_phone(self, value):
        value = value.strip()
        if value and not re.fullmatch(r"\+?[0-9][0-9 ()-]{6,18}", value):
            raise serializers.ValidationError("Enter a valid phone number.")
        return value

    def validate_gstin(self, value):
        return (value or "").strip().upper()

    def validate(self, attrs):
        if isinstance(self.initial_data, dict):
            unknown = set(self.initial_data) - set(self.fields)
            if unknown:
                raise serializers.ValidationError({
                    field: "Unknown or read-only field." for field in sorted(unknown)
                })

        registered = attrs.get(
            "is_gst_registered",
            getattr(self.instance, "is_gst_registered", False),
        )
        gstin = attrs.get("gstin", getattr(self.instance, "gstin", ""))
        try:
            attrs["gstin"] = normalize_and_validate_gstin(gstin, registered)
        except DjangoValidationError as exc:
            raise serializers.ValidationError(exc.message_dict) from exc
        return attrs

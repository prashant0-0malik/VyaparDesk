"""Project user model. Keep this in place before creating initial migrations."""
from django.conf import settings
from django.contrib.auth.models import AbstractUser
from django.db import models
from django.db.models import Q

from .validators import normalize_and_validate_gstin


class User(AbstractUser):
    """VyaparDesk account identity; additional fields require explicit review."""


class Shop(models.Model):
    """The single shop profile owned by one account in the v1 product."""

    owner = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="shop",
    )
    shop_name = models.CharField(max_length=160)
    address = models.CharField(max_length=500, blank=True)
    phone = models.CharField(max_length=20, blank=True)
    email = models.EmailField(blank=True)
    is_gst_registered = models.BooleanField(default=False)
    gstin = models.CharField(max_length=15, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=(
                    Q(is_gst_registered=True, gstin__gt="")
                    | Q(is_gst_registered=False, gstin="")
                ),
                name="shop_gstin_matches_registration_status",
            ),
        ]

    def clean(self):
        super().clean()
        self.shop_name = self.shop_name.strip()
        self.address = self.address.strip()
        self.phone = self.phone.strip()
        self.email = self.email.strip()
        self.gstin = normalize_and_validate_gstin(
            self.gstin, self.is_gst_registered
        )

    def __str__(self):
        return self.shop_name


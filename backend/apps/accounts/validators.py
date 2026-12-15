"""Shop-profile validators. GSTIN format checks are not tax calculations."""
import re

from django.core.exceptions import ValidationError

GSTIN_PATTERN = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")


def normalize_and_validate_gstin(value: str, is_gst_registered: bool) -> str:
    gstin = (value or "").strip().upper()
    if is_gst_registered:
        if not gstin:
            raise ValidationError({"gstin": "Enter a GSTIN for a GST-registered shop."})
        if not GSTIN_PATTERN.fullmatch(gstin):
            raise ValidationError({"gstin": "Enter a GSTIN in the 15-character format."})
    elif gstin:
        raise ValidationError({"gstin": "GSTIN must be blank when the shop is not GST-registered."})
    return gstin

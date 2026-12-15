"""Supported GST state/territory codes for this limited billing scope."""

GST_PLACE_OF_SUPPLY_CODES = (
    {f"{number:02d}" for number in range(1, 25)}
    | {"26", "27"}
    | {f"{number:02d}" for number in range(29, 39)}
    | {"97"}
)

# Union territories without a legislature levy UTGST rather than SGST for an
# intra-territory supply. Delhi, Jammu and Kashmir, and Puducherry use SGST.
UTGST_PLACE_OF_SUPPLY_CODES = {"04", "26", "31", "35", "38", "97"}

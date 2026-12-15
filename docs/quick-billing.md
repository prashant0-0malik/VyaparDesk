# Quick billing / POS

Quick Billing is an alternate invoice-entry screen at `/quick-billing`; the existing invoice editor remains available. It is a faster frontend over the existing invoice APIs, not a second billing engine.

## Operator flow

1. Search active catalogue items by name or item code. Results are fetched from the authenticated shop's existing bounded catalogue endpoint; the screen does not preload the entire catalogue.
2. Add each result to the cart. Selecting the same item again increases its quantity. Quantity, the per-invoice rate, and line discount can be adjusted. Tax category and rate are taken from the shop-owned catalogue defaults for a newly selected item.
3. Add one-off lines separately. They remain manual invoice lines and are never saved to the catalogue automatically. Catalogue and manual lines can appear together on the same invoice.
4. Choose a saved customer or enter a name and optional details. Customer data is copied to this invoice under the existing invoice rules.
5. Request Preview totals to see the backend calculation. The frontend does not calculate authoritative totals.
6. Save a draft, then review the server-saved totals and optional payment amount before confirming. Confirmation uses the existing invoice finalization endpoint and its browser-session idempotency key. A non-empty payment is recorded through the existing payment endpoint after finalization; a blank payment leaves the invoice unpaid.
7. The finalized invoice detail page shows payment status and existing print controls. If payment recording returns an uncertain error after finalization, open Payments and verify whether a record exists before retrying; the application does not automatically retry payment writes.

## Catalogue price edits and tax defaults

New catalogue selections default to current server-owned description, unit price, category, and rate. If the owner changes the rate in the POS cart, the client sends `catalogue_price_override: true` with the validated decimal-string rate. The backend still resolves catalogue ownership and keeps description, tax category, and tax rate from the authenticated shop's catalogue record for a new selection. The submitted rate is validated by the same decimal serializer as manual invoice rates and all totals are calculated by the existing Python `Decimal` service. Existing saved draft lines retain their copied values; catalogue edits do not update drafts or finalized snapshots.

This flag does not grant access to another shop's catalogue item and does not change invoice lifecycle, tax, payment, or ownership rules. The backend remains authoritative for all totals and payment balance validation.

## Keyboard

- `/` or `F2`: focus product search when focus is outside an input.
- `F4`: scroll to and focus payment amount.
- `Ctrl+Enter`: save and open the normal finalization confirmation; it does not finalize directly.
- `Escape` while product search has focus: leave the search field.

The shortcut list is visible under product search. Shortcuts do not replace the visible controls or the final confirmation.

## Scope

Quick Billing does not implement barcode scanning, inventory/stock, product categories, split payments, payment gateways, refunds, or silent printing. GST behavior is the existing documented subset and is not a claim of universal GST compliance.

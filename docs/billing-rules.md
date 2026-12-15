# Billing rules implemented in Phases 3–5

These rules govern Phase 3 draft/finalized invoice calculation. They are an application subset and do not claim universal GST compliance.

The app's limited invoice/print applicability, source references, and unsupported statutory fields are documented in [GST invoice scope](gst-invoice-scope.md).

## Decimal inputs and rounding

- Financial inputs must be JSON strings and are parsed as Python `Decimal`. JSON numbers, including JavaScript floating-point values, are rejected.
- Quantity accepts at most 3 decimal places (`0.001` minimum) and 9 integer digits (`999999999.999` maximum); unit price accepts at most 4 decimal places and 10 integer digits (`9999999999.9999` maximum). Tax/percentage discount rates accept at most 2 decimal places. Fixed line discounts accept at most 2 decimal places and 20 integer digits. At most 100 lines are accepted.
- Persisted currency columns allow 22 integer digits plus 2 fractional digits, enough for 100 lines at the accepted quantity/unit-price maxima.
- Intermediate multiplication/division uses `Decimal` with a local precision of 40 digits. No binary floating-point arithmetic is used.
- Currency is quantized to INR paise (`0.01`) using `ROUND_HALF_UP`.
- For each line: multiply quantity by unit price; calculate the line discount on that unrounded extension; quantize displayed subtotal and discount to paise; then calculate the taxable value and tax.
- In tax-exclusive mode, the discounted extension is rounded to paise as taxable value. Tax is rounded per line to paise.
- In tax-inclusive mode, the discounted extension is rounded to paise as the line total. Taxable value is the rounded quotient `line_total / (1 + rate / 100)` and embedded tax is the difference between line total and taxable value.
- For intra-state supplies, the rounded line tax is split into CGST and the applicable state/territory tax: CGST is half rounded `ROUND_HALF_UP`, and the other component is the residual so the components always add back to line tax. The implementation stores SGST for states and UTGST for supported Union territories without legislatures. For inter-state supplies, the line tax is IGST.
- Invoice totals are sums of the already rounded line values; `taxable_total` includes only `taxable` category lines, while other categories stay visible in their own breakdown rows. There is no second invoice-level tax or total rounding step. There is no invoice-level discount in this phase; line discounts may be fixed amounts or percentages.
- A zero-value line is allowed; a negative price, non-positive quantity, discount above the extended amount, percentage discount above 100%, or unsupported rate/category combination is rejected.

## Tax treatment and validation

- Tax-exclusive is the API default; tax-inclusive mode is supported. The selected mode is stored and snapshotted at finalization.
- Categories `taxable`, `exempt`, `nil_rated`, `non_gst`, and `zero_rated` remain separate in line data and the aggregated tax breakdown.
- This phase accepts taxable rates greater than 0 and up to 100. Other categories require a zero rate. Taxable and zero-rated lines require a GST-registered shop with a format-valid GSTIN. GSTIN format validation is structural only and does not verify government registration or determine tax liability.
- Place of supply accepts supported active GST state/UT codes `01`–`24`, `26`–`27`, `29`–`38`, and `97` (Other Territory). Legacy codes `25` and `28` are excluded from this v1 validation. Every taxable invoice requires the user to explicitly select the transaction's place-of-supply state, including when the recipient has a GSTIN. A recipient GSTIN identifies its registration state but is not sufficient in every transaction to establish place of supply (for example, goods can be delivered elsewhere and service rules depend on the service). Seller state is the first two digits of the shop's validated GSTIN. For this limited domestic calculation, matching seller state and explicit place of supply yields intra-state tax; differing states yield IGST. For supported Union territories, the second intra-state component is UTGST rather than SGST. This does not model statutory exceptions or determine the legal place of supply for every supply type.
- The browser shows the place-of-supply selector whenever any taxable line exists and sends it to the API. Missing or unsupported values are rejected; no state is silently inferred from recipient GSTIN. For non-taxable invoices with no state input, the legacy `27` placeholder is retained because the database column is non-null; it is not used in tax calculations or printed. New browser invoices use tax-exclusive pricing, existing draft pricing mode is preserved, and tax-inclusive mode is available through the API only.
- Future invoice dates are rejected. Financial year is derived from invoice date using 1 April–31 March.

## Lifecycle and numbering

- Draft lines and totals are recalculated from submitted inputs by the backend. Client totals and other unknown/read-only fields are rejected.
- Finalization is atomic and locks the owning shop and invoice. Per-shop financial-year sequences are updated under transaction and protected by database uniqueness constraints. A cancelled number is never reused.
- `Idempotency-Key` is required for finalization. Successful keys are unique per shop and tied to an invoice ID plus a hash of its canonical draft request. An identical retry returns the stored original response; different data or another invoice with the same key returns HTTP 409. Successful keys are retained with their invoices.
- Finalized invoice rows, line rows, tax breakdowns, and snapshots cannot be edited/deleted through the API. Cancellation requires a reason, optionally links an already finalized replacement in the same shop, and records no payment/refund.
- Finalization stores shop details, invoice/customer data, line values, tax breakdown, pricing mode, totals, date, and number in immutable JSON snapshots.

## Payments, reversals, and reports

- Payment amounts are decimal-string inputs parsed by Python `Decimal`, with INR precision to paise. Amounts must be positive and cannot exceed the invoice's remaining balance.
- Payments can be recorded only against finalized invoices. Methods are `cash`, `upi`, `card`, and `other`; multiple payments are allowed. Payment status is derived as `unpaid` when no unreversed payment exists, `partially_paid` when the active sum is below the invoice total, and `paid` when it reaches the total.
- A payment row records amount, method, reference, timestamp, and actor. It cannot be edited or deleted through the application. A full reversal records a required reason, actor, timestamp, and one-to-one link to the original payment. Partial reversals are unsupported. The original payment row is retained unchanged; reversal does not perform or assert a refund.
- Payment creation and reversal lock the invoice in a database transaction. Payment creation rechecks the outstanding balance under that lock so concurrent requests cannot overpay.
- Cancelling an invoice does not reverse its payments. Reversal entries reduce net collected in the period in which the reversal is recorded; an earlier payment may therefore be reduced in a later reporting interval.
- Dashboard invoice counts and values use the inclusive invoice-date filter. Draft, finalized, and cancelled counts are distinct. Finalized invoice value excludes cancelled invoices; their original value is reported separately. Net amount collected is payment receipt amounts dated in the selected interval less full reversal amounts dated in that interval, across finalized and cancelled invoices.
- CSV export requires an inclusive start/end invoice-date range and is scoped to the current shop. Text fields beginning with formula-significant characters (including after leading whitespace/control characters) are prefixed with an apostrophe to reduce spreadsheet formula injection risk.

## Printing

- Draft invoices cannot be printed. Finalized and cancelled invoices print from the stored final snapshot and saved totals; current shop settings are not used to reconstruct historical details.
- The browser print document shows the assigned invoice serial number (not the internal UUID), invoice date, snapshotted supplier/customer details, line descriptions, quantities, unit rates, GST rates on taxable lines, saved tax amounts and totals. Place of supply is shown as a state/territory name plus code for an inter-state taxable supply, based only on the seller GSTIN state and the saved explicit place-of-supply code. No current setting is used to reconstruct a finalized invoice. A4, 80 mm, and 58 mm controls share this same print document.
- These print layouts are not represented as universally compliant GST tax invoices or bills of supply. Current records do not capture HSN/SAC, quantity unit/UQC, reverse-charge applicability, a distinct delivery address, separate B2C recipient state, invoice signature, or export/SEZ endorsement and destination data. Applicable details vary by transaction. In particular, unregistered-recipient taxable supplies of ₹50,000 or more require recipient name/address, delivery address, and state name/code; the current one-address model cannot establish all these details where recipient and delivery locations differ. Exempt/nil-rated/non-GST, composition-scheme, mixed-supply, and zero-rated/export document classification also needs transaction-specific validation. Obtain GST professional review before relying on these printouts for statutory use.
- Current payment status and balance appear alongside the immutable financial snapshot. Reprinting is supported through the browser print dialog; silent printing is not implemented.

## Shop item catalogue

- Catalogue records are reusable defaults owned by one shop. Names are required, item codes are optional and may repeat within a shop, and default prices use the existing 4-decimal unit-price input precision. Catalogue tax categories/rates use the existing five categories and category/rate rules; unregistered shops cannot save `taxable` or `zero_rated` items. The server does not assign `non_gst` automatically; the owner chooses a category explicitly.
- Search is case-insensitive across name and item code, scoped to the authenticated shop, defaults to active items, and returns at most 50 per page. The invoice editor requests active items only. Inactive items remain visible in catalogue management and can be reactivated. There is no delete endpoint.
- The invoice editor shows a bounded, paginated list of active catalogue items with plus/minus quantity controls. Selected products remain represented in Available products and do not appear again as full rows in the manual line editor. Their invoice-specific discount controls remain available beside the selected product. Quantity and discount are included in the normal invoice input; the backend also includes the catalogue line in preview totals, saved drafts, finalization, history, and printing. Catalogue selection replaces the untouched blank starter line. Manual lines remain first-class, require no catalogue ID, and are never auto-saved to the catalogue.
- A catalogue line submits its public `catalogue_item_id`; the server resolves that UUID against the authenticated shop and uses current server-owned name, price, tax category, and rate when the line is first added. Foreign and inactive new selections are rejected. `InvoiceLine.catalogue_item` stores provenance for draft reopen but is not a live pricing reference. On later draft saves, a line retaining the same catalogue source preserves its copied values, even if the catalogue defaults changed or the item was deactivated. New selections use current defaults. Manual lines omit the source field. Both line types pass through the same serializer and Python `Decimal` calculation service; client totals are never trusted. Finalized history and printing use saved snapshot values.
- GST behavior remains the documented application subset, not universal compliance. The catalogue does not determine the legally applicable category or rate. Unregistered shops are restricted by server validation and the form exposes only non-charging categories; professional tax classification remains the shop owner's responsibility.

## Quick billing / POS

Quick Billing submits catalogue and one-off manual lines through the same existing preview, draft, and finalization APIs. Catalogue defaults are server-resolved. An explicit catalogue sale-rate override is accepted only as the normal validated decimal line price; the server continues to apply the shop catalogue's item identity and tax category/rate for a new catalogue line. This is an invoice-specific price, not a catalogue edit. All discounts, GST calculations, rounding, snapshots, numbering, and payment balance checks remain governed by the existing rules above. The browser shows only backend preview/saved totals as authoritative. See [quick-billing.md](quick-billing.md) for checkout sequencing and retry behavior.

## Deferred functionality

Actual refunds, payment gateways, chargebacks, settlement reconciliation, GST returns, e-invoicing, e-way bills, inventory, full accounting, and silent printing are not implemented.

## Customer profiles and invoice snapshots

Customer profiles are reusable defaults, not a live source for invoice history. On selection, the browser copies the profile's contact fields into the invoice form and submits its public ID. The backend validates that the selected profile belongs to the authenticated shop and is active (an already-linked inactive customer may remain on an editable draft). Invoice-specific customer details can then be edited without writing back to the profile. Manual customer entry leaves the profile link empty and is not auto-saved. Finalization snapshots name, phone, email, address, city, state, PIN code, and GSTIN from invoice fields; editing or deactivating a profile cannot change draft copies, finalized values, or print output. Customer GSTIN remains optional and never supplies or infers place of supply.

# Current database design

Phase 2 introduced the custom user and one-to-one shop settings profile. Phases 3 and 5 added invoice lifecycle, payment, reversal, reporting, and export tables. The item catalogue adds reusable billing defaults only; inventory and full-accounting tables are not present.

Phase 3 models:

- `Invoice`: shop-owned draft/finalized/cancelled document, validated invoice date/place of supply/pricing mode, customer details, allocated number and financial year, authoritative decimal totals, status timestamps, cancellation reason/replacement link, and final shop/invoice snapshots.
- `InvoiceLine`: ordered description, quantity, unit price, optional fixed/percentage line discount, distinct GST category/rate, and server-calculated money fields. Its nullable, protected `catalogue_item` foreign key records whether a line came from the shop catalogue; manual lines leave it empty.
- `TaxBreakdown`: per-invoice aggregate rows keyed by category and rate with taxable value and CGST/SGST/UTGST/IGST values.
- `NumberingConfig` and `InvoiceSequence`: per-shop prefix/width settings and per-financial-year last sequence.
- `FinalizationIdempotency`: one successful key per shop and finalized invoice, request fingerprint, and stored original response. Foreign keys protect records from deletion while referenced.
- `InvoiceAuditEvent`: finalized/cancelled event details and actor.

The catalogue migration adds:

- `CatalogueItem`: one shop-owned item name, optional SKU/item code, default selling price at the invoice unit-price precision, one existing tax category/rate, active flag, and timestamps. A foreign key guarantees one owning shop. Check constraints prevent negative prices and inconsistent category/rate combinations; a shop/active/name index supports the scoped list and ordering. Item codes are intentionally not unique within a shop, and item names are not unique.

Migration `0009_invoiceline_catalogue_source` adds the nullable `InvoiceLine.catalogue_item` foreign key with `PROTECT`; it is source metadata, not a live pricing reference. The copied description, unit price, tax category/rate, quantity, and discount remain on the invoice line. Updating or deactivating a catalogue item cannot rewrite drafts or finalized snapshots. The foreign key keeps the source association stable across draft reopen and prevents hard-deleting a referenced catalogue record. Manual lines leave this field null. Finalized snapshots store the catalogue item's public ID as provenance while retaining all copied financial values.

Phase 5 adds:

- `InvoicePayment`: immutable amount, method, optional reference, receipt timestamp, actor, and invoice link. Payment entries are separate from invoice snapshots and invoice financial totals.
- `PaymentReversal`: one-to-one link to an original payment, mandatory reason, reversal timestamp, and actor. This records a full bookkeeping reversal only; it does not represent a cash refund.

PostgreSQL uniqueness constraints cover invoice number per shop, invoice sequence per shop/year, numbering sequence per shop/year, idempotency key per shop, line position per invoice, and tax breakdown category/rate per invoice. Finalization locks the shop row before its invoice and sequence rows. That shop lock serializes first-row creation for each annual sequence.

Cancellation changes lifecycle status and audit details but keeps invoice number, line values, final snapshots, idempotency record, and historical tax breakdown. It does not create a payment or refund record.

Payments are accepted only for finalized invoices. A transaction locks the invoice before comparing its saved grand total with unreversed payments; concurrent payment attempts therefore cannot exceed the remaining balance on PostgreSQL. Payment status is derived from active payment rows after full reversals and is not stored in or written back to the finalized invoice snapshot. Reversal rows preserve the original payment unchanged. Invoice deletion is not available for finalized/cancelled invoices and payment foreign keys protect historical records.

Dashboard and CSV output are query-time read models over the invoice, payment, and reversal records; they do not mutate invoice snapshots. Printing reads the finalized snapshot and saved amounts, then adds current payment status for display.

The custom user model remains configured as `accounts.User`; Phase 3 migration `apps.billing.0001_initial` depends on the existing account/shop model and does not alter it. Changing `AUTH_USER_MODEL` after the Phase 2 migration is a complex data migration and should be avoided.

## Customer records and invoice copies

Migration `billing.0010` creates `Customer` with a shop foreign key, unique public UUID, required name, optional phone/email/address/city/state/PIN/GSTIN, active state, timestamps, and an `(shop, is_active, name)` index. Phone numbers and names are not unique. It adds nullable `Invoice.customer_record` with `PROTECT` plus copied email, city, state, and PIN fields. Existing invoices keep a null record link and blank new optional fields. Profile edits do not update invoice columns or finalized JSON snapshots. Manual invoice customers keep a null customer FK. There is no customer hard-delete API; deactivation preserves references.


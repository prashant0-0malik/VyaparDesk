# Phase 1 requirements baseline

VyaparDesk is a billing-only browser application for Indian retail shops. This file records the approved scope and implementation boundaries; see the phase-specific documentation for implemented behavior.

## Included in the eventual product

- Secure account access and one shop profile per account for the initial release.
- Manually entered invoice lines and a shop-owned reusable item catalogue, configurable tax treatment, discounts, payments, invoice preview, browser printing (58mm, 80mm, A4), billing history, dashboard summaries, and safe CSV export.
- Paid, partially paid, and unpaid states. Multiple payments may not exceed the remaining payable balance.
- Finalized invoices are immutable. Cancellation requires a reason and linked replacement; cancellation does not itself record a refund.
- Immutable original payment records; audited full reversal and corrected re-entry, without actual refunds or payment gateways.

## Explicit exclusions

No inventory quantities, stock deduction, suppliers, purchases, payroll, full accounting, GST return filing, GST e-invoice, e-way bill, offline billing/sync, or silent/direct printing. The item catalogue stores reusable invoice defaults only; it is not inventory management.

In the invoice editor, catalogue-selected products stay in the Available products controls and are not repeated as editable rows in the manual line editor. Their quantities and discounts remain editable, and they remain ordinary invoice lines for backend calculation, draft persistence, finalization, history, and printing. Manual one-off lines remain separately editable and can coexist with catalogue selections.

## Approved financial and lifecycle decisions

- Tax-exclusive pricing is the default; tax-inclusive mode is supported and the selected mode is recorded in the finalized invoice.
- Financial calculations use Python `Decimal`; exact quantization, rounding points, and precision boundaries must be documented and tested before billing implementation.
- Keep taxable, exempt, nil-rated, non-GST, and zero-rated categories distinct where applicable. Tax handling must not claim universal GST compliance.
- Require explicit transaction place of supply for taxable invoice calculation; print the state/territory name and code when required for inter-state taxable supplies. Keep GST print scope limited and document missing statutory fields and exclusions.
- Review [GST invoice scope](gst-invoice-scope.md) before statutory use; current print layouts are not a universal statutory GST invoice or bill of supply.
- Invoice numbers use a configurable prefix and financial-year sequence, with India’s 1 April–31 March year determined from the invoice date. The backend allocates numbers and PostgreSQL enforces uniqueness.
- Finalization requires an idempotency key. Same key and same request resolve to the original result; same key and different request are rejected. Retain successful keys with their invoice/audit records.
- Finalization and number allocation use database transactions and suitable row locking.
- Snapshot shop and invoice details at finalization for historical reprinting.
- Validate invoice dates and enforce shop ownership and authorization on protected invoice, payment, reversal, and export operations.

## Phase boundaries

Phase 1 established project structure, configuration, PostgreSQL connection settings, liveness health check, development tooling, and documentation. Phase 2 added database initialization/migrations, session authentication, and shop settings. Phase 3 added backend draft/finalized invoice lifecycle, Decimal billing calculations, GST category breakdowns, numbering/idempotency, cancellation, and snapshots. Phase 4 added the browser billing workflow and history. Phase 5 adds snapshot-based browser printing, immutable payment/reversal records, dashboard summaries, date-filtered CSV export, and Playwright end-to-end coverage. The shop item catalogue is a bounded, owner-scoped set of reusable defaults copied to invoice lines; manual invoice lines remain first-class. Inventory quantities, purchasing, suppliers, payroll, full accounting, GST returns, e-invoicing, e-way bills, refunds, gateways, chargebacks, settlement reconciliation, and silent printing remain excluded.

## Customer management

Shop owners can save, search, edit, deactivate, and reactivate shop-scoped customer profiles. Name is required; phone, email, billing address, city, state, PIN code, and GSTIN are optional. Saved customer details are copied into each invoice and remain editable there. Manual customer entry is supported and never creates a profile automatically. GSTIN does not determine place of supply. Finalized snapshots preserve the invoice's copied details after profile changes.

## Quick billing / POS

The `/quick-billing` workspace is an alternate front end over the existing invoice, preview, finalization, payment, and print APIs. It supports bounded active catalogue search, a selected-product cart, editable quantity/rate/discount, manual one-off lines, saved or manually entered customer details, server totals, optional full/partial payment, and a confirmation before finalization. Catalogue and manual lines can coexist; manual lines are not saved automatically. See [quick-billing.md](quick-billing.md) for the flow and safeguards.

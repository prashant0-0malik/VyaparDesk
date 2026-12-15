# Current architecture

## Components

- `frontend/`: browser client using React, TypeScript, Vite, and React Router dependency. API calls are proxied to Django during local development.
- `backend/`: Django REST Framework service. Browser authentication uses Django sessions and CSRF protection. The billing app owns the shop item catalogue, draft calculation, invoice lifecycle, finalization, numbering, snapshots, payment/reversal records, dashboard summaries, and CSV export.
- PostgreSQL: configured through `DATABASE_URL`; Django migrations manage accounts, shop settings, and billing tables. PostgreSQL row locks and uniqueness constraints serialize and protect finalization/number allocation.

The frontend is a client, not a source of financial truth. Billing and payment APIs accept decimal strings; the backend validates inputs and performs authoritative financial calculations using Python `Decimal`. Payment status is derived from immutable payment/reversal rows. Print views render the finalized snapshot and saved totals.

## Identity and tenancy direction

The custom `apps.accounts.User` model remains configured through `AUTH_USER_MODEL`. Each account owns at most one `Shop` profile. Billing and catalogue querysets are scoped to that authenticated user's shop; owner/shop IDs are never accepted from clients. Catalogue values are copied into the invoice line as editable defaults; there is no live catalogue reference used to recalculate or render an invoice. Finalized invoice snapshots preserve the relevant shop and invoice data.

## Configuration and security

Local settings load the root `.env`; `.env.example` contains placeholders only. Production must provide a strong secret key, `DEBUG=false`, a restrictive host list, and a PostgreSQL URL through the environment. Session cookies are HttpOnly, SameSite=Lax, and Secure when `DEBUG=false`. The CSRF cookie is readable by the browser client and follows the same SameSite/Secure policy. Production HTTPS and trusted origins must be configured before deployment.

## Health endpoint

`GET /health/` reports process liveness with a small JSON response. It does not yet check PostgreSQL readiness.

## Test databases

The regular development application uses PostgreSQL. The backend pytest suite uses an isolated in-memory SQLite database. PostgreSQL row-lock tests use a uniquely named disposable schema, migrate it independently, and remove it after each test; the database role needs schema creation permission but not `CREATEDB`. Playwright E2E tests start local Django/Vite servers with a separate temporary SQLite file and test-only accounts, then remove that file. They do not use or modify the configured PostgreSQL data.

## Shop item catalogue

`CatalogueItem` stores an item name, optional non-unique item code, default selling price, supported tax category/rate, active state, and timestamps under one shop foreign key. It stores no inventory or stock fields. The owner-scoped API bounds pages to 50 rows and search input to 100 characters. New invoice lines resolve catalogue IDs on the server; nullable protected `InvoiceLine.catalogue_item` records source provenance while copied price/tax/description values remain independent. The billing workspace keeps selected catalogue products in the available-products controls (including quantity and discount) and reserves the manual line editor for one-off items. Both kinds of line use the same backend calculation and lifecycle. Catalogue edits affect only new selections; existing draft lines and finalized snapshots retain copied values. Deactivation hides an item from new search without deleting it or changing invoice history.

## Customer management

`Customer` is a shop-owned contact profile with optional billing/tax details. Customer APIs derive shop ownership from the authenticated session, bound search and pagination, and expose deactivate/reactivate rather than delete. Invoices have a nullable protected provenance FK and separate copied name/contact fields. The invoice copy is used by calculations, snapshots, history, and printing; the profile is never queried to reconstruct an existing invoice. Manual invoice customer data has no profile FK and is not saved automatically.

## Quick billing / POS

Quick Billing is a React presentation mode over the existing `InvoiceWriteSerializer`, preview, draft, finalization, and payment APIs. It uses owner-scoped bounded catalogue search and keeps a client cart until the normal draft/preview request. It does not add a second calculation path or database model. Catalogue lines keep source provenance but store copied invoice values; an explicit validated sale-rate override may change only the line rate while the server continues resolving the catalogue description and tax defaults. Manual lines remain independent. See [quick-billing.md](quick-billing.md).

## Phase 5 behavior and exclusions

Browser printing supports A4, 80 mm, and 58 mm layouts. Payment creation/reversal, dashboard summaries, and date-filtered CSV export are application features. Actual refunds, gateways, chargebacks, settlement reconciliation, inventory quantities, suppliers, purchases, payroll, full accounting, GST returns, e-invoicing, e-way bills, and silent printing remain excluded.


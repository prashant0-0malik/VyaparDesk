# API design status

Phase 2 authentication/shop APIs, Phase 3 invoice APIs, and Phase 5 payment/reporting APIs are listed below. Phase 4/5 React screens consume these contracts.

## Authentication and shop settings (Phase 2)

All routes are under `/api/` and return JSON.

| Method and path | Access | Behavior |
| --- | --- | --- |
| `GET /auth/csrf/` | Public | Sets the readable `csrftoken` cookie used by browser requests. |
| `POST /auth/login/` | Public, CSRF required | Accepts JSON `username` and `password`; returns `{ "user": ... }` on success. Invalid credentials return a generic 401 response. |
| `POST /auth/logout/` | Session, CSRF required | Ends the current session and returns 204. |
| `GET /auth/me/` | Authenticated session | Returns the current user's id, username, email, first name, and last name. |
| `GET /shop/settings/` | Authenticated session | Returns `{ "configured": boolean, "shop": object or null }` for the signed-in owner. |
| `PUT /shop/settings/` | Authenticated session, CSRF required | Creates or replaces the current user's shop profile. The owner cannot be supplied by the client. |

The browser uses Django session authentication, includes credentials, and sends the CSRF cookie in `X-CSRFToken` for unsafe methods. Session cookies are HttpOnly and SameSite=Lax. Cookies are Secure when `DEBUG=false`; local HTTP development uses `DEBUG=true`. GSTIN validation checks format and consistency with the shop's registration flag only; it does not verify government registration or calculate invoice tax.

Shop settings accept `shop_name` (required), `address`, `phone`, `email`, `is_gst_registered`, and `gstin`. Server validation trims text, checks email and phone shape, requires a 15-character format-valid GSTIN when registered, and requires GSTIN to be empty when unregistered. Unknown and owner fields are rejected. Each user can access only their own profile.

`GET /health/` remains a liveness endpoint; it does not check database readiness.

## Shop item catalogue

All catalogue routes use the authenticated session and CSRF on unsafe methods. The server derives the shop from the signed-in user; the client cannot submit an owner or shop ID. Foreign item UUIDs return 404.

| Method and path | Behavior |
| --- | --- |
| `GET /items/?search=&active=true&limit=50&offset=0` | Lists only the current shop's active items by default. `search` matches name or item code case-insensitively and is limited to 100 characters. `active` accepts `true`, `false`, or `all`; `limit` is 1–50 and `offset` is bounded. Response is `{count, next_offset, results}`. |
| `POST /items/` | Creates an item for the current shop. Accepts `name`, optional `sku`, decimal-string `unit_price`, `tax_category`, decimal-string `tax_rate`, and optional `is_active`. |
| `GET /items/{uuid}/` | Returns one item belonging to the current shop, including inactive items for management. |
| `PATCH /items/{uuid}/` | Updates only the current shop's item. Use `is_active` to deactivate/reactivate; there is no hard-delete operation. |

Prices and rates are validated as decimal strings with the same precision/ranges used by invoice lines. Tax categories are the existing `taxable`, `exempt`, `nil_rated`, `non_gst`, and `zero_rated`; taxable rates must be positive and at most 100, all other rates zero. Unregistered shops cannot save taxable or zero-rated items. Names are not unique; item codes are optional and not unique. A line may include `catalogue_item_id` (the public UUID, never a shop ID). The server resolves it within the authenticated shop, requires it to be active for a new selection, and fills the initial description, price, category, and rate from that catalogue record. Foreign, missing, or inactive new selections are rejected. Existing draft lines with the same stored source keep their copied values when the catalogue changes or is deactivated. The source UUID is returned on invoice lines so the editor can keep those selections in Available products when a draft is reopened. Manual lines omit the field and remain first-class. Catalogue-selected lines and manual lines are both submitted to the same Decimal calculation and are both present in the saved invoice and finalized snapshot.

## Invoice API (Phase 3)

Every endpoint is session-authenticated, uses CSRF for unsafe methods, and scopes all invoice/line operations to the current user's one shop. Invoices are addressed by UUID `public_id`; an invoice owned by another user returns 404.

| Method and path | Behavior |
| --- | --- |
| `GET /invoices/` | Lists this shop's invoices. Optional `?status=draft|finalized|cancelled`. |
| `POST /invoices/preview/` | Validates and calculates submitted invoice data without saving it. |
| `POST /invoices/` | Creates a calculated draft; returns 201. |
| `GET /invoices/{uuid}/` | Returns draft data or finalized/cancellation details and snapshots. |
| `PUT /invoices/{uuid}/` | Replaces all editable draft fields/lines and recalculates totals. Finalized/cancelled invoices return 409. |
| `DELETE /invoices/{uuid}/` | Deletes a draft only. Finalized/cancelled invoices return 409. |
| `POST /invoices/{uuid}/finalize/` | Requires `Idempotency-Key` header (8–128 non-space ASCII characters); no request body. Returns the original finalization result. |
| `POST /invoices/{uuid}/cancel/` | Requires `reason`; optional `replacement_invoice` UUID must identify another finalized invoice in the same shop. Cancellation does not create a payment/refund. |
| `GET /invoice-settings/numbering/` | Returns the shop prefix and sequence width; defaults are `VD` and 6 digits. |
| `PUT /invoice-settings/numbering/` | Sets `prefix` (uppercase letters, digits, slash/hyphen) and `sequence_width` (4–10). |
| `GET /invoices/{uuid}/payments/` | Returns recorded payments, full reversals, paid total, outstanding balance, and derived payment status. |
| `POST /invoices/{uuid}/payments/` | Records a payment for a finalized invoice. Accepts decimal-string `amount`, `method` (`cash`, `upi`, `card`, `other`), and optional `reference`. Rejects amounts above the locked outstanding balance. |
| `POST /payments/{uuid}/reverse/` | Fully reverses one payment with required `reason`; creates an actor/timestamp record linked one-to-one to the immutable original payment. No refund is performed. |
| `GET /dashboard/summary/?start_date=YYYY-MM-DD&end_date=YYYY-MM-DD` | Returns invoice counts and value by invoice date separately from net collected by payment/reversal date. Date filters are optional but must be supplied together for a bounded interval. |
| `GET /invoices/export.csv?start_date=YYYY-MM-DD&end_date=YYYY-MM-DD` | Downloads owner-scoped invoice rows for the required inclusive date range. Text values with spreadsheet formula prefixes are apostrophe-prefixed. |

Invoice write fields are `invoice_date`, optional `place_of_supply`, optional `pricing_mode` (defaults to `tax_exclusive`), `customer_name`, optional customer address/phone/GSTIN, and up to 100 `lines`. Each line has the existing manual-entry fields and may additionally carry `catalogue_item_id`; omitting it creates a manual line. A taxable invoice must supply a supported `place_of_supply` code even when the customer has a GSTIN; the backend rejects missing, unsupported, and legacy codes. The recipient GSTIN is not treated as the transaction place of supply because it may not identify where goods are delivered and service place-of-supply rules vary. The browser displays the selector whenever any taxable line exists and submits the explicit code. For non-taxable invoices only, the legacy stored fallback is not used in tax calculation. New browser invoices use tax-exclusive pricing; existing draft mode is preserved, and tax-inclusive mode remains API-only. Decimal inputs must be JSON strings. Unknown/client-total fields are rejected. Validations and rounding are specified in `billing-rules.md`.

Successful finalization is atomic. The invoice number format is `{prefix}/{financial-year}/{zero-padded-sequence}`. Financial year uses the invoice date and April–March boundary. A successful idempotency replay returns the saved original response and sets `Idempotency-Replayed: true`; first success sets it to `false`. Key reuse with different invoice/request data returns 409.

The Phase 4 browser workflow uses the same API: previews are fetched from `/invoices/preview/`, draft data is sent to POST/PUT, and totals shown in history/detail come from saved API responses or the finalization snapshot. The browser does not calculate authoritative amounts. Writes send the session CSRF token. Finalization follows a confirmation step and a per-invoice idempotency key retained in the current browser session to retry safely after an uncertain network result. Draft edit links are shown only for drafts; finalized and cancelled details are read-only. Cancellation can be initiated for a finalized invoice with a required reason and optional finalized replacement; it does not initiate or imply a refund.

The Phase 5 UI records partial or full payments, displays derived `unpaid`, `partially_paid`, or `paid` state, and allows an audited full reversal. Payment methods are cash, UPI, card, and other. Original payment rows and reversal rows are not editable or deletable through the API. Payment POSTs lock the invoice while checking the remaining balance; an overpayment returns 400 and persists no payment.

The dashboard counts invoices by invoice date. Finalized invoice value includes only finalized invoices; cancelled invoice value is displayed separately and excluded from finalized value. Net collected uses payment received timestamps in the requested date interval minus reversal timestamps in that interval. A cancellation does not reverse a payment. CSV export requires both dates, includes the invoice's saved value and current payment status, and is scoped to the signed-in shop.

The browser print action uses the finalized invoice snapshot and saved totals, plus the current payment status; it offers A4, 80 mm, and 58 mm CSS layouts and opens the browser's print dialog. It shows the assigned invoice serial number, the saved invoice date, GST rate on taxable lines, and place-of-supply name/code for inter-state taxable supplies, calculated from snapshot values only. Cancelled invoice prints retain original snapshot values and show the cancellation reason and replacement invoice reference where present. Draft printing is unavailable. This is not a complete statutory GST-document implementation; see `billing-rules.md` for fields and transaction cases not represented by the present data model.

## Customer API

All customer endpoints use session authentication and CSRF on unsafe requests. The server derives the shop from the authenticated user; shop/owner fields are rejected and a foreign customer UUID returns 404.

| Method and path | Behavior |
| --- | --- |
| `GET /customers/?search=&active=true&limit=50&offset=0` | Owner-scoped list; search matches name, phone, email, or GSTIN case-insensitively. `active` accepts `true`, `false`, or `all`; page size is 1–50 and search is limited to 100 characters. |
| `POST /customers/` | Creates a profile with required `name` and optional `phone`, `email`, `address`, `city`, `state`, `pin_code`, and `gstin`; status and ownership are server-controlled. |
| `GET /customers/{uuid}/` | Retrieves one profile belonging to this shop. |
| `PATCH /customers/{uuid}/` | Updates editable profile fields; status, owner, and timestamps are read-only. |
| `POST /customers/{uuid}/deactivate/` / `POST /customers/{uuid}/activate/` | Deactivates or reactivates the profile. No hard-delete route exists. |

Invoice preview/create/update accept optional nullable `customer_id` (the public customer UUID) and invoice-copy fields `customer_name`, `customer_address`, `customer_phone`, `customer_email`, `customer_city`, `customer_state`, `customer_pin_code`, and `customer_gstin`. A selected customer must belong to the current shop and be active for a new selection. The browser fills invoice fields from the profile; they remain editable and are saved on the invoice independently. Manual entry sends `customer_id: null` and does not create a profile. The invoice response and finalized snapshot return customer `id` (nullable) plus copied customer fields. Customer GSTIN is not used to derive place of supply.

Quick Billing uses those same endpoints. A line may include `catalogue_item_id`; for new catalogue selections the backend resolves item ownership and active status from the authenticated shop. By default it supplies current item description, price, category, and rate. `catalogue_price_override: true` allows the owner to supply an invoice-specific unit price through the existing decimal string field; the backend still supplies catalogue description and tax category/rate and validates/calculates all amounts on the server. Draft lines linked to the same catalogue source retain their copied values when saved again. Manual lines omit both catalogue fields. No new billing endpoint or migration is required for POS.

Phase 5 still does not provide actual refunds, payment gateways, chargebacks, settlement reconciliation, GST returns, e-invoice, or e-way bill integrations.

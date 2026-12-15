# GST invoice and place-of-supply scope

This document describes what the current billing app collects and prints. It is an engineering scope statement, not legal or tax advice. The app is not universally GST-compliant and does not replace transaction-specific advice from a qualified GST professional.

## Supported limited domestic calculation

- A registered shop's GSTIN is format-checked and snapshotted; the app does not verify the registration against a government service or capture composition-scheme status.
- A taxable invoice requires an explicit place-of-supply state/territory selection even when the recipient provides a GSTIN. The state code is validated against the application's supported code list, stored on the invoice, returned in API data, and preserved in the immutable finalization snapshot. This avoids treating the GSTIN's registration state as the transaction's place of supply by default.
- For the app's limited domestic calculation, seller state comes from the first two digits of the snapshotted seller GSTIN. The saved place-of-supply code is compared with that state: same state/UT uses CGST plus SGST or supported UTGST; different state/UT uses IGST. This comparison is not a legal POS determination engine and does not model exceptions (including SEZ, imports/exports, third-party delivery, distinct establishments, or special supply rules).
- Existing state names come from the app's static GST state/territory map. Print displays place-of-supply name and code for inter-state taxable supplies, plus the saved invoice serial number/date and saved GST rate on taxable lines. All three print sizes use the same snapshot-backed document. No POS is reconstructed from current settings.
- Taxable, exempt, nil-rated, non-GST, and zero-rated calculation categories remain distinct in backend records and API breakdowns. The printout intentionally does not show a tax-category column, in keeping with the existing product requirement.

## Applicability and important exclusions

CBIC's current [CGST invoice rules](https://cbic-gst.gov.in/gst-invoice-rules.html) describe Rule 46 particulars for tax invoices. They include supplier name/address/GSTIN, financial-year-unique serial number and issue date, recipient GSTIN/address when registered, recipient and delivery details in specified unregistered-recipient cases, HSN/Accounting Code, description, quantity and unit/UQC for goods, value and taxable value, tax rate and amounts, inter-state place of supply with state name/code, distinct delivery address where applicable, reverse-charge indication, and supplier signature/digital signature (subject to exceptions and notifications). The rule also has recipient-detail exceptions for certain unregistered supplies below ₹50,000 unless details are requested; specified electronic service supplies have different requirements. Rule 49 provides particulars for bills of supply; Section 31 distinguishes taxable-supply invoices from exempt/composition-scheme bills of supply. Applicable notifications and exceptions matter.

Current app data/output is incomplete for statutory documents:

- It has one optional customer address and no separate delivery address, recipient-state field, or delivery destination. Rule 46 requires unregistered-recipient name/address, delivery address and state name/code when taxable supply value is ₹50,000 or more; the saved POS is not assumed to prove the recipient's state or a distinct delivery address. Do not rely on current output for this case unless the details are actually captured and verified.
- It does not capture HSN/SAC (Accounting Code), units/UQC, reverse-charge applicability, a signature, or export destination/endorsement data. It does not determine when a tax invoice can be omitted for qualifying small supplies.
- It does not classify statutory document type for exempt-only/non-GST supplies, composition taxpayers, mixed taxable/exempt supplies, or bill-of-supply requirements. The heading is kept neutral as “Invoice”; that does not make it a compliant bill of supply.
- Zero-rated category support is a calculation category only. Exports/SEZ supplies have special POS, endorsement, recipient/delivery/country, and supporting-document rules that are not modeled. No export invoice should be treated as compliant.
- B2B vs B2C collection is limited to customer GSTIN presence. GSTIN format validation is structural and not proof of registration. State selection and rate/category correctness remain the user's responsibility; GST rates and legal treatment can be product- and date-specific.
- Goods POS depends on the legally relevant delivery/movement facts, while services have multiple place-of-supply rules under the IGST Act. The app does not record supply nature, movement, third-party direction, or service-specific facts. The user must explicitly choose POS, but the app cannot establish that the selected value is legally correct.

The [IGST Act](https://cbic-gst.gov.in/hindi/IGST-bill-e.html) provides different place-of-supply rules for goods and services and distinguishes intra-state from inter-state supplies subject to exceptions. The app implements only the simple same-state/different-state calculation described above. It does not file GST returns, create e-invoices/IRNs, or generate e-way bills.

## Snapshot and migration behavior

No schema migration is needed for this print fix. `Invoice.place_of_supply` already stores the validated two-character code, and finalization already copies it, invoice number/date, shop and customer details, line data, and saved totals into `finalized_snapshot`. Print reads those snapshot values. Shop-setting changes therefore do not rewrite historical invoice details or tax values. New taxable drafts now require explicit POS, including when a customer GSTIN is present. Existing finalized snapshots are not rewritten. The pre-existing non-taxable placeholder remains calculation-irrelevant and is not printed.

## Sources consulted (accessed 26 October 2026)

- [CBIC, CGST Invoice Rules](https://cbic-gst.gov.in/gst-invoice-rules.html), especially Rule 46 (tax invoice) and Rule 49 (bill of supply).
- [CBIC, Central Goods and Services Tax Act](https://cbic-gst.gov.in/hindi/CGST-bill-e.html), Section 31 (tax invoice/bill of supply) and Sections 32–33 (tax collection/indication).
- [CBIC, Integrated Goods and Services Tax Act](https://cbic-gst.gov.in/hindi/IGST-bill-e.html), Sections 7–8 (inter-state/intra-state) and Sections 10–13 (place of supply for goods/services).

Have a GST practitioner review seller registration type, product/service categories, tax rates, B2C details, place-of-supply facts, document type, invoice format, applicable notifications, and recordkeeping before statutory use.

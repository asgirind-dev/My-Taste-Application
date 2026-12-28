# M01 stock movement history

These bearer-authenticated GET routes extend [Central Inventory](m01-central-inventory.md) under `/api/v1/procurement-inventory/inventory`. Responses use `{ success: true, data }`. Each data object includes warehouse (location_id, location_code, location_name) and its own retrieved_at timestamp. Clients should show the separate retrieval times when presenting independent results.

| Route | Additional fields |
| --- | --- |
| /movements/summary | summary with total, incoming, outgoing and invalid_count, plus distinct movement_types and reference_types arrays. A null entry indicates missing reference types. |
| /movements | movements array, applied_filters and pagination with page, limit, total, total_pages, has_previous and has_next |
| /movements/:id | movement object. Use a canonical positive decimal string from 1 through 9223372036854775807. |

The summary and choices share a single warehouse-wide request at mount and refresh. Changing filters only reloads the list. Item history uses the same list with item_id and independent pagination.

## List parameters

| Key | Behaviour |
| --- | --- |
| search | Trimmed, case-insensitive literal substring of name or code, up to 255 characters. Percent, underscore and backslash have no wildcard role. |
| item_id | Positive int32. Inactive items and items without a current balance are included. |
| direction | ALL (default), INCOMING or OUTGOING |
| movement_type | Exact recorded identifier, including unfamiliar values, up to 255 characters |
| reference_type | Exact non-null recorded identifier, up to 255 characters |
| missing_reference_type | Set to true to match SQL NULL only. Mutually exclusive with reference_type. A null reference_id alone does not match. |
| from_date, to_date | Optional YYYY-MM-DD calendar dates. From local midnight inclusive through midnight following the final day exclusive in Asia/Colombo. No default date cutoff. |
| sort | newest (default) or oldest, ordering by created_at and numeric movement_id in the same direction |
| page, limit | Positive int32 page starting at 1. Limit 10 (default), 25 or 50. |

Example request

```http
GET /api/v1/procurement-inventory/inventory/movements?direction=INCOMING&movement_type=PURCHASE_RECEIPT&from_date=2026-12-01&to_date=2026-12-31&limit=25
```

List filters intersect. Unknown or repeated list keys, invalid dates, reversed ranges, invalid IDs and unsupported sort or pagination values return 400. No matches or a page beyond the end returns 200 with an empty array and the actual count. The UI returns to the last available page when necessary. Counts and rows share one PostgreSQL statement. Only the selected page is enriched with receipt and actor information.

## Movement fields

- **Identity and time** — movement_id is always a string. Keep it as text even for small values. created_at includes a UTC offset and means movement recording time. The separate GRN view shows physical receipt and confirmation times.
- **Current catalog metadata** — item_id, item_code, item_name, item_type, item_is_active, category_name, unit_name and unit_abbreviation.
- **Change** — movement_type is the recorded identifier. quantity_change is PostgreSQL numeric text. Positive means INCOMING, negative means OUTGOING. Zero, NaN or non-finite quantities are INVALID. Invalid rows remain visible in unfiltered history and count only toward total and invalid_count. No mixed-unit sums are calculated.
- **Actor** — performed_by and performed_by_name are the user ID and current full name, including for inactive historical actors. Names are not historical snapshots.
- **Reference** — reference_type, reference_id, reference_state, receipt_reference and can_view_receipt. Labels for unknown identifiers are presentation only.

## Authorization and traceability

JWT verification and the existing inventory middleware resolve the active WH-01 warehouse server-side. Each data statement checks the active account and assignments in its own snapshot. SYSTEM_ADMIN retains the existing administrator bypass. At WH-01, PROCUREMENT_OFFICER requires PROCUREMENT_GRN and INVENTORY_CONTROLLER requires STOCK_TRANSFERS or STOCK_ADJUSTMENTS. Other roles are denied. See [M04 middleware](../../backend/src/middleware/auth.js), [RBAC specification](../../m04_rbac_backend_implementation_specification.md) and [routing and access](../architecture/m04_rbac_connecting_structure.md).

OPENING_BALANCE is informational. NO_TYPE, NO_ID, UNSUPPORTED and UNRESOLVED do not expose receipt links. A PURCHASE_RECEIPT with GOODS_RECEIPT must reference a confirmed receipt and purchase in the same warehouse with an accepted line for the same item. QUANTITY_MISMATCH flags disagreement with the accepted amount and blocks opening the receipt. Rejected quantities never contribute to a valid receipt movement.

RESOLVED identifies a verified link. Only authorized procurement readers and administrators receive the receipt number and can_view_receipt=true. Inventory-only readers retain the movement reference metadata. Opening a receipt calls the existing separately authorized GET `/api/v1/procurement-inventory/goods-receipts/:id`. No supplier or financial data is returned by the movement endpoints.

Expect 401 for invalid authentication, 403 for denied access, 404 for missing or out-of-scope movement IDs, 503 for an unavailable central warehouse and 500 for unexpected server failures.

Only stock_movements supplies history. Current stock remains authoritative in stock_balances. The POS sale and void repositories contain balance updates without accompanying movement inserts in those repositories. Other database or module recording mechanisms have not been established. Do not infer running balances, completeness or missing transactions from this view.

## Testing and acceptance

1. Prepare isolated PostgreSQL databases on 127.0.0.1 with distinct names matching inventory_<run>_test, grn_<run>_test, purchase_<run>_test and supplier_items_<run>_test. Verify current_database() and inet_server_addr() before loading fixtures. Use local test URLs only, including DATABASE_URL. Never point tests at Neon.
2. Load database/schema.sql and backend/src/modules/procurement-inventory/tests/purchaseFixture.sql in the inventory database. Leave the other three fresh and empty for their own setup. Set INVENTORY_TEST_DATABASE_URL, GRN_TEST_DATABASE_URL, PURCHASE_TEST_DATABASE_URL and SUPPLIER_ITEMS_TEST_DATABASE_URL. Use local TLS for the supplier suite, which rejects URL query parameters.
3. Run `node --test backend/src/modules/procurement-inventory/tests/*.test.js` from the project root. Confirm no integration skips. The GRN tests exercise accepted, mixed, rejected, replayed and rolled-back confirmations. The inventory tests cover midnight boundaries, BIGINT ties, other locations and invalid quantities.
4. From frontend run `node --test tests/*.test.mjs`, `npm run build` and `node tests/item-master.browser.mjs`. Repeat with TEST_WINDOW_SIZE set to 1366,920 then 820,1180 then 390,844. The browser runs use mocked responses.
5. In an authorized environment compare warehouse counts with recorded rows, check date boundaries, search and pagination, and confirm filters persist on Refresh. Verify inventory totals remain unchanged when browsing. Open an item and compare its history with the main list. Test an authorized confirmed receipt and a restricted account. A warehouse containing only opening balances should show zero outgoing and no GRN actions. Use isolated fixtures for any confirmation tests.

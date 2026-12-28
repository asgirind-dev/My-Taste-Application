# M01 Central Inventory Phase 02

## API contract

Use bearer authentication with GET under `/api/v1/procurement-inventory/inventory`. Successful responses contain `{ success: true, data }`. All four reads include the resolved warehouse (location_id, location_code, location_name) and an independent retrieved_at timestamp in data. The overview, list and details can reflect different committed snapshots.

| Path | Additional data |
| --- | --- |
| /overview | Existing stats, items preview, alerts and warnings. Always warehouse-wide. |
| /options | categories array with category_id and category_name. The existing catalog categories route lacks the inventory access checks. Type labels come from shared/itemTypes.mjs. |
| /items | items array, applied_filters and pagination with page, limit, total, total_pages, has_previous, has_next |
| /items/:id | item including difference_from_minimum, a signed decimal string for on hand minus applicable minimum, null when unavailable. Accepts any existing positive int32 item ID, including inactive or unrecorded items. |

List and detail records include item_id, item_code, item_name, category_id, category_name, item_type, unit_id, unit_name, unit_abbreviation, is_active, has_stock_balance, quantity_on_hand, minimum_quantity, threshold_state, stock_status and updated_at. Numeric quantities are decimal strings. Missing quantities and balance timestamps are null. The preview retains its existing unit field.

### List query parameters

| Parameter | Accepted values and defaults |
| --- | --- |
| search | Optional trimmed string of up to 255 code points without NUL. Literal, case-insensitive substring of name or code, including hyphens, % and _. |
| category_id | Optional positive int32 from /options |
| item_type | Optional RAW_MATERIAL, BEVERAGE, CLEANING_SUPPLY, PACKAGING_MATERIAL, BAKERY_PRODUCT or PREPARED_MEAL |
| stock_status | RECORDED (default), ALL, IN_STOCK, LOW_STOCK, OUT_OF_STOCK, NO_BALANCE_RECORDED |
| activation | DEFAULT, ACTIVE, INACTIVE or ALL |
| threshold_state | ALL (default), CONFIGURED, NOT_CONFIGURED or NOT_APPLICABLE |
| sort | item_name_asc (default), item_name_desc, item_code_asc, item_code_desc, stock_priority, updated_desc or updated_asc |
| page | Positive int32 starting at 1 (default) |
| limit | 10 (default), 25 or 50 |

All filters intersect. DEFAULT admits active items and inactive positive balances. RECORDED then removes missing rows. With DEFAULT, ALL statuses also includes active missing records and NO_BALANCE_RECORDED selects only those records. INACTIVE and ALL activation remove the default restriction on inactive zero and missing rows, subject to stock scope. ACTIVE always requires active items.

For example, `GET /api/v1/procurement-inventory/inventory/items?activation=ALL&stock_status=NO_BALANCE_RECORDED&page=1&limit=25` includes active and inactive missing records.

Priority sorts out of stock, low, missing, then in stock. Last-update sorts put missing timestamps last in both directions. Ties use item name then item ID. Empty and out-of-range pages return 200 and an empty array with the actual count. The client moves back to the last valid page, or page 1 for zero matches.

Expect 400 for invalid list parameters or ID, 401 for missing or expired identity, 403 for denied access, 404 for unknown items and 503 for unavailable warehouse or invalid inventory data. The warehouse resolver may return PURCHASE_WAREHOUSE_UNAVAILABLE. Snapshot errors use INVENTORY_WAREHOUSE_UNAVAILABLE or INVENTORY_DATA_INVALID. Unknown and repeated list keys are rejected.

## Access and data integrity

The server resolves active WAREHOUSE WH-01 before M04 authorization. The injected location takes precedence over request headers. Each data statement checks the active account and active assignment again. SYSTEM_ADMIN retains Phase 01 bypass. PROCUREMENT_OFFICER needs WH-01 and PROCUREMENT_GRN. INVENTORY_CONTROLLER needs WH-01 and either STOCK_TRANSFERS or STOCK_ADJUSTMENTS. Other roles are denied. No purchase counts are returned here.

See [M04 specification](../../m04_rbac_backend_implementation_specification.md), [dashboard routing and RBAC](../architecture/m04_rbac_connecting_structure.md) and [middleware](../../backend/src/middleware/auth.js). The exact inventory feature pairing follows Phase 01. M04 owner confirmation remains outstanding.

One shared classification query joins stock_balances and stock_thresholds by warehouse and item. Excluded bakery products and prepared meals ignore legacy minimums. Missing balances remain unknown. Zero is out of stock. Positive quantities at or below an applicable minimum are low. Other positive quantities are in stock, with separate warnings for absent required thresholds. Invalid recorded quantities or applicable minimums fail the read before the stock-status filter can conceal them. PostgreSQL calculates differences before converting to text. The list counts and pages the same filtered relation in one statement. There are no stock writes, migrations or new indexes.

## Manual acceptance

1. In an authorized test environment, open Overview as each permitted role. Confirm WH-01, all six cards, permitted Quick Actions and separate Stock Alerts. Verify recorded total equals the three recorded status counts.
2. Search by partial code, mixed case, percent and underscore. Clear search, combine filters, sort by priority and change page size. Verify only the list changes. Check that Refresh preserves the query and returning to Overview fetches new data.
3. Select the missing indicator. Verify an em dash, No Stock Record and the correct minimum state. Compare inactive zero and inactive missing cases using explicit activation. Confirm reset restores the default population.
4. Open an item by keyboard. Compare its unit, decimal difference and timestamp with the test warehouse. Verify N/A for excluded types and Not Configured when appropriate. Check Tab, Escape, focus return, retry and denied access.
5. Repeat at 1366 × 920, 820 × 1180 and 390 × 844. Check long names, controls, paging, modal scrolling and access to alerts. Use a denied test account to check all four endpoints. Do not change production assignments or stock for testing.

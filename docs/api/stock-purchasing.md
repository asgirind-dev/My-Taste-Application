# Stock Purchasing Management

In **Purchasing**, procurement officers select an active supplier, add eligible mapped items in their Item Master units, enter quantities and costs, and review the LKR total. **Save draft** keeps the purchase editable. **Place order** records the order without changing stock. [Goods Receiving](goods-receiving.md) updates inventory when an officer confirms accepted quantities. Purchase details show confirmed receipts and line-level rejections.

## Data and warehouse scope

- `purchases` links a supplier, warehouse location, and the original recording user. `purchase_items` links a purchase to Item Master and stores order quantity, actual pricing quantity, actual price and line total. The existing tables use restricted foreign keys. The purchase total is derived using `COALESCE(SUM(purchase_items.line_total), 0)`.
- `supplier_items` supplies per-supplier eligibility, optional descriptions and current registered quotations. Active suppliers, active mappings, and active items are required. The shared Item Master allowlist currently contains `RAW_MATERIAL`, `BEVERAGE`, `PACKAGING_MATERIAL`, and `CLEANING_SUPPLY`. Units come from `units`. Supplier descriptions carry display information such as packaging descriptions.
- The API resolves the active `WAREHOUSE` with code `WH-01` and scopes every purchase lookup and mutation to its database ID.
- Existing JWT middleware verifies the token. The shared authorization helper checks the active Central Warehouse assignment for `PROCUREMENT_OFFICER` and its enabled `PROCUREMENT_GRN` feature, with the helper's existing `SYSTEM_ADMIN` bypass. The API obtains `recorded_by` from the trusted user identity. A request header or body location cannot choose another warehouse.
- Historical retrieval uses stored purchase lines and their original supplier and catalog relationships, including inactive records. Display names and units are resolved from current reference data. Reference, original recording user, creation timestamp, and warehouse remain fixed after creation.

## Status and actions

| Stored status | Available actions |
| --- | --- |
| `DRAFT` | View, edit, place, cancel |
| `ORDERED` | View progress, receive eligible deliveries, cancel when free of dependencies |
| `PARTIALLY_RECEIVED` | View progress and receive eligible deliveries |
| `RECEIVED` | View |
| `CANCELLED` | View |

A draft can become an order or be cancelled. Any receipt or supplier invoice blocks order cancellation, draft editing and placement. This includes a rejection-only receipt, even when accepted progress is unchanged. Cancellation preserves the header and lines. Receipt confirmation advances eligible orders to `PARTIALLY_RECEIVED` or `RECEIVED`.

Legacy `Completed` and `Pending` purchases remain read-only with their original references and statuses. Purchases without lines show a missing-line notice. Total purchases include legacy rows, drafts and cancelled orders. Delivery cards count exact lifecycle statuses across Central Warehouse regardless of list filters.

## API

Prefix all paths with `/api/v1/procurement-inventory` and send `Authorization: Bearer <token>`. Response payloads use `{ "success": true, "data": ... }`.

| Method and path | Result |
| --- | --- |
| `GET /purchases` | Warehouse-scoped purchase page and matched result count |
| `GET /purchases/stats` | `total_purchases`, `pending_deliveries`, `partially_received`, `fully_received` |
| `GET /purchases/options` | Server-resolved warehouse, supplier names and activity, and create capability |
| `GET /purchases/suppliers/:id/items` | Eligible purchase items with `pricing_quantity` as a decimal string and `unit_cost` as a decimal string or null for an active supplier |
| `GET /purchases/:id` | Header, lines, totals, receipt progress, capabilities, and draft revision |
| `POST /purchases` | Create a `DRAFT` or an `ORDERED` purchase, HTTP 201 |
| `PUT /purchases/:id` | Replace the editable fields and lines of a draft |
| `PATCH /purchases/:id/order` | Place a draft using its revision. The complete editable fields may be included to save and place them atomically |
| `PATCH /purchases/:id/cancel` | Cancel an eligible purchase with an empty request body |

The purchasing item lookup uses the existing Supplier–Item Mapping service. The management endpoint `GET /suppliers/:id/items` still returns its existing management view.

### Registered and actual prices

The eligibility lookup returns the current supplier quotation. For example, `{"item_id":21,"unit":"kg","pricing_quantity":"5.00","unit_cost":"700.00"}` means LKR 700.00 for 5 kg. The measurement unit comes from Item Master. The supplier's quotation establishes no minimum, increment, packaging conversion or unit conversion.

### Editing a quotation in New Purchase or Edit Draft

**Add item** copies the registered price and its pricing quantity once. **Order Quantity** remains editable. **Pricing Quantity** and **Actual Purchase Price** start read-only for a configured quotation. The registered quotation above them is always read-only. Reopening a draft locks its stored terms, even if the supplier has since changed or removed the price. Refreshing the catalog updates the comparison without replacing applied or in-progress terms.

1. Select **Override Quotation** on the item to edit its currently applied terms. The price label follows the pricing quantity. **Line Total (Preview)** uses the temporary values, while the purchase total continues to use the applied terms and current order quantity.
2. **Apply Quotation** checks both values and the calculated amount, applies the pair locally and locks the fields again. **Cancel** discards only that item's temporary edits. It keeps the previously applied quotation and any order quantity change.
3. When applied terms differ, the comparison uses the same order quantity for both quotations. A positive difference means the actual amount is higher and a negative one means it is lower. A change of basis can produce a zero difference. **Use Registered Price** restores both supplier values, closes that item's editor and keeps the order quantity.
4. A new item with a missing price shows **Not configured** and opens manual entry using the supplier's pricing quantity. Enter a price and apply it. After cancelling, use **Enter Quotation** to resume. An empty price prevents saving or ordering. Explicit zero is valid.
5. Multiple items can be edited independently. Apply or cancel every open quotation before **Save draft** or **Place order**. Removing a line clears its edits. Confirming a supplier change clears all lines and edits. Declining keeps both.

These controls are local safeguards. Only the existing purchase submission persists the applied terms. No supplier record is updated. The server continues to validate authorization, revisions, pricing and totals. Purchase details remain read-only.

### Manual override check

In a test environment, add Chilli Flakes quoted at LKR 250.00 for 100 g. Order 500 g and verify LKR 1,250.00. Override to 230 and check that only the preview changes to LKR 1,150.00. Confirm both submission buttons are unavailable. Apply and verify a difference of -LKR 100.00. Reopen, enter 210, then cancel and check that 230 is restored. **Use Registered Price** should restore 250 for 100 g with 500 g still ordered. Try a zero price, an invalid basis, an unpriced item and two simultaneous edits. Reopen a draft after changing its supplier quotation and check the saved terms. Confirm ordered details have no override controls.

The create, edit, and save-and-order requests accept `pricing_quantity` on each line. New lines default to 1 when omitted. Retained draft lines for the same supplier and item preserve their saved basis when omitted. Use an explicit value to change it. The API rejects null, zero, negative, nondecimal or out-of-range pricing quantities at `items.N.pricing_quantity`. Supply decimal strings with up to 12 whole and two fractional digits. Both pricing fields appear in purchase details, draft revisions and purchase audit snapshots.

The actual `purchase_items.unit_cost` is the price for the saved `purchase_items.pricing_quantity`. It is a per-unit price only when the basis is one. The server checks eligibility under the existing locks without requiring a match with the current supplier quotation. Placing a draft by revision uses its saved values. Historical details read the line directly, including for cancelled and legacy purchases. There is no back-propagation to supplier mappings. Inventory and receiving continue to use only the ordered quantity.

### Pricing quantity deployment

The developer reports manually applying both pricing quantity migrations to the intended Neon database. Do not rerun them there. **Override Quotation** requires no additional migration. The following procedure covers environments with the original single-unit schema.

1. Back up the target and pause writes during deployment. Confirm the [supplier prerequisites](supplier-item-mapping.md#schema-and-migration), the shared purchase tables, absence of the two new columns and the original validated check. Review unexpected schema differences separately.
2. Run [the supplier migration](../../database/migrations/20261223_add_supplier_pricing_quantity.sql) once, then [the purchase migration](../../database/migrations/20261223_add_purchase_pricing_quantity.sql) once. Each file wraps its SQL in a transaction. The second takes an exclusive table lock, checks the old definition, adds a basis of 1 to all existing lines and replaces the calculation check. Validation failure rolls back that file. Do not replay a successful migration.
3. Verify both defaults and checks, compare the old prices, totals and counts with the backup, and confirm `SELECT public.purchase_line_total(3, 100, 3);` returns 100.00. Deploy the backend and frontend together and reload open forms before resuming writes. Old clients cannot display multi-unit quotations correctly.

In an isolated environment, register 700 for 5 kg. Add 1 kg (140.00) and then change to 12 kg (1,680.00). Select **Override Quotation**, enter 650 for 5 kg and **Apply Quotation** (1,560.00), save a draft and update the supplier to 700 for 10 kg. Reopen and verify 650 for 5 kg remains. Try restoring the supplier quote, discard the edit, then order the saved draft. Verify the original total, receipt capacity of 12 kg and unchanged stock. Repeat with zero, a missing price and 100 for 3 kg.

### List filters

List parameters are `search`, `supplier_id`, `status`, `date_from`, `date_to`, `page`, and `limit`. Search matches a case-insensitive literal substring of the reference or supplier name. The date range is inclusive. Pages start at 1 and default to 20 rows, with a limit of 100. Sorting is fixed by creation timestamp and purchase ID, newest first. List results contain `purchases`, `total`, `page`, and `limit`.

Example create body

```json
{
  "supplier_id": 12,
  "purchase_date": "2026-12-12",
  "status": "DRAFT",
  "items": [
    { "item_id": 21, "quantity": "12.00", "pricing_quantity": "5.00", "unit_cost": "650.00" },
    { "item_id": 35, "quantity": "25.00", "unit_cost": "300.00" }
  ]
}
```

A draft edit includes `supplier_id`, `purchase_date`, `items`, and the opaque `revision` from the latest detail response. To place the stored draft, send only `{ "revision": "<current draft revision>" }`. A purchase response includes the following fields among its header and line data.

```json
{
  "success": true,
  "data": {
    "purchase_id": 104,
    "reference_no": "PO-2026-000104",
    "status": "DRAFT",
    "total_items": 2,
    "total_amount": "20000.00",
    "delivery_progress": {
      "completed_lines": 0,
      "total_lines": 2,
      "fully_received": false,
      "inconsistent": false
    },
    "capabilities": { "edit": true, "order": true, "cancel": true, "receive_in_future": false }
  }
}
```

Successful reads and updates return HTTP 200. Invalid fields return HTTP 400 and a field-keyed `errors` object when relevant, for example `items.0.quantity`. JWT failures return 401. The shared authorization helper returns 403 for access denials. Missing purchases and suppliers return 404. The error payload includes `message` and, for purchase-specific errors, may include these codes.

| Code | HTTP | Meaning |
| --- | --- | --- |
| `PURCHASE_VALIDATION` | 400 | Invalid input or line total overflow |
| `PURCHASE_NOT_FOUND` | 404 | Purchase is absent from the authorized warehouse |
| `PURCHASE_SUPPLIER_INACTIVE` | 409 | Supplier needs to be active |
| `PURCHASE_ITEM_UNAVAILABLE` | 409 | Item failed the catalog or supplier assignment checks |
| `PURCHASE_STATE_CONFLICT` | 409 | The current status disallows the requested operation |
| `PURCHASE_HAS_DEPENDENCIES` | 409 | A related receipt or invoice prevents the operation |
| `PURCHASE_REVISION_CONFLICT` | 409 | Reopen the draft to obtain the latest data and revision |
| `PURCHASE_REFERENCE_CONFLICT` | 409 | The reference allocator encountered repeated conflicts from pre-existing values |
| `PURCHASE_WAREHOUSE_UNAVAILABLE` | 503 | The active Central Warehouse could not be resolved |

Unexpected server errors return a generic HTTP 500. Dates must be real calendar dates. The form defaults to the Sri Lankan business date. IDs are positive PostgreSQL integers and a purchase needs one or more distinct items. Requests may specify quantity and cost as decimal strings, the recommended form for exact values. Quantities must be positive, and zero unit cost is allowed. Order quantity, pricing quantity, cost, and the rounded line amount must fit `NUMERIC(14,2)`. PostgreSQL computes the mathematical result of `round(quantity * unit_cost / pricing_quantity, 2)` and sums rounded line amounts. The immutable `public.purchase_line_total` function uses exact numeric products and integer division to round directly to cents. This avoids rounding a repeating unit rate or an intermediate quotient. Overflow validation, inserts and the database check share this function. Monetary response values are decimal strings. The frontend preview uses integer hundredths and rounding equivalent to PostgreSQL for positive operands. The API rejects totals and server-controlled fields in request bodies.

## References, transactions, and audit

The server reserves the next value from the existing `purchases.purchase_id` identity sequence. The new reference combines `PO`, the Sri Lankan business year at creation, and that ID padded to at least six digits. The sequence is global and can have gaps. The existing unique index arbitrates conflicts. If an imported ID or reference collides with a reserved value, the transaction tries another sequence value up to 16 times. Editing or cancelling a purchase preserves its reference.

Every mutation uses one PostgreSQL client and a `READ COMMITTED` transaction. The order of locks is warehouse (`FOR SHARE`), existing purchase (`FOR UPDATE`), supplier (`FOR SHARE`), items in ID order (`FOR SHARE`), then their supplier mappings in item-ID order (`FOR SHARE`). Supplier–Item Mapping already uses supplier-before-item locking. Item Master edits and deactivation conflict with the purchase's item share locks. After acquiring the purchase lock the service reads the current version and dependencies in a fresh statement. The draft revision hashes the purchase row's PostgreSQL transaction version, editable fields, and ordered line identities and values. This protects against lost updates without a new revision column. Placing an unchanged draft preserves its stored line IDs. Saving draft edits replaces the editable line set under the dependency guard. Once ordered, the line IDs and purchasing values are retained.

The shared audit logger records the mutation actor and purchase snapshots in the same transaction using `audit_logs`. Any write failure rolls back header, lines, and audit together. Purchase writes leave `stock_balances`, `stock_movements`, and `stock_thresholds` unchanged.

## Goods Receiving and supplier invoices

`goods_receipts` references the purchase and warehouse. `goods_receipt_items` links each accepted quantity to a purchase line. The [GRN service](goods-receiving.md#authorization-and-transactions) locks the scoped purchase with `FOR UPDATE` before rechecking eligibility. Confirmation, balance changes, movements, purchase status and audit records commit together. Invoice writers must acquire the same purchase lock before checking status or writing dependencies. The supplier invoice trigger checks that the supplier matches the purchase.

Each detail line returns `confirmed_received_quantity`, `unconfirmed_received_quantity`, `remaining_quantity`, `receipt_capacity_remaining` and `fully_received`. Only accepted quantities on `CONFIRMED` receipts count toward progress. Confirmation records `confirmed_at` and `confirmed_by`. Remaining quantity is ordered minus confirmed. Every line must be complete in its own unit. The API preserves negative discrepancies and flags inconsistent receipt data or purchase status.

The `trg_receipt_item_guard` trigger locks the purchase line, checks purchase ownership and sums **all** stored receipt quantities for that line. Pending and cancelled lines consume capacity until removed or otherwise reconciled. Changing status alone cannot release capacity. Any future receipt editing or cancellation workflow must account for this constraint.

The purchase response retains `capabilities.receive_in_future` for orders with lines in an ordered or partially received state. Use `GET /goods-receipts/purchases/:id` to check current eligibility, including dates, remaining quantities and unconfirmed reservations.

## Testing

[database/schema.sql](../../database/schema.sql) covers the M01 supplier and catalog tables. The [purchase test fixture](../../backend/src/modules/procurement-inventory/tests/purchaseFixture.sql) adds the shared purchase and related tables and the receipt guard in an isolated database. Never run these tests against shared Neon. The separate authentication suite (`npm test` in `backend`) writes login audit records and requires isolated accounts and a local `DATABASE_URL`.

- Backend (from `backend`). Run `node --test src/modules/procurement-inventory/tests/*.test.js`. For the integration cases, point `PURCHASE_TEST_DATABASE_URL` to a fresh, empty local database named `purchase_*_test` (for example `purchase_integration_test`). Point `SUPPLIER_ITEMS_TEST_DATABASE_URL` to a separate fresh local database named `supplier_items_*_test` to run the existing mapping integration cases. Use local PostgreSQL with TLS for both suites, or add `?sslmode=disable` for the purchasing suite when testing against a local server without TLS.
- Frontend (from `frontend`). Run `node --test tests/*.test.mjs`, `npm run build`, and `npm run lint`. Run `node tests/item-master.browser.mjs` after the build to verify the mocked sign-in, catalog, supplier mapping, and purchasing workflows in Chromium. Set `BROWSER_PATH` when Chromium is installed at a different path.
- Manual verification on a disposable environment. Sign in as a procurement officer assigned to Central Warehouse. Open **Purchasing**, filter by reference, supplier, status, and date, and compare dashboard counts with warehouse-wide data. Add two distinct eligible items with different measurement units, confirm that the form clears lines only after supplier-change confirmation, and check the rounded LKR amounts. Save and reopen a draft, edit it, and place it. In a second session, submit an older draft revision and verify the conflict. Cancel another draft and an order without dependencies. Verify that a linked receipt or invoice prevents cancellation, historical purchases still open after deactivation, and stock and thresholds stay unchanged.

## Navigation and limitations

Draft forms protect unsaved changes when closing a dialog, navigating, traversing browser history, signing out or reloading. The application uses React Router's data router for navigation blocking.

Supplier invoicing, payments, order communication and export, approval workflows, pricing tiers and closing partially fulfilled orders early remain outside this workflow.

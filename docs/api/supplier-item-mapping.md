# Supplier–Item Mapping

The API paths below are relative to `/api/v1/procurement-inventory`.

| Endpoint | Contract |
| --- | --- |
| `GET /suppliers?include=supplied_items` | Returns supplier rows with `supplied_items_summary`. The summary includes the number of active mappings, the number whose items are active and purchasable, and the distinct types of those items. One grouped query serves the list. |
| `GET /suppliers/:id/items` | Returns `data.supplier`, `data.items`, and `data.supplied_items_revision`. The items include active and inactive mappings and their saved descriptions, timestamps, and current Item Master details. `is_active` refers to the mapping, while `item_is_active` and `item_is_eligible` describe the item. The supplier status is available on `data.supplier`. |
| `PUT /suppliers/:id/items` | Replaces the active set of mappings. Requires `supplied_items` and the revision from the management GET. Returns the new snapshot and revision. Supplier contact fields have no effect on this endpoint. |
| `GET /items/:id/suppliers` | Returns purchasing-eligible suppliers with their mapping IDs and supplier-specific descriptions. All three records must be active and the Item Master type must be eligible. A known item with no eligible suppliers returns an empty list. An unknown item returns `404`. |
| `POST /suppliers` | When `supplied_items` is supplied, requires at least one assignment and creates the supplier and mappings in one transaction. Legacy clients may omit the field. |
| `PUT /suppliers/:id` | When `supplied_items` is supplied, requires the revision and saves the supplier details and complete active set in one transaction. Legacy updates that omit the field preserve the mappings. Legacy contact updates keep the existing unconditional replacement contract. |

A supplied item contains `item_id` and optional `item_description`, `pricing_quantity` and `unit_cost` fields. Descriptions are trimmed, preserve internal whitespace, and may contain up to 500 Unicode characters. Blank or omitted descriptions become null. Invalid assignments use field paths such as `supplied_items.0.item_id` in the existing API error envelope.

An empty replacement array deactivates all currently active mappings. Items omitted from the array are deactivated. Reassigning an inactive item that is currently eligible reactivates the same mapping row. An active mapping whose item subsequently became unavailable can be retained, edited, or removed. An unavailable item cannot be newly assigned or reactivated. Mapping changes advance `updated_at`. Supplier and Item Master activation changes preserve mapping rows. Supplier activation is factored into the purchasing lookup and the details status. The table summary describes the supplier’s item catalog.

Replacement writes lock the supplier row before reading the revision. The revision represents supplier details and saved mapping state. A stale revision returns `409 SUPPLIER_ITEMS_CONFLICT`. Reopen the form to review the latest state before submitting again. For new and reactivated mappings, the transaction locks the relevant Item Master rows while rechecking eligibility. Combined writes also hold the existing normalized supplier name advisory lock for duplicate detection. Metadata joins keep item descriptions on the mapping and use Item Master for item types, codes, names, and units.

## Registered supplier prices

Each mapping holds a current quotation. `supplier_items.unit_cost` now means the LKR price for the entire `pricing_quantity` in the item's measurement unit. Existing prices retain a basis of one. For example, 700.00 for 5 kg displays as **LKR 700.00 / 5 kg**. The quantity sets neither a minimum order nor a required multiple. Suppliers can quote different prices for the same item. A description such as "25 kg sack" does not change the unit or perform a conversion. Bakery products and prepared meals remain excluded from new assignments and purchasing.

Example for `POST /suppliers`

```json
{
  "supplier_name": "Example Mill",
  "supplied_items": [
    { "item_id": 21, "item_description": "Premium flour", "pricing_quantity": "5.00", "unit_cost": "700.00" },
    { "item_id": 35, "pricing_quantity": "0.50", "unit_cost": "0.00" }
  ]
}
```

For `PUT /suppliers/:id`, send the supplier fields, the full active array and the latest `supplied_items_revision` from the management GET. For `PUT /suppliers/:id/items`, send just that array and revision. Both mapping lookups and the purchasing lookup return `pricing_quantity` as a decimal string and `unit_cost` as a decimal string or JSON null. Supplier create and edit still return the supplier record.

Pricing quantity defaults to 1 on new assignments. An omitted quantity preserves the existing value, including on reactivation. Explicit null, zero, negative numbers, exponent strings, more than 12 whole digits or more than two decimal places fail with HTTP 400 and a field such as `supplied_items.0.pricing_quantity`. The smallest positive value is 0.01. Use decimal strings for exact validation. Changing only the quantity keeps the price amount and changes the quotation. Review the live summary before saving. No unit or packaging conversion occurs.

| Submitted cost | Result |
| --- | --- |
| Omitted | Keep the locked mapping's price, including on reactivation. A new legacy mapping starts unconfigured. |
| `null` | Clear an existing price. The UI shows **Not configured** and permits contact edits. |
| `0` or `"0.00"` | Register an explicit free unit. |
| Other amount | Use a nonnegative decimal with up to 12 whole digits and two fractional digits. Prefer strings to preserve exact input. |

Blank strings, signed or exponential strings, excess digits and nonnumeric values return HTTP 400 with a field such as `errors["supplied_items.0.unit_cost"]`. JSON numbers are validated after parsing. The UI requires a price for each new or reactivated assignment and restores any saved price for review. Edit costs directly in the assigned rows. Clearing an existing active price explicitly unconfigures it on save.

Both quotation fields participate in the locked revision check. Any request supplying either field, including a quantity-only change or a null price, requires a bearer token and the same Central Warehouse authorization as purchasing (`PROCUREMENT_OFFICER`, enabled `PROCUREMENT_GRN`, existing administrator rules). Changes to either value produce a `SUPPLIER_ITEM_PRICE_UPDATE` audit entry on the supplier with actor, item IDs and old and new prices and pricing quantities in the same transaction. Audit failure rolls back the write. The focused schema alone lacks the shared users, permissions and audit tables. Legacy supplier reads and requests omitting both quotation fields retain their prior access behavior and still need broader server-side authorization before production.

## Schema and migration

The developer reports manually applying all three supplier migrations below to the intended Neon database. Do not replay them there.

For other environments, inspect the schema first. There is no migration ledger. Stop and review any partial installation.

1. If the parent tables exist and `supplier_items` is absent, apply [Create supplier items](../../database/migrations/20261210_create_supplier_items.sql).
2. If `unit_cost` is absent, apply [Add supplier unit cost](../../database/migrations/20261221_add_supplier_item_unit_cost.sql). The nullable `NUMERIC(14,2)` column has no default. The check requires nonnegative prices and existing rows remain unpriced.
3. If `pricing_quantity` is absent, apply [Add supplier pricing quantity](../../database/migrations/20261223_add_supplier_pricing_quantity.sql) before the [purchase pricing migration](stock-purchasing.md#pricing-quantity-deployment). The positive `NUMERIC(14,2) NOT NULL DEFAULT 1` basis preserves existing prices, descriptions and activity.

For a fresh isolated catalog, [database/schema.sql](../../database/schema.sql) already includes these changes, Supplier Management, Item Master and stock thresholds. Skip the corresponding migrations. See the [M01 ERD](../../database/erd/procurement-inventory.md) for relationships.

## Verification

1. Use an isolated local PostgreSQL database for development writes. Initialize a fresh database with the canonical schema or apply the migration to a database that already has the parent tables.
2. Run `node --test src/modules/procurement-inventory/tests/*.test.js` from `backend`. Use the separate purchase fixture described in [Stock Purchasing](stock-purchasing.md) for authenticated pricing tests. To include migration and integration tests, first create a separate empty database with a name such as `supplier_items_local_test` and set `SUPPLIER_ITEMS_TEST_DATABASE_URL` to its loopback connection URL. The test harness creates its parent tables, fixtures, and mapping schema in that database.
3. Run `npm run build` from `frontend`, followed by `node tests/item-master.browser.mjs`. Set `BROWSER_PATH` to a Chromium-based browser executable if needed. Browser verification uses local fixtures.
4. In a development database with an active Central Warehouse (`WH-01`) and Item Master records, open **Suppliers & Items** and add a supplier. Sign in with Central Warehouse procurement access. Add active items from two types, a supplier description and prices of 250.00 and zero. Set quantities of 5 and 0.5 and verify the quotations in details. Attempt a save with an unfinished selection and verify that the form asks you to add or clear it.
5. Save, inspect the **Supplied Items** count and details, then use **Actions → Edit** to change a description and remove an item. Use **Actions → Manage Supplied Items** to reactivate it and confirm the contact details are preserved. Deactivate a mapped item in Item Master and check the details show its unavailable status.
6. Open the same supplier in two tabs. Save a price change in one, then submit the older form in the other and verify the stale edit is rejected.

## Stock Purchasing integration

The [Stock Purchasing API](stock-purchasing.md) uses `GET /purchases/suppliers/:id/items` to suggest costs for new lines. Editing the registered price never rewrites the actual cost in `purchase_items`. Purchase overrides never change the mapping.

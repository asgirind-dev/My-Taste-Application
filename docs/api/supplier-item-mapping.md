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

A supplied item contains `item_id` and an optional `item_description`. Descriptions are trimmed, preserve internal whitespace, and may contain up to 500 Unicode characters. Blank or omitted descriptions become null. Invalid assignments use field paths such as `supplied_items.0.item_id` in the existing API error envelope.

An empty replacement array deactivates all currently active mappings. Items omitted from the array are deactivated. Reassigning an inactive item that is currently eligible reactivates the same mapping row. An active mapping whose item subsequently became unavailable can be retained, edited, or removed. An unavailable item cannot be newly assigned or reactivated. Mapping changes advance `updated_at`. Supplier and Item Master activation changes preserve mapping rows. Supplier activation is factored into the purchasing lookup and the details status. The table summary describes the supplier’s item catalog.

Replacement writes lock the supplier row before reading the revision. The revision represents supplier details and saved mapping state. A stale revision returns `409 SUPPLIER_ITEMS_CONFLICT`. Reopen the form to review the latest state before submitting again. For new and reactivated mappings, the transaction locks the relevant Item Master rows while rechecking eligibility. Combined writes also hold the existing normalized supplier name advisory lock for duplicate detection. Metadata joins keep item descriptions on the mapping and use Item Master for item types, codes, names, and units.

The app has frontend demo role navigation. The Express procurement routes currently lack server-side authentication and authorization middleware. Protect these endpoints with authenticated, authorized procurement access before production use.

## Schema and migration

- The current Neon database already received `20261210_create_supplier_items.sql` manually. Read-only inspection confirmed seven columns, the identity primary key, both restricted foreign keys, the supplier/item uniqueness constraint, the 500-character description constraint, and all three indexes. The mapping count was zero at inspection. Skip this migration on that database.
- The repository had no migration runner or ledger. Record the manual application in any future ledger when one is introduced. Apply the migration to an existing isolated schema with `suppliers` and `items` after checking the target database.
- `database/schema.sql` is the canonical fresh schema for Supplier Management and Item Master, including their catalog and threshold tables. It includes the mapping DDL. Fresh databases initialized from this snapshot have the mapping table already. See `database/erd/procurement-inventory.md` for the relationships.

## Verification

1. Use an isolated local PostgreSQL database for development writes. Initialize a fresh database with the canonical schema or apply the migration to a database that already has the parent tables.
2. Run `npm test` from `backend`. To include migration and integration tests, first create a separate empty database with a name such as `supplier_items_local_test` and set `SUPPLIER_ITEMS_TEST_DATABASE_URL` to its loopback connection URL. The test harness creates its parent tables, fixtures, and mapping schema in that database.
3. Run `npm run build` from `frontend`, followed by `node tests/item-master.browser.mjs`. Set `BROWSER_PATH` to a Chromium-based browser executable if needed. Browser verification uses local fixtures.
4. In a development database with an active Central Warehouse (`WH-01`) and Item Master records, open **Suppliers & Items** and add a supplier. Add active items from two types and a supplier description. Attempt a save with an unfinished selection and verify that the form asks you to add or clear it.
5. Save, inspect the **Supplied Items** count and details, then use **Actions → Edit** to change a description and remove an item. Use **Actions → Manage Supplied Items** to reactivate it and confirm the contact details are preserved. Deactivate a mapped item in Item Master and check the details show its unavailable status.
6. Open the same supplier in two tabs. Save a mapping change in one, then submit the older form in the other and verify the stale edit is rejected.

## Stock Purchasing integration

Use the item-to-supplier lookup when choosing a supplier for a mapped item. For supplier-first selection, add a purchasing-scoped read that returns only active, eligible mappings for an active supplier and excludes suppliers with zero eligible items. During purchase creation, validate each selected supplier/item pair inside the purchase transaction while holding locks that coordinate with changes to supplier status, Item Master eligibility, and mapping state. Store the purchase’s own quantities, units, and prices using the purchasing model. Keep supplier descriptions as informational text and retain historical purchasing references after mapping deactivation.

## Implementation files

| Area | Created | Modified |
| --- | --- | --- |
| Backend procurement module | `controllers/supplierItemController.js`, `repositories/supplierItemRepository.js`, `routes/supplierItemRoutes.js`, `services/supplierItemService.js`, `validators/supplierItemValidator.js`, `tests/supplierItem.test.js` | `controllers/supplierController.js`, `repositories/supplierRepository.js`, `routes/index.js`, `services/supplierService.js`, `validators/supplierValidator.js`, `validators/itemValidator.js`, `tests/testApi.js` |
| Frontend procurement feature | `components/SupplierItemsForm.jsx`, `components/SupplierItemsSummary.jsx`, `hooks/useSupplierItems.js`, `services/supplierItemService.js`, `utils/supplierItemForm.js` | `components/SupplierForm.jsx`, `pages/ProcurementInventoryPage.jsx`, `services/supplierService.js` |
| Shared frontend and browser tests | | `frontend/src/components/common/Modal.jsx`, `frontend/tests/item-master.browser.mjs` |
| Shared domain rules | `shared/itemTypes.mjs`, `shared/supplierItems.mjs` | |
| Database and documentation | `database/schema.sql`, `database/migrations/20261210_create_supplier_items.sql`, `database/erd/procurement-inventory.md`, `docs/api/supplier-item-mapping.md` | |

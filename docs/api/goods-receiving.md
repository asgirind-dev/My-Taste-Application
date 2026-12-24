# Goods Receiving Management

Officers inspect deliveries against eligible Central Warehouse purchases and confirm accepted and rejected quantities. Only accepted quantities increase stock. [Stock Purchasing](stock-purchasing.md) shows receipt history and remaining quantities.

## Deployment status

The developer reports manually applying [20261224_add_goods_receipt_rejections.sql](../../database/migrations/20261224_add_goods_receipt_rejections.sql) to the intended Neon database. **Live GRN functional acceptance testing remains pending.**

The developer’s post-deployment checks confirmed both `goods_receipt_rejections` and `goods_receipt_confirmations`, their required columns and constraints, the required indexes, and both enabled receipt validation triggers (`trg_receipt_item_guard` and `trg_receipt_rejection_guard`). Existing table row counts remained unchanged during verification. The `neondb_owner` role had the required permissions.

## Migration and manual deployment

Use this procedure only for an environment missing the migration. Do not replay it on the intended Neon database.

The shared schema must provide receipt identities, unique receipt references, positive accepted quantities, unique location/item balances, nonnegative stock, nonzero movements and the [purchase pricing check](stock-purchasing.md#pricing-quantity-deployment) using `purchase_line_total`. The existing `trg_receipt_item_guard` locks the purchase line, checks ownership and counts all receipt quantities regardless of status.

The [complete migration](../../database/migrations/20261224_add_goods_receipt_rejections.sql) adds a positive-only rejection table with a purchase ownership guard, and a UUID-keyed confirmation ledger for durable retries. Neither change alters shared stock structures. The unique rejection pair indexes receipt lookups and the additional index covers purchase lines. The existing positive-only accepted items and trigger cannot represent a fully rejected delivery by themselves.

### Preflight

In the approved target's SQL editor, verify the branch and database name first. Pause application writes for deployment, record the counts below and take a backup. Run this read-only block before applying anything.

```sql
BEGIN READ ONLY;
SELECT current_database(), current_user,
       to_regclass('public.goods_receipt_rejections'),
       to_regclass('public.goods_receipt_confirmations'),
       to_regprocedure('public.validate_receipt_rejection()');
SELECT table_name, column_name, data_type, numeric_precision, numeric_scale, is_identity
FROM information_schema.columns
WHERE table_schema='public' AND table_name IN
 ('purchases','purchase_items','goods_receipts','goods_receipt_items',
  'stock_balances','stock_movements','audit_logs')
ORDER BY table_name,ordinal_position;
SELECT conrelid::regclass,pg_get_constraintdef(oid)
FROM pg_constraint WHERE conrelid IN ('public.purchase_items'::regclass,
 'public.goods_receipts'::regclass,'public.goods_receipt_items'::regclass,
 'public.stock_balances'::regclass,'public.stock_movements'::regclass);
SELECT tgname,tgenabled,pg_get_triggerdef(oid),pg_get_functiondef(tgfoid)
FROM pg_trigger WHERE tgname='trg_receipt_item_guard';
SELECT location_code,location_type,is_active,feature_code FROM locations
JOIN location_features USING(location_id) JOIN features USING(feature_id)
WHERE location_code='WH-01' AND is_enabled;
SELECT (SELECT count(*) FROM purchases) purchases,
 (SELECT count(*) FROM goods_receipts) receipts,
 (SELECT count(*) FROM goods_receipt_items) accepted,
 (SELECT count(*) FROM stock_balances) balances,
 (SELECT count(*) FROM stock_movements) movements;
ROLLBACK;
```

Expect the three proposed objects to be absent, an enabled original guard, the constraints above, `numeric(14,2)` quantities, purchase pricing quantity and active WH-01 with procurement enabled. Stop on discrepancies, an existing partial installation or a different target. Resolve any historical pending receipt lines separately. Never replay the catalog snapshot against the shared database.

### Execution

Run the [migration file](../../database/migrations/20261224_add_goods_receipt_rejections.sql) once as the schema owner on the approved target. In the Neon SQL Editor, execute the entire transaction from `BEGIN` through `COMMIT`. Alternatively, with an approved connection already configured, run the following from the repository root.

```sh
psql -X -v ON_ERROR_STOP=1 -f database/migrations/20261224_add_goods_receipt_rejections.sql
```

On error, roll back any open transaction and review the preflight results. Deploy the matching backend and frontend after verification. The application role needs `SELECT` and `INSERT` on both new tables and usage on the rejection identity sequence.


### Postflight

```sql
BEGIN READ ONLY;
SELECT count(*) FROM public.goods_receipt_rejections;
SELECT count(*) FROM public.goods_receipt_confirmations;
SELECT tgname,tgenabled FROM pg_trigger
WHERE tgname IN ('trg_receipt_item_guard','trg_receipt_rejection_guard');
SELECT tablename,indexdef FROM pg_indexes WHERE schemaname='public'
 AND tablename IN ('goods_receipt_rejections','goods_receipt_confirmations');
SELECT (SELECT count(*) FROM purchases) purchases,
 (SELECT count(*) FROM goods_receipts) receipts,
 (SELECT count(*) FROM goods_receipt_items) accepted,
 (SELECT count(*) FROM stock_balances) balances,
 (SELECT count(*) FROM stock_movements) movements;
ROLLBACK;
```

Expect two empty tables, both triggers enabled (O), three rejection indexes, two confirmation indexes and unchanged original counts while writes are paused. Repeat the read-only constraint checks. Verify read access with the authorized application account before resuming traffic. No live test insert is required.

## Authorization and transactions

All reads and confirmation use `verifyToken` and `requirePurchaseAccess`. The officer must have an active WH-01 assignment with `PROCUREMENT_GRN`. The existing SYSTEM_ADMIN bypass remains. Server resolution fixes the warehouse and authenticated user. Legacy labels alone grant no GRN access. An absent GRN migration produces 503 on GRN routes. Existing purchasing can still read progress before deployment.

One READ COMMITTED transaction locks the active warehouse for share and the scoped purchase for update, matching cancellation. An advisory transaction lock serializes a request UUID even across purchases. The service checks the saved request fingerprint before eligibility so a closed order can replay its original result. The fingerprint includes actor, warehouse, revision, purchase, time and normalized lines sorted by ID. A changed payload conflicts. The database also enforces unique UUID and receipt associations.

The service locks purchase lines in ascending order, reads fresh progress and compares the revision. It reserves the receipt identity and formats `GRN-YYYY-000001` using the Colombo business year. Gaps are expected. It writes positive accepted and rejected quantities, upserts balances in item ID order, inserts movements, recalculates purchase status, writes `GOODS_RECEIPT_CONFIRM` with old status, header, officers, movements and inspection details, then saves the response. Failures roll everything back. All writes and transaction reads share one client released by the existing helper.

## Receiving a delivery

Open **Goods Receiving** from the sidebar. The dashboard shows warehouse totals, eligible ordered and partial counts and GRNs with rejections. Search, supplier, purchase reference, inclusive Colombo dates and rejection filters work with pagination and refresh. The picker searches eligible orders by supplier or reference. The inspection form starts empty and supports Receive All Outstanding, controlled reasons, review, editing, discard protection and an explicit read-only confirmation warning. Only the review action creates a request UUID. A timeout keeps that request for retry. A changed revision returns the officer to inspection with refreshed quantities. Success reloads the dashboard and receipt, with a read-only link to the current purchase. Purchasing details show the same history with line-level rejection information.

## API

Use `Authorization: Bearer <token>` and JSON under `/api/v1/procurement-inventory`.

| Method and path | Result |
| --- | --- |
| GET /goods-receipts | Confirmed receipts, total, page and limit. Use search, supplier_id, reference, date_from, date_to, rejected=true or false, page and limit (1–100, default 20). |
| GET /goods-receipts/stats | confirmed, awaiting, partial and rejected counts |
| GET /goods-receipts/purchases | Eligible orders and outstanding line counts |
| GET /goods-receipts/purchases/:id | Purchase terms, item units, progress, revision and server_time |
| GET /goods-receipts/purchases/:id/history | All confirmed receipts for the scoped purchase |
| GET /goods-receipts/:id | Receipt, inspection lines, movements and current purchase progress |
| POST /goods-receipts/confirm | 201 with confirmed receipt and purchase status at confirmation, also on replay |
| GET /purchases/options | Existing supplier filter and warehouse options |
| GET /purchases/:id | Existing purchase details with current accepted and outstanding quantities |

Example request. Replace IDs, timestamp and revision with those returned by the eligible detail endpoint and generate a fresh UUID per submission. Quantities must be plain decimal strings. Omitted rejected quantity defaults to zero.

```json
{
  "purchase_id": 4,
  "received_at": "2026-12-26T04:30:00.000Z",
  "confirmation_request_id": "17674a86-063a-400b-a82e-98370d450a16",
  "revision": "c0dec0dec0dec0dec0dec0dec0dec0dec0dec0dec0dec0dec0dec0dec0dec0de",
  "items": [{"purchase_item_id": 7, "delivered_quantity": "1000.00",
    "rejected_quantity": "100.00", "rejection_reason": "DAMAGED_PACKAGING",
    "rejection_note": "Torn outer bag"}]
}
```

Example response excerpt for a single-line purchase.

```json
{"success":true,"data":{"goods_receipt_id":1,"receipt_reference":"GRN-2026-000001",
 "status":"CONFIRMED","purchase_id":4,"purchase_status":"PARTIALLY_RECEIVED",
 "purchase_progress":{"completed_lines":0,"total_lines":1},"movements":["123"],
 "items":[{"purchase_item_id":7,"delivered_quantity":"1000.00","accepted_quantity":"900.00",
 "rejected_quantity":"100.00","rejection_reason":"DAMAGED_PACKAGING","rejection_note":"Torn outer bag"}]}}
```

GET success uses 200. Error bodies contain `success: false`, message and optional code/errors. Expect 400 for invalid fields, dates or quantities, 401 for JWT failure, 403 for denied access, 404 for missing scoped records, 409 for changed progress, ineligibility, key reuse or overflow, and 503 for unavailable schema or warehouse. `GRN_CHANGED` and `GRN_UNAVAILABLE` include `errors.current`. Preserve the exact request after an uncertain response. GET details reflect current purchase progress. Replays return the original snapshot.

## Business rules

- Allow only consistent ORDERED and PARTIALLY_RECEIVED purchases with valid outstanding lines. Skip legacy statuses, other warehouses and orders with unconfirmed reserved quantities. Later supplier, item mapping and quotation changes do not invalidate an order.
- The purchase form defaults to the Colombo business date and allows future dates. There is no separate planned date. The earliest receiving day is `purchase_date`. The UI uses server time when inspection opens. The API accepts canonical UTC ISO timestamps with milliseconds up to the transaction time.
- Calculate in integer hundredths and PostgreSQL numeric. Outstanding equals ordered minus prior confirmed accepted. Accepted equals delivered minus rejected. Remaining equals outstanding minus accepted. Any physical excess must be rejected. Pricing quantity and money never enter inventory math. A delivery must have a positive line. Zero lines create no records.
- Reasons are DAMAGED_GOODS, DAMAGED_PACKAGING, EXPIRED, INCORRECT_ITEM, QUALITY_ISSUE, EXCESS and OTHER. OTHER requires a nonblank note. Notes are limited to 500 characters. Zero rejection clears reason and note.
- An order stays `ORDERED` until the first acceptance. Partial fulfillment sets `PARTIALLY_RECEIVED` and completion of every line sets `RECEIVED`. A rejection-only receipt preserves prior progress and records the header and rejections without changing stock or creating a movement. Any receipt blocks purchase cancellation.
- Each positive accepted line produces a positive PURCHASE_RECEIPT movement with reference type GOODS_RECEIPT, receipt ID, WH-01 and the confirming officer. Only WH-01 balances increment. Historical quotes, pricing quantities, totals, thresholds, opening balances and other locations remain unchanged.

## Automated testing

Cover authorization, migration checks, partial and rejected deliveries, excess quantities, lost responses, concurrent cancellation and rollback. Verify that receiving 500 g priced per 100 g adds 500 g to stock. Rollback tests inject failures at the header, accepted lines, rejections, balance, movement, status, audit and confirmation result. Expected database errors may appear in server logs.

To reproduce from backend, provision three separate empty loopback databases with TLS. Set `GRN_TEST_DATABASE_URL` to a local URL such as `postgresql://tester@127.0.0.1:5432/grn_receiving_test`, `PURCHASE_TEST_DATABASE_URL` to a fresh `purchase_receiving_test` and `SUPPLIER_ITEMS_TEST_DATABASE_URL` to a fresh `supplier_items_receiving_test`. Run `node --test src/modules/procurement-inventory/tests/*.test.js`. Use new databases for reruns. GRN database cases skip without their explicit URL. The GRN guard checks the URL, database name, actual server address and empty public schema. Never point test commands at shared Neon. The separate authentication script writes login audit events and needs isolated auth fixtures and an explicit local DATABASE_URL.

From `frontend`, run `node --test tests/*.test.mjs`, `npm run build`, `node tests/item-master.browser.mjs` and `npm run lint`. Set `TEST_WINDOW_SIZE` to `390,844` for a narrow viewport. The browser suite uses a temporary profile and mocked requests. Use the isolated database suite to verify persistence.

## Cross-module integration

Confirmation reads the shared catalog, user assignments and purchase records. It increments only the resolved warehouse balances. Coordinate lock ordering, relative updates and movement-type filters with other stock writers. POS uses location-scoped relative updates and a guarded decrement. Its integer availability projection can round fractional quantities. Bakery, Distribution and the M01 Overview use demonstration inventory that does not automatically reflect PostgreSQL changes.

## Manual acceptance test

1. Use an approved isolated database containing the shared schema, pricing migrations and new GRN migration. Sign in with an active procurement assignment at WH-01. Record starting balances, thresholds, purchase terms, movements and branch balances.
2. Place a dedicated order dated today for 500 g at LKR 250 per 100 g. Verify LKR 1,250. Open Goods Receiving, search for it, choose Inspect delivery, try Receive All Outstanding and return from review. Cancel and verify the discard warning and absence of writes.
3. Reopen and reject all 500 g as damaged. Confirm the warning and read-only reference. Expect ORDERED, 500 g outstanding, no balance change, no movement and no purchase cancellation.
4. Deliver 300 g and reject 25 g. Confirm 275 g accepted, 225 g outstanding, PARTIALLY_RECEIVED, one positive movement, the correct officer and one audit event. Check the earlier rejection in Purchasing.
5. Open the same order in two sessions. In one, try 230 g without rejection, then reject 5 g as excess. Confirm and check RECEIVED, 500 g cumulative increase and unchanged prices. The other session must conflict when submitting its stale form.
6. On a second test order, simulate a lost response and retry the same request. Verify the same GRN reference and one set of writes. Change the payload with the same key and expect 409. Check dashboard filters, current purchase history, unchanged branch balances and inaccessible unauthorized routes.

## Limitations

- The UI records inspection opening time and does not support backdating. Early deliveries against future purchase dates require a business rule change.
- The open form retains retry state after a network error. If the result is uncertain after leaving the form, check receipt history before submitting again.
- The picker loads all eligible orders. Purchase history loads all confirmed receipts for one order. High-volume performance remains unverified.
- The legacy HTTP script starts with the unversioned `/api/auth/login` route. The application mounts `/api/v1`. Known lint issues include POS pages, duplicate navigation keys and an unused browser fixture binding.
- The workflow excludes persistent drafts, receipt edits, deletions, reversals, supplier returns, early closure, invoicing, payments, email, PDF, batch and expiry tracking, and branch distribution changes.

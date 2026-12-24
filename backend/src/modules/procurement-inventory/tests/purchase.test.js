import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import jwt from "jsonwebtoken";
import { startTestApi } from "./testApi.js";
import { validatePurchase, validatePurchaseQuery } from "../validators/purchaseValidator.js";

const databaseUrl = process.env.PURCHASE_TEST_DATABASE_URL;
const integration = (name, run) => test(name, { skip: !databaseUrl }, run);
const secret = "isolated-purchase-suite-fixture";
const line = (item_id = 1, quantity = "1.01", unit_cost = "0.50") => ({ item_id, quantity, unit_cost });
const input = (add = {}) => ({ supplier_id: 1, purchase_date: "2026-12-12", status: "DRAFT", items: [line()], ...add });
const draftInput = (revision, add = {}) => {
  const body = input(add);
  delete body.status;
  return { ...body, revision };
};
let api;

before(async () => {
  if (databaseUrl) {
    const url = new URL(databaseUrl);
    assert.match(url.protocol, /^postgres(?:ql)?:$/);
    assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
    assert.match(url.pathname, /^\/purchase_(?:[a-z0-9]+_)*test$/);
    assert.ok(["", "?sslmode=disable"].includes(url.search), "Use a local PostgreSQL connection without routing options.");
  }
  process.env.JWT_SECRET = secret;
  api = await startTestApi(databaseUrl);
  if (databaseUrl) {
    const { rows } = await api.pool.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
    assert.equal(rows.length, 0, "Use an empty, dedicated local purchase test database.");
    for (const path of ["../../../../../database/schema.sql", "./purchaseFixture.sql"]) {
      await api.pool.query(await readFile(new URL(path, import.meta.url), "utf8"));
    }
    const before = (await api.pool.query("SELECT * FROM purchase_items")).rows;
    const migration = new URL("../../../../../database/migrations/20261223_add_purchase_pricing_quantity.sql", import.meta.url);
    await api.pool.query(await readFile(migration, "utf8"));
    assert.deepEqual((await api.pool.query("SELECT * FROM purchase_items")).rows,
      before.map((row) => ({ ...row, pricing_quantity: "1.00" })));
  }
});

after(async () => { await api?.close(); });

function request(path = "", method = "GET", body, { actor = 8, headers = {} } = {}) {
  const auth = actor === null ? {} : { Authorization: `Bearer ${jwt.sign({ user_id: actor }, secret, { expiresIn: "15m" })}` };
  return api.request(`/purchases${path}`, method, body, { ...auth, ...headers });
}

async function good(promise, status = 200) {
  const result = await promise;
  assert.equal(result.status, status, JSON.stringify(result.body));
  return result.body.data;
}

async function bad(promise, status, code) {
  const result = await promise;
  assert.equal(result.status, status, JSON.stringify(result.body));
  if (code) assert.equal(result.body.code, code);
  return result.body;
}

const create = (fields) => good(request("", "POST", input(fields)), 201);

test("validates calendar dates, status, IDs, decimal inputs, duplicates, and protected fields", () => {
  const cases = [
    [{ supplier_id: -1 }, "supplier_id"], [{ supplier_id: 2147483648 }, "supplier_id"],
    [{ status: "RECEIVED" }, "status"], [{ purchase_date: "2026-02-29" }, "purchase_date"],
    [{ purchase_date: "0000-01-01" }, "purchase_date"], [{ items: [] }, "items"],
    [{ items: [line(0)] }, "items.0.item_id"], [{ items: [line(), line("1")] }, "items.1.item_id"],
    [{ items: [line(1, "0")] }, "items.0.quantity"], [{ items: [line(1, "1e2")] }, "items.0.quantity"],
    [{ items: [line(1, "1.001")] }, "items.0.quantity"], [{ items: [line(1, Infinity)] }, "items.0.quantity"],
    [{ items: [line(1, "1", NaN)] }, "items.0.unit_cost"], [{ items: [line(1, "1", "-0.01")] }, "items.0.unit_cost"],
    [{ items: [line(1, "1", "1000000000000")] }, "items.0.unit_cost"],
    [{ total_amount: 1 }, "total_amount"], [{ items: [{ ...line(), line_total: 1 }] }, "items.0.line_total"],
    [{ recorded_by: 9 }, "recorded_by"], [{ warehouse_location_id: 55 }, "warehouse_location_id"],
    [{ reference_no: "CUSTOM" }, "reference_no"],
  ];
  for (const [fields, field] of cases) {
    assert.throws(() => validatePurchase(input(fields), { create: true }), (error) => Boolean(error.errors[field]), field);
  }
  assert.equal(validatePurchase(input({ purchase_date: "2028-02-29", items: [line(1, "0.01", "0")] }), { create: true }).items[0].unit_cost, "0");
});

test("validates pagination, date filters, and the supported query surface", () => {
  for (const query of [
    { limit: "101" }, { page: "0" }, { status: "ANY" }, { search: ["x", "y"] },
    { search: "\0" }, { supplier_id: "-1" }, { sort: "reference_no" },
    { date_from: "2026-12-12", date_to: "2026-12-10" },
  ]) assert.throws(() => validatePurchaseQuery(query), { code: "PURCHASE_VALIDATION" });
});

test("requires an authenticated JWT before using the database", async () => {
  await bad(request("/stats", "GET", undefined, { actor: null }), 401);
  await bad(request("", "POST", input(), { headers: { Authorization: "Bearer invalid-token" } }), 401);
  const expired = jwt.sign({ user_id: 8 }, secret, { expiresIn: -1 });
  await bad(request("/stats", "GET", undefined, { headers: { Authorization: `Bearer ${expired}` } }), 401);
});

integration("enforces the verified role, feature and Central Warehouse against location spoofing", async () => {
  for (const actor of [9, 11, 12, 99]) {
    await bad(request("/options", "GET", undefined, { actor, headers: { "x-location-id": "55" } }), 403);
  }
  const options = await good(request("/options"));
  assert.equal(options.warehouse.location_id, 42);
  assert.equal(options.warehouse.location_name, "Central Warehouse");
  assert.equal(options.suppliers.length, 3);
  assert.equal((await good(request("/options", "GET", undefined, { actor: 10 }))).warehouse.location_id, 42);
  await api.pool.query("UPDATE location_features SET is_enabled = false WHERE location_id = 42");
  try { await bad(request("/stats"), 403); }
  finally { await api.pool.query("UPDATE location_features SET is_enabled = true WHERE location_id = 42"); }
  await api.pool.query("UPDATE locations SET is_active = false WHERE location_id = 42");
  try { await bad(request("/stats"), 503, "PURCHASE_WAREHOUSE_UNAVAILABLE"); }
  finally { await api.pool.query("UPDATE locations SET is_active = true WHERE location_id = 42"); }
});

integration("checks eligibility in list and write paths and returns specific field errors", async () => {
  const items = await good(request("/suppliers/1/items"));
  assert.deepEqual(items.map(({ item_id }) => item_id), [1, 2]);
  assert.equal(items[0].unit, "kg");
  assert.equal(items[0].item_description, "25 kg bags");
  assert.deepEqual((await good(request("/suppliers/2/items"))).map(({ item_id }) => item_id), [2]);
  await bad(request("/suppliers/99/items"), 404);
  await bad(request("/suppliers/3/items"), 409, "PURCHASE_SUPPLIER_INACTIVE");
  await bad(request("", "POST", input({ supplier_id: 99 })), 404);
  await bad(request("", "POST", input({ supplier_id: 3 })), 409, "PURCHASE_SUPPLIER_INACTIVE");
  for (const [id, message] of [
    [99, /does not exist/], [3, /inactive/], [4, /mapping/], [5, /mapping/], [6, /unavailable/], [7, /unavailable/],
  ]) {
    const body = await bad(request("", "POST", input({ items: [line(id)] })), 409, "PURCHASE_ITEM_UNAVAILABLE");
    assert.match(body.errors["items.0.item_id"], message);
  }
  await bad(request("", "POST", input({ items: [line(1, "1000000", "1000000")] })), 400, "PURCHASE_VALIDATION");
  for (const fields of [{ recorded_by: 9 }, { warehouse_location_id: 55 }, { total_amount: "1" }]) {
    await bad(request("", "POST", input(fields)), 400, "PURCHASE_VALIDATION");
  }
});

integration("persists drafts and direct orders, edits drafts, and places stored drafts with their original line IDs", async () => {
  const draft = await create({ items: [line(), line(2, "2.10", "3.03")] });
  assert.equal(draft.status, "DRAFT");
  assert.match(draft.reference_no, /^PO-\d{4}-\d{6,}$/);
  assert.equal(draft.recorded_by, 8);
  assert.equal(draft.warehouse_location_id, 42);
  assert.deepEqual(draft.items.map((item) => item.line_total), ["0.51", "6.36"]);
  assert.equal(draft.total_amount, "6.87");
  assert.equal(draft.total_items, 2);
  assert.deepEqual(await good(request(`/${draft.purchase_id}`)), draft);
  const path = `/${draft.purchase_id}`;
  const edited = await good(request(path, "PUT", draftInput(draft.revision, {
    supplier_id: 2, purchase_date: "2026-12-13", items: [line(2, "2", "0")],
  }), { actor: 10 }));
  assert.equal(edited.status, "DRAFT");
  assert.equal(edited.reference_no, draft.reference_no);
  assert.equal(edited.recorded_by, draft.recorded_by);
  assert.equal(edited.created_at, draft.created_at);
  assert.equal(edited.total_amount, "0.00");
  assert.equal(edited.supplier_name, "Bottling Supply");
  assert.notEqual(edited.revision, draft.revision);
  const placed = await good(request(path + "/order", "PATCH", { revision: edited.revision }));
  assert.equal(placed.status, "ORDERED");
  assert.equal(placed.items[0].purchase_item_id, edited.items[0].purchase_item_id);
  assert.equal(placed.capabilities.edit, false);
  await bad(request(path, "PUT", draftInput(edited.revision)), 409, "PURCHASE_STATE_CONFLICT");
  const ordered = await create({ status: "ORDERED" });
  assert.equal(ordered.status, "ORDERED");
  const audit = await api.pool.query("SELECT action, user_id, old_values_json, new_values_json FROM audit_logs WHERE entity_id=$1 ORDER BY audit_id", [draft.purchase_id]);
  assert.deepEqual(audit.rows.map((row) => row.action), ["PURCHASE_CREATED", "PURCHASE_EDITED", "PURCHASE_ORDERED"]);
  assert.equal(audit.rows[1].user_id, 10);
  assert.equal(audit.rows[1].old_values_json.supplier_id, 1);
  assert.equal(audit.rows[1].new_values_json.supplier_id, 2);
});

integration("filters, searches, paginates, and counts only the authorized warehouse", async () => {
  await bad(request("/3"), 404, "PURCHASE_NOT_FOUND");
  const all = await good(request("?limit=100"));
  assert.equal(all.purchases.length, all.total);
  assert.ok(all.purchases.every(({ warehouse_location_id }) => warehouse_location_id === 42));
  const bySupplier = await good(request("?supplier_id=2"));
  assert.ok(bySupplier.purchases.length > 0 && bySupplier.purchases.every(({ supplier_id }) => supplier_id === 2));
  const byStatus = await good(request("?status=ORDERED"));
  assert.ok(byStatus.purchases.length > 0 && byStatus.purchases.every(({ status }) => status === "ORDERED"));
  const byDate = await good(request("?date_from=2026-10-15&date_to=2026-10-15"));
  assert.deepEqual(byDate.purchases.map(({ reference_no }) => reference_no), ["PUR-2026-001"]);
  assert.equal(byDate.purchases[0].status, "Completed");
  assert.equal(byDate.purchases[0].delivery_progress.inconsistent, true);
  assert.equal(byDate.purchases[0].total_lines, 0);
  assert.equal(byDate.purchases[0].total_amount, "0");
  assert.equal(byDate.purchases[0].capabilities.cancel, false);
  const pendingLegacy = await good(request("/2"));
  assert.equal(pendingLegacy.status, "Pending");
  assert.equal(pendingLegacy.delivery_progress.inconsistent, true);
  assert.deepEqual(pendingLegacy.items, []);
  for (const search of ["pur-2026-002", "bottling supply"]) {
    const result = await good(request(`?search=${encodeURIComponent(search)}`));
    assert.ok(result.purchases.some(({ reference_no }) => reference_no === "PUR-2026-002"));
  }
  const first = await good(request("?limit=1&page=1"));
  const second = await good(request("?limit=1&page=2"));
  assert.equal(first.total, all.total);
  assert.equal(first.purchases[0].purchase_id, all.purchases[0].purchase_id);
  assert.equal(second.purchases[0].purchase_id, all.purchases[1].purchase_id);
  assert.deepEqual((await good(request("?limit=1&page=100"))).purchases, []);
  const stats = await good(request("/stats"));
  assert.equal(stats.total_purchases, all.total);
  assert.equal(stats.pending_deliveries, byStatus.total);
  assert.equal(stats.fully_received, 0);
});

integration("places revised draft fields atomically and retains the draft when validation fails", async () => {
  const draft = await create();
  const path = `/${draft.purchase_id}`;
  await bad(request(path + "/order", "PATCH", draftInput(draft.revision, { supplier_id: 2 })), 409, "PURCHASE_ITEM_UNAVAILABLE");
  assert.deepEqual(await good(request(path)), draft);
  const ordered = await good(request(path + "/order", "PATCH", draftInput(draft.revision, {
    supplier_id: 2, items: [line(2, "1.25", "10.00")],
  })));
  assert.equal(ordered.status, "ORDERED");
  assert.equal(ordered.reference_no, draft.reference_no);
  assert.equal(ordered.supplier_id, 2);
  assert.equal(ordered.total_amount, "12.50");
});

async function receipt(purchase, status, reference) {
  const { rows } = await api.pool.query(`
    INSERT INTO goods_receipts
      (purchase_id, warehouse_location_id, received_by, confirmed_by, receipt_reference, received_at, confirmed_at, status)
    VALUES ($1, 42, 8, CASE WHEN $2 = 'CONFIRMED' THEN 8 END, $3, now(),
      CASE WHEN $2 = 'CONFIRMED' THEN now() END, $2) RETURNING goods_receipt_id
  `, [purchase.purchase_id, status, reference]);
  return rows[0].goods_receipt_id;
}

integration("soft-cancels drafts and eligible orders and rejects dependencies or terminal states", async () => {
  for (const status of ["DRAFT", "ORDERED"]) {
    const purchase = await create({ status });
    const path = `/${purchase.purchase_id}`;
    const cancelled = await good(request(path + "/cancel", "PATCH"));
    assert.equal(cancelled.status, "CANCELLED");
    assert.deepEqual(cancelled.items, purchase.items);
    await bad(request(path + "/cancel", "PATCH"), 409, "PURCHASE_STATE_CONFLICT");
  }
  const receiving = await create({ status: "ORDERED" });
  await receipt(receiving, "PENDING", "PENDING-CANCEL-GUARD");
  await bad(request(`/${receiving.purchase_id}/cancel`, "PATCH"), 409, "PURCHASE_HAS_DEPENDENCIES");
  const draft = await create();
  await receipt(draft, "PENDING", "PENDING-DRAFT-GUARD");
  for (const [suffix, method, body] of [
    ["", "PUT", draftInput(draft.revision)], ["/order", "PATCH", { revision: draft.revision }], ["/cancel", "PATCH"],
  ]) await bad(request(`/${draft.purchase_id}${suffix}`, method, body), 409, "PURCHASE_HAS_DEPENDENCIES");
  const invoiced = await create({ status: "ORDERED" });
  await api.pool.query(`
    INSERT INTO supplier_invoices (supplier_id, purchase_id, invoice_number, invoice_date, invoice_total, status)
    VALUES (1, $1, 'TEST-INV', '2026-12-12', 1, 'PENDING')
  `, [invoiced.purchase_id]);
  await bad(request(`/${invoiced.purchase_id}/cancel`, "PATCH"), 409, "PURCHASE_HAS_DEPENDENCIES");
  await api.pool.query("UPDATE purchases SET status = 'RECEIVED' WHERE purchase_id = $1", [invoiced.purchase_id]);
  await bad(request(`/${invoiced.purchase_id}`, "PUT", draftInput(draft.revision)), 409, "PURCHASE_STATE_CONFLICT");
  await bad(request(`/${invoiced.purchase_id}/cancel`, "PATCH"), 409, "PURCHASE_STATE_CONFLICT");
});

integration("rolls back an inserted header and its audit when a line write fails", async () => {
  const before = await good(request("/stats"));
  await api.pool.query("ALTER TABLE purchase_items ADD CONSTRAINT reject_test_line CHECK (quantity <> 777) NOT VALID");
  try {
    const error = await bad(request("", "POST", input({ items: [line(1, "777")] })), 500);
    assert.doesNotMatch(error.message, /reject_test_line/);
    assert.deepEqual(await good(request("/stats")), before);
    assert.equal((await api.pool.query("SELECT count(*)::int AS count FROM audit_logs WHERE new_values_json::text LIKE '%777.00%'")).rows[0].count, 0);
  } finally {
    await api.pool.query("ALTER TABLE purchase_items DROP CONSTRAINT reject_test_line");
  }
});

integration("rolls back the header and lines if writing the audit record fails", async () => {
  const before = await good(request("/stats"));
  const { rows: [{ count }] } = await api.pool.query("SELECT count(*)::int AS count FROM purchase_items");
  await api.pool.query("ALTER TABLE audit_logs ADD CONSTRAINT reject_purchase_audit CHECK (action <> 'PURCHASE_CREATED') NOT VALID");
  try {
    await bad(request("", "POST", input()), 500);
    assert.deepEqual(await good(request("/stats")), before);
    assert.equal((await api.pool.query("SELECT count(*)::int AS count FROM purchase_items")).rows[0].count, count);
  } finally {
    await api.pool.query("ALTER TABLE audit_logs DROP CONSTRAINT reject_purchase_audit");
  }
});

integration("allocates unique references and serializes competing edits, placements, and cancellations", async () => {
  const batch = await Promise.all(Array.from({ length: 8 }, () => create()));
  assert.equal(new Set(batch.map(({ reference_no }) => reference_no)).size, batch.length);
  const [draft, order, cancel] = batch;
  const results = await Promise.all(["2", "3"].map((qty) =>
    request(`/${draft.purchase_id}`, "PUT", draftInput(draft.revision, { items: [line(1, qty)] }))));
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409]);
  assert.equal(results.find(({ status }) => status === 409).body.code, "PURCHASE_REVISION_CONFLICT");
  const placed = await Promise.all([1, 2].map(() => request(`/${order.purchase_id}/order`, "PATCH", { revision: order.revision })));
  assert.deepEqual(placed.map(({ status }) => status).sort(), [200, 409]);
  const cancelled = await Promise.all([1, 2].map(() => request(`/${cancel.purchase_id}/cancel`, "PATCH")));
  assert.deepEqual(cancelled.map(({ status }) => status).sort(), [200, 409]);
});

integration("waits for concurrent eligibility changes and keeps ordered history readable", async () => {
  const historical = await create({ status: "ORDERED" });
  for (const sql of [
    "UPDATE suppliers SET is_active = false WHERE supplier_id = 1",
    "UPDATE items SET is_active = false WHERE item_id = 1",
    "UPDATE supplier_items SET is_active = false WHERE supplier_id = 1 AND item_id = 1",
  ]) {
    const draft = await create();
    const client = await api.pool.connect();
    try {
      await client.query("BEGIN");
      const { rows: [{ pid }] } = await client.query("SELECT pg_backend_pid() AS pid");
      await client.query(sql);
      let finished = false;
      const result = request(`/${draft.purchase_id}/order`, "PATCH", { revision: draft.revision })
        .finally(() => { finished = true; });
      let lockWaiting = false;
      for (let attempt = 0; attempt < 80 && !lockWaiting && !finished; attempt += 1) {
        const { rows } = await api.pool.query(`
          SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
            AND $1::int = ANY(pg_blocking_pids(pid))
        `, [pid]);
        lockWaiting = rows.length > 0;
        if (!lockWaiting) await delay(10);
      }
      assert.equal(lockWaiting, true, "Order waited on an eligibility lock.");
      await client.query("COMMIT");
      await bad(result, 409, sql.includes("UPDATE suppliers") ? "PURCHASE_SUPPLIER_INACTIVE" : "PURCHASE_ITEM_UNAVAILABLE");
      const detail = await good(request(`/${historical.purchase_id}`));
      assert.deepEqual(detail.items, historical.items);
    } finally {
      await client.query("ROLLBACK");
      client.release();
      await api.pool.query(sql.replace("= false", "= true"));
    }
  }
});

integration("reports confirmed progress and unconfirmed capacity per item and keeps inventory untouched", async () => {
  const purchase = await create({ status: "ORDERED", items: [line(1, "5"), line(2, "2")] });
  const [flour, water] = purchase.items;
  const confirmed = await receipt(purchase, "CONFIRMED", "TEST-GRN-CONFIRMED");
  const pending = await receipt(purchase, "PENDING", "TEST-GRN-PENDING");
  await api.pool.query(`
    INSERT INTO goods_receipt_items (goods_receipt_id, purchase_item_id, received_quantity)
    VALUES ($1, $3, 5), ($1, $4, 1), ($2, $4, 1)
  `, [confirmed, pending, flour.purchase_item_id, water.purchase_item_id]);
  await api.pool.query("UPDATE purchases SET status = 'PARTIALLY_RECEIVED' WHERE purchase_id = $1", [purchase.purchase_id]);
  const path = `/${purchase.purchase_id}`;
  const detail = await good(request(path));
  assert.deepEqual(detail.delivery_progress, { completed_lines: 1, total_lines: 2, fully_received: false, inconsistent: false });
  assert.deepEqual(detail.items.map((item) => [item.confirmed_received_quantity, item.remaining_quantity,
    item.unconfirmed_received_quantity, item.receipt_capacity_remaining, item.fully_received]), [
    ["5.00", "0.00", "0", "0.00", true], ["1.00", "1.00", "1.00", "0.00", false],
  ]);
  await bad(request(path + "/cancel", "PATCH"), 409, "PURCHASE_STATE_CONFLICT");
  await assert.rejects(api.pool.query(
    "INSERT INTO goods_receipt_items (goods_receipt_id, purchase_item_id, received_quantity) VALUES ($1, $2, 0.01)",
    [pending, water.purchase_item_id],
  ), /Total received exceeds ordered quantity/);
  const { getReceivablePurchase } = await import("../services/purchaseService.js");
  const client = await api.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT 1 FROM purchases WHERE purchase_id = $1 FOR UPDATE", [purchase.purchase_id]);
    assert.deepEqual(await getReceivablePurchase(42, purchase.purchase_id, client), detail);
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
  await api.pool.query("UPDATE goods_receipts SET status = 'CONFIRMED', confirmed_at = now(), confirmed_by = 8 WHERE goods_receipt_id = $1", [pending]);
  assert.equal((await good(request(path))).delivery_progress.inconsistent, true);
  await api.pool.query("UPDATE purchases SET status = 'RECEIVED' WHERE purchase_id = $1", [purchase.purchase_id]);
  assert.equal((await good(request(path))).delivery_progress.fully_received, true);
  assert.deepEqual((await api.pool.query("SELECT quantity_on_hand FROM stock_balances")).rows, [{ quantity_on_hand: "100.00" }]);
  assert.equal((await api.pool.query("SELECT count(*)::int AS count FROM stock_movements")).rows[0].count, 0);
  assert.deepEqual((await api.pool.query("SELECT minimum_quantity FROM stock_thresholds")).rows, [{ minimum_quantity: "10.00" }]);
});

integration("reports receipt-header inconsistencies even before receipt lines exist", async () => {
  const purchase = await create({ status: "ORDERED" });
  const receiptId = await receipt(purchase, "CONFIRMED", "TEST-EMPTY-CONFIRMED");
  const detail = await good(request(`/${purchase.purchase_id}`));
  assert.equal(detail.delivery_progress.inconsistent, true);
  assert.equal(detail.delivery_progress.completed_lines, 0);
  await api.pool.query("UPDATE goods_receipts SET status = 'PENDING', confirmed_at = NULL, confirmed_by = NULL, warehouse_location_id = 55 WHERE goods_receipt_id = $1", [receiptId]);
  const wrongWarehouse = await good(request(`/${purchase.purchase_id}`));
  assert.equal(wrongWarehouse.delivery_progress.inconsistent, true);
  assert.equal(wrongWarehouse.items[0].remaining_quantity, purchase.items[0].quantity);
  const listing = await good(request(`?search=${purchase.reference_no}`));
  assert.equal(listing.purchases[0].delivery_progress.inconsistent, true);
});

function supplierWrite(path, method, body, actor = 8) {
  return api.request(path, method, body, {
    Authorization: `Bearer ${jwt.sign({ user_id: actor }, secret, { expiresIn: "15m" })}`,
  });
}

integration("supplier price writes require warehouse access and validate monetary precision", async () => {
  const body = (unit_cost) => ({ supplier_name: "Price validation", supplied_items: [{ item_id: 1, unit_cost }] });
  await bad(api.request("/suppliers", "POST", body(0)), 401);
  await bad(supplierWrite("/suppliers", "POST", body(0), 9), 403);
  for (const value of [-1, "1.001", "1000000000000", "", "NaN", "Infinity", "1e2", true, [], {}]) {
    const result = await bad(supplierWrite("/suppliers", "POST", body(value)), 400);
    assert.ok(result.errors["supplied_items.0.unit_cost"]);
  }
});

integration("priced mappings preserve omissions and row identity, audit changes and reject competing edits", async () => {
  const supplier_name = "Priced supplier";
  const initial = [{ item_id: 1, unit_cost: "265", pricing_quantity: "5" }, { item_id: 2, unit_cost: 0, pricing_quantity: "0.5" }, { item_id: 4 }];
  const { supplier_id } = await good(supplierWrite("/suppliers", "POST", { supplier_name, supplied_items: initial }), 201);
  const supplier = "/suppliers/" + supplier_id;
  const path = supplier + "/items";
  const read = () => good(api.request(path));
  const replace = (snapshot, supplied_items) => supplierWrite(path, "PUT", {
    supplied_items, supplied_items_revision: snapshot.supplied_items_revision,
  });
  const first = await read();
  assert.deepEqual(first.items.map((i) => i.unit_cost), ["265.00", "0.00", null]);
  assert.deepEqual(first.items.map((i) => i.pricing_quantity), ["5.00", "0.50", "1.00"]);
  const prices = await good(api.request("/items/1/suppliers"));
  assert.equal(prices.find((s) => s.supplier_id === supplier_id).pricing_quantity, "5.00");
  assert.equal(prices.find((s) => s.supplier_id === 1).pricing_quantity, "1.00");
  assert.equal(prices.find((s) => s.supplier_id === supplier_id).unit_cost, "265.00");
  assert.equal(prices.find((s) => s.supplier_id === 1).unit_cost, "250.00");
  const removed = await good(replace(first, [{ item_id: 2 }]));
  const restored = await good(api.request(path, "PUT", {
    supplied_items_revision: removed.supplied_items_revision, supplied_items: [{ item_id: 1 }, { item_id: 2 }, { item_id: 4 }],
  }));
  assert.deepEqual(restored.items.map((i) => i.pricing_quantity), ["5.00", "0.50", "1.00"]);
  assert.equal(restored.items[0].supplier_item_id, first.items[0].supplier_item_id);
  assert.deepEqual(restored.items.map((i) => i.unit_cost), ["265.00", "0.00", null]);
  await good(supplierWrite(supplier, "PUT", {
    supplier_name, supplied_items_revision: restored.supplied_items_revision,
    supplied_items: [{ item_id: 1 }, { item_id: 2, unit_cost: null }, { item_id: 4, unit_cost: "999999999999.99" }],
  }));
  const edited = await read();
  assert.deepEqual(edited.items.map((i) => i.unit_cost), ["265.00", null, "999999999999.99"]);
  const results = await Promise.all(["270", "280"].map((unit_cost) =>
    replace(edited, [{ item_id: 1, unit_cost }, { item_id: 2 }, { item_id: 4 }])));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const latest = await read();
  const { rows: [audit] } = await api.pool.query(
    "SELECT * FROM audit_logs WHERE action = 'SUPPLIER_ITEM_PRICE_UPDATE' AND entity_id = $1 ORDER BY audit_id DESC", [supplier_id]);
  assert.equal(audit.user_id, 8);
  assert.equal(audit.old_values_json[0].unit_cost, "265.00");
  assert.equal(audit.new_values_json[0].unit_cost, latest.items[0].unit_cost);
  await api.pool.query("ALTER TABLE audit_logs ADD CONSTRAINT reject_price CHECK (action <> 'SUPPLIER_ITEM_PRICE_UPDATE') NOT VALID");
  try {
    await bad(supplierWrite(supplier, "PUT", {
      supplier_name: "Rolled back", supplied_items_revision: latest.supplied_items_revision, supplied_items: initial,
    }), 500);
    assert.deepEqual(await read(), latest);
  } finally {
    await api.pool.query("ALTER TABLE audit_logs DROP CONSTRAINT reject_price");
  }
});

integration("registered prices are suggestions, and repricing preserves stored drafts and orders", async () => {
  const eligible = () => good(request("/suppliers/1/items"));
  const [flour, water] = await eligible();
  assert.equal(flour.unit_cost, "250.00");
  assert.equal(water.unit_cost, null);
  assert.equal((await good(request("/suppliers/2/items")))[0].unit_cost, "0.00");
  const draft = await create({ items: [line(1, "50", flour.unit_cost), line(2, "1.01", "0.50")] });
  assert.equal(draft.total_amount, "12500.51");
  const order = await create({ status: "ORDERED", items: [line(1, "2", "240"), line(2, "2", "0")] });
  assert.equal(order.total_amount, "480.00");
  assert.equal((await eligible())[0].unit_cost, "250.00");
  const path = "/suppliers/1/items";
  const { items, supplied_items_revision } = await good(api.request(path));
  await good(supplierWrite(path, "PUT", {
    supplied_items_revision,
    supplied_items: items.filter((i) => i.is_active).map((i) => i.item_id === 1 ? { ...i, unit_cost: "280", pricing_quantity: "3" } : i),
  }));
  assert.equal((await eligible())[0].unit_cost, "280.00");
  assert.equal((await eligible())[0].pricing_quantity, "3.00");
  assert.deepEqual(await good(request("/" + order.purchase_id)), order);
  assert.deepEqual(await good(request("/" + draft.purchase_id)), draft);
  const placed = await good(request("/" + draft.purchase_id + "/order", "PATCH", { revision: draft.revision }));
  assert.equal(placed.items[0].unit_cost, "250.00");
  assert.equal(placed.total_amount, draft.total_amount);
  assert.deepEqual((await api.pool.query("SELECT quantity_on_hand FROM stock_balances")).rows, [{ quantity_on_hand: "100.00" }]);
  assert.equal((await api.pool.query("SELECT * FROM stock_movements")).rowCount, 0);
});

integration("pricing quantity alone requires authorization, validation, revision and audit", async () => {
  const path = "/suppliers/2/items";
  const current = await good(api.request(path));
  const body = (pricing_quantity) => ({
    supplied_items_revision: current.supplied_items_revision,
    supplied_items: [{ item_id: 2, pricing_quantity }],
  });
  await bad(api.request(path, "PUT", body(5)), 401);
  await bad(supplierWrite(path, "PUT", body(5), 9), 403);
  for (const value of [null, 0, "-1", "0.000", "1.001", "1e2", "1000000000000", "", "NaN", "Infinity", true, []]) {
    const supplier = await bad(supplierWrite(path, "PUT", body(value)), 400);
    assert.ok(supplier.errors["supplied_items.0.pricing_quantity"]);
    const purchase = await bad(request("", "POST", input({ items: [{ ...line(), pricing_quantity: value }] })), 400);
    assert.ok(purchase.errors["items.0.pricing_quantity"]);
  }
  const responses = await Promise.all([5, 10].map((qty) => supplierWrite(path, "PUT", body(qty))));
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const saved = responses.find((r) => r.status === 200).body.data;
  assert.equal(saved.items[0].unit_cost, "0.00");
  const { rows: [audit] } = await api.pool.query(
    "SELECT * FROM audit_logs WHERE entity_id='2' AND action='SUPPLIER_ITEM_PRICE_UPDATE' ORDER BY audit_id DESC");
  assert.equal(audit.user_id, 8);
  assert.equal(audit.old_values_json[0].pricing_quantity, "1.00");
  assert.equal(audit.new_values_json[0].pricing_quantity, saved.items[0].pricing_quantity);
});

integration("PostgreSQL rounds quoted amounts once, including fractional, partial and repeating prices", async () => {
  for (const [pricing_quantity, price, quantity, expected] of [
    [1, 150, 50, "7500.00"], [1, 250, 50, "12500.00"], [5, 700, 50, "7000.00"],
    [5, 700, 12, "1680.00"], [5, 700, 1, "140.00"], [5, 650, 12, "1560.00"],
    [100, 300, 250, "750.00"], [3, 100, 3, "100.00"], [3, 100, 10, "333.33"],
    [100, "255.50", 100, "255.50"], ["0.5", 75, 2, "300.00"], [5, 0, 10, "0.00"],
    // Just below a half-cent. Plain numeric division rounds to the tie before round(..., 2).
    ["999999999999.97", "999999999999.98", "499999999999.98", "499999999999.98"],
    [2, "0.01", 1, "0.01"], [3, "0.05", "0.75", "0.01"],
  ]) {
    const saved = await create({ items: [{ ...line(1, quantity, price), pricing_quantity }] });
    assert.equal(saved.items[0].line_total, expected);
    assert.equal(saved.total_amount, expected);
  }
  await bad(request("", "POST", input({ items: [{ ...line(1, "999999999999.99", 1), pricing_quantity: "0.01" }] })), 400);
  await assert.rejects(api.pool.query("UPDATE purchase_items SET pricing_quantity=0"), { constraint: "chk_purchase_items_pricing_quantity" });
  await assert.rejects(api.pool.query("UPDATE purchase_items SET line_total=0 WHERE line_total>0"), { constraint: "chk_purchase_items_line_total" });
});

integration("draft edits retain an omitted basis and ordering preserves it independently of supplier changes", async () => {
  const path = "/suppliers/1/items";
  const quote = await good(api.request(path));
  const draft = await create({ items: [{ ...line(1, 12, 650), pricing_quantity: 5 }] });
  assert.deepEqual(await good(api.request(path)), quote);
  const changed = await good(supplierWrite(path, "PUT", {
    supplied_items_revision: quote.supplied_items_revision,
    supplied_items: quote.items.filter((i) => i.is_active).map((i) =>
      i.item_id === 1 ? { ...i, unit_cost: "700", pricing_quantity: "10" } : i),
  }));
  assert.equal(changed.items[0].pricing_quantity, "10.00");
  const id = "/" + draft.purchase_id;
  assert.deepEqual(await good(request(id)), draft);
  const updated = await good(request(id, "PUT", draftInput(draft.revision, { items: [line(1, 12, 650)] })));
  assert.equal(updated.items[0].pricing_quantity, "5.00");
  const order = await good(request(id + "/order", "PATCH", { revision: updated.revision }));
  assert.equal(order.items[0].pricing_quantity, "5.00");
  assert.equal(order.total_amount, "1560.00");
  assert.deepEqual((await api.pool.query("SELECT quantity_on_hand FROM stock_balances")).rows, [{ quantity_on_hand: "100.00" }]);
  assert.equal((await api.pool.query("SELECT * FROM stock_movements")).rowCount, 0);
});

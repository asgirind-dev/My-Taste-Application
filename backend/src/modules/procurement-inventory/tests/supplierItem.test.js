import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { after, before, test } from "node:test";
import { startTestApi } from "./testApi.js";

const databaseUrl = process.env.SUPPLIER_ITEMS_TEST_DATABASE_URL;
const schemaRoot = new URL("../../../../../database/", import.meta.url);
const assignments = (...ids) => ids.map((item_id) => ({ item_id }));
const revision = "supplied_items_revision";
let api;
let catalog;
let legacyId;
const insertMapping = "INSERT INTO supplier_items (supplier_id, item_id, item_description) VALUES ($1, $2, $3) RETURNING *";

test("combined supplier requests report field errors before using a database", async (t) => {
  const connect = t.mock.method(api.pool, "connect", () => assert.fail("Invalid payload reached the database"));
  const invalid = [
    [null, "supplied_items"], [[], "supplied_items"], [{}, "supplied_items"],
    [assignments(false), "supplied_items.0.item_id"],
    [assignments(2147483648), "supplied_items.0.item_id"],
    [assignments(1, "1"), "supplied_items.1.item_id"],
    [[{ item_id: 1, item_description: 1 }], "supplied_items.0.item_description"],
    [[{ item_id: 1, item_description: "a".repeat(501) }], "supplied_items.0.item_description"],
    [[{ item_id: 1, item_description: "a\u0000b" }], "supplied_items.0.item_description"],
  ];
  for (const [supplied_items, field] of invalid) {
    const result = await api.request("/suppliers", "POST", { supplier_name: "Test Supplier", supplied_items });
    assert.equal(result.status, 400);
    assert.ok(result.body.errors[field]);
  }
  const result = await api.request("/suppliers/1/items", "PUT", { supplied_items: [] });
  assert.equal(result.status, 400);
  assert.ok(result.body.errors[revision]);
  assert.equal(connect.mock.callCount(), 0);
});

const integration = (name, run) => test(name, { skip: !databaseUrl }, run);

before(async () => {
  if (!databaseUrl) {
    api = await startTestApi();
    return;
  }
  const url = new URL(databaseUrl);
  // Never fall back to the application URL. Require an empty, dedicated local test database.
  assert.match(url.protocol, /^postgres(?:ql)?:$/);
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(url.hostname));
  assert.match(url.pathname, /^\/supplier_items_(?:[a-z0-9]+_)*test$/);
  assert.equal(url.search, "");
  api = await startTestApi(databaseUrl);
  const { rows: [{ count }] } = await api.pool.query(
    "SELECT count(*)::integer FROM pg_tables WHERE schemaname = 'public'",
  );
  assert.equal(count, 0, "Use a fresh test database.");
  const schema = await readFile(new URL("schema.sql", schemaRoot), "utf8");
  const [base] = schema.split("CREATE TABLE public.supplier_items");
  await api.pool.query(`${base}COMMIT;`);
  const { rows } = await api.pool.query("INSERT INTO suppliers (supplier_name) VALUES ('Legacy supplier') RETURNING supplier_id");
  legacyId = rows[0].supplier_id;
  await api.pool.query(`
    INSERT INTO item_categories (category_name) VALUES ('Test');
    INSERT INTO units (unit_name, abbreviation) VALUES ('Test unit', 'tu');
  `);
  const records = await api.pool.query(`
    INSERT INTO items (category_id, unit_id, item_code, item_name, item_type, is_active) VALUES
      (1, 1, 'TEST-RAW', 'Raw', 'RAW_MATERIAL', true),
      (1, 1, 'TEST-BEV', 'Beverage', 'BEVERAGE', true),
      (1, 1, 'TEST-CLN', 'Cleaning', 'CLEANING_SUPPLY', true),
      (1, 1, 'TEST-PKG', 'Packaging', 'PACKAGING_MATERIAL', true),
      (1, 1, 'TEST-BAK', 'Bakery', 'BAKERY_PRODUCT', true),
      (1, 1, 'TEST-MEA', 'Meals', 'PREPARED_MEAL', true),
      (1, 1, 'TEST-INACTIVE', 'Inactive', 'RAW_MATERIAL', false)
    RETURNING item_id, item_code
  `);
  catalog = Object.fromEntries(records.rows.map(({ item_id, item_code }) => [item_code.slice(5), item_id]));
  const migration = await readFile(new URL("migrations/20261210_create_supplier_items.sql", schemaRoot), "utf8");
  const original = schema.replace(/^[ ]{4}(?:pricing_quantity numeric|unit_cost numeric|CONSTRAINT chk_supplier_items_(?:unit_cost|pricing_quantity)).*\r?\n/gm, "");
  assert.ok(original.includes(migration.split("BEGIN;")[1].trim()), "Canonical schema and migration must agree");
  await api.pool.query(migration);
  assert.deepEqual(await api.pool.query("SELECT 1 FROM supplier_items").then(({ rows }) => rows), []);
  const inserted = await api.pool.query(
    insertMapping,
    [legacyId, catalog.RAW, "😀".repeat(500)],
  );
  const mapping = inserted.rows[0];
  const pricing = await readFile(new URL("migrations/20261221_add_supplier_item_unit_cost.sql", schemaRoot), "utf8");
  await api.pool.query(pricing);
  await api.pool.query("UPDATE supplier_items SET unit_cost = 19.99");
  await api.pool.query("INSERT INTO supplier_items (supplier_id, item_id, is_active) VALUES ($1, $2, false)", [legacyId, catalog.BEV]);
  const quantities = await readFile(new URL("migrations/20261223_add_supplier_pricing_quantity.sql", schemaRoot), "utf8");
  await api.pool.query(quantities);
  assert.deepEqual((await api.pool.query("SELECT unit_cost, pricing_quantity FROM supplier_items ORDER BY item_id")).rows,
    [{ unit_cost: "19.99", pricing_quantity: "1.00" }, { unit_cost: null, pricing_quantity: "1.00" }]);
  await assert.rejects(api.pool.query("UPDATE supplier_items SET pricing_quantity = 0"), { constraint: "chk_supplier_items_pricing_quantity" });
  await api.pool.query("DELETE FROM supplier_items WHERE NOT is_active");
  await api.pool.query("UPDATE supplier_items SET unit_cost = null");
  assert.deepEqual((await api.pool.query("SELECT * FROM supplier_items")).rows, [{ ...mapping, unit_cost: null, pricing_quantity: "1.00" }]);
  await assert.rejects(api.pool.query("UPDATE supplier_items SET unit_cost = -0.01"), { constraint: "chk_supplier_items_unit_cost" });
  await assert.rejects(api.pool.query("UPDATE supplier_items SET unit_cost = 1000000000000"), { code: "22003" });
});

after(async () => { await api?.close(); });

async function create(name, items, fields = {}) {
  return api.request("/suppliers", "POST", { supplier_name: name, supplied_items: items, ...fields });
}

async function snapshot(id) {
  const result = await api.request(`/suppliers/${id}/items`);
  assert.equal(result.status, 200);
  return result.body.data;
}

async function replace(id, current, supplied_items) {
  return api.request(`/suppliers/${id}/items`, "PUT", { [revision]: current[revision], supplied_items });
}

async function purchasing(itemId) {
  const result = await api.request(`/items/${itemId}/suppliers`);
  assert.equal(result.status, 200);
  return result.body.data;
}

integration("migration preserves existing records and enforces identity, foreign keys, uniqueness, and description length", async () => {
  const { rows: [mapping] } = await api.pool.query("SELECT * FROM supplier_items WHERE supplier_id = $1", [legacyId]);
  assert.ok(mapping.supplier_item_id > 0);
  assert.equal((await snapshot(legacyId)).supplier.supplier_name, "Legacy supplier");
  assert.equal(mapping.is_active, true);
  assert.ok(mapping.created_at && mapping.updated_at);
  await assert.rejects(api.pool.query(insertMapping, [legacyId, catalog.RAW, null]), { code: "23505", constraint: "uq_supplier_items" });
  await assert.rejects(api.pool.query(insertMapping, [9999, catalog.RAW, null]), { code: "23503", constraint: "fk_supplier_items_supplier_id" });
  await assert.rejects(api.pool.query(insertMapping, [legacyId, 9999, null]), { code: "23503", constraint: "fk_supplier_items_item_id" });
  await assert.rejects(api.pool.query(insertMapping, [legacyId, catalog.BEV, "a".repeat(501)]), { code: "23514", constraint: "chk_supplier_items_description_length" });
  await assert.rejects(api.pool.query("DELETE FROM suppliers WHERE supplier_id = $1", [legacyId]),
    { constraint: "fk_supplier_items_supplier_id" });
  await assert.rejects(api.pool.query("DELETE FROM items WHERE item_id = $1", [catalog.RAW]),
    { constraint: "fk_supplier_items_item_id" });
  assert.equal((await api.pool.query("SELECT count(*)::int AS count FROM items")).rows[0].count, 7);
});

integration("creates suppliers with one or multiple item types and preserves legacy creation and duplicate validation", async () => {
  const single = await create("Single supplier", assignments(catalog.RAW), { contact_number: "077 123 4000" });
  assert.equal(single.status, 201);
  assert.equal(single.body.data.contact_number, "0771234000");
  assert.equal((await snapshot(single.body.data.supplier_id)).items[0].item_description, null);
  const duplicate = await create("Single supplier", assignments(catalog.BEV), { contact_number: "077-123-4000" });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.code, "SUPPLIER_DUPLICATE");

  const multiple = await create("Multiple types", [
    { item_id: catalog.BEV, item_description: "  Bottles\n  Case of 24  " },
    { item_id: catalog.CLN, item_description: "   " },
    { item_id: catalog.PKG, item_description: null },
  ]);
  assert.equal(multiple.status, 201);
  const { items } = await snapshot(multiple.body.data.supplier_id);
  assert.deepEqual(items.map(({ item_description }) => item_description), ["Bottles\n  Case of 24", null, null]);
  assert.deepEqual(items.map(({ item_type }) => item_type), ["BEVERAGE", "CLEANING_SUPPLY", "PACKAGING_MATERIAL"]);

  const legacy = await api.request("/suppliers", "POST", { supplier_name: "Legacy API supplier" });
  assert.equal(legacy.status, 201);
  const before = await snapshot(legacy.body.data.supplier_id);
  assert.deepEqual(before.items, []);
  assert.equal((await replace(legacy.body.data.supplier_id, before, [])).status, 200);
  const list = await api.request("/suppliers?include=supplied_items");
  const entry = list.body.data.find(({ supplier_id }) => supplier_id === multiple.body.data.supplier_id);
  assert.deepEqual(entry.supplied_items_summary, {
    active_count: 3, available_count: 3, item_types: ["BEVERAGE", "CLEANING_SUPPLY", "PACKAGING_MATERIAL"],
  });
});

integration("rejects missing, inactive, excluded, and duplicate item IDs without creating suppliers", async () => {
  const invalid = [9999, catalog.INACTIVE, catalog.BAK, catalog.MEA];
  for (const id of invalid) {
    const result = await create("Invalid assignment", assignments(catalog.BEV, id));
    assert.equal(result.status, 400);
    assert.ok(result.body.errors["supplied_items.1.item_id"]);
  }
  const duplicate = await create("Invalid assignment", assignments(catalog.BEV, String(catalog.BEV)));
  assert.equal(duplicate.status, 400);
  assert.ok(duplicate.body.errors["supplied_items.1.item_id"]);
  const { rowCount } = await api.pool.query("SELECT 1 FROM suppliers WHERE supplier_name = 'Invalid assignment'");
  assert.equal(rowCount, 0);
});

integration("combined writes roll back the supplier and all mapping changes when a database insert fails", async () => {
  await api.pool.query(`
    ALTER TABLE supplier_items ADD CONSTRAINT fixture_insert_failure
    CHECK (item_description <> 'Reject this mapping') NOT VALID
  `);
  const fail = [{ item_id: catalog.PKG, item_description: "Reject this mapping" }];
  const created = await create("Rollback create", [...assignments(catalog.RAW), ...fail]);
  assert.equal(created.status, 500);
  assert.equal(created.body.message, "Internal server error.");
  assert.equal((await api.pool.query("SELECT 1 FROM suppliers WHERE supplier_name = 'Rollback create'")).rowCount, 0);

  const before = await snapshot(legacyId);
  const result = await api.request(`/suppliers/${legacyId}`, "PUT", {
    supplier_name: "Rollback edit", supplied_items: fail, [revision]: before[revision],
  });
  assert.equal(result.status, 500);
  assert.deepEqual(await snapshot(legacyId), before);
});

integration("replaces active mappings, edits descriptions, keeps history, and reactivates the original row", async () => {
  const created = await create("Mapping lifespan", assignments(catalog.CLN));
  const id = created.body.data.supplier_id;
  const first = await snapshot(id);
  const [original] = first.items;
  const edited = await replace(id, first, [
    { item_id: catalog.CLN, item_description: "5 L containers" },
    ...assignments(catalog.RAW),
  ]);
  assert.equal(edited.status, 200);
  const byId = (result) => result.items.find((item) => item.item_id === catalog.CLN);
  const editedRow = byId(edited.body.data);
  assert.equal(editedRow.item_description, "5 L containers");
  assert.ok(editedRow.updated_at > original.updated_at);
  assert.equal(editedRow.created_at, original.created_at);

  const combined = await api.request(`/suppliers/${id}`, "PUT", {
    supplier_name: "Renamed lifespan", address: "Updated address",
    supplied_items: [{ item_id: catalog.CLN, item_description: "10 L containers" }],
    [revision]: edited.body.data[revision],
  });
  assert.equal(combined.status, 200);
  const afterEdit = await snapshot(id);
  assert.equal(afterEdit.supplier.address, "Updated address");
  assert.equal(byId(afterEdit).item_description, "10 L containers");
  assert.equal(afterEdit.items.find((item) => item.item_id === catalog.RAW).is_active, false);

  const removed = await replace(id, afterEdit, []);
  assert.equal(removed.status, 200);
  const removedRow = byId(removed.body.data);
  assert.equal(removedRow.is_active, false);
  assert.ok(removedRow.updated_at > editedRow.updated_at);
  assert.equal(removed.body.data.items.length, 2);

  const restored = await replace(id, removed.body.data, assignments(catalog.CLN));
  assert.equal(restored.status, 200);
  const restoredRow = byId(restored.body.data);
  assert.equal(restoredRow.is_active, true);
  assert.equal(restoredRow.supplier_item_id, original.supplier_item_id);
  assert.ok(restoredRow.updated_at > removedRow.updated_at);
  const noop = await replace(id, restored.body.data, assignments(catalog.CLN));
  assert.equal(noop.body.data[revision], restored.body.data[revision]);
  await api.request(`/suppliers/${id}`, "PUT", { supplier_name: "Updated by legacy API" });
  const legacyEdit = await snapshot(id);
  assert.deepEqual(legacyEdit.items, restored.body.data.items);
  assert.notEqual(legacyEdit[revision], restored.body.data[revision]);
});

integration("reverse lookup and summaries honor mapping, supplier, item, and type availability", async () => {
  const a = (await create("Heavy boxes first", assignments(catalog.PKG))).body.data.supplier_id;
  const b = (await create("Heavy boxes second", assignments(catalog.PKG))).body.data.supplier_id;
  const supplierIds = async () => (await purchasing(catalog.PKG)).map(({ supplier_id }) => supplier_id);
  assert.ok((await supplierIds()).includes(a) && (await supplierIds()).includes(b));
  await api.request(`/suppliers/${a}/deactivate`, "PATCH");
  assert.ok(!(await supplierIds()).includes(a));
  assert.equal((await snapshot(a)).items[0].is_active, true);
  await api.request(`/suppliers/${a}/activate`, "PATCH");
  assert.ok((await supplierIds()).includes(a));

  await api.request(`/items/${catalog.PKG}/deactivate`, "PATCH");
  assert.deepEqual(await supplierIds(), []);
  const unavailable = await snapshot(a);
  assert.equal(unavailable.items[0].item_is_active, false);
  const listed = (await api.request("/suppliers?include=supplied_items")).body.data;
  assert.deepEqual(listed.find((supplier) => supplier.supplier_id === a).supplied_items_summary, {
    active_count: 1, available_count: 0, item_types: [],
  });
  assert.equal((await replace(a, unavailable, assignments(catalog.PKG))).status, 200, "Allow retaining an active unavailable mapping");
  assert.equal((await replace(a, await snapshot(a), [])).status, 200);
  assert.equal((await replace(a, await snapshot(a), assignments(catalog.PKG))).status, 400);
  await api.request(`/items/${catalog.PKG}/activate`, "PATCH");
  assert.ok(!(await supplierIds()).includes(a), "Inactive mappings stay excluded");
  assert.ok((await supplierIds()).includes(b));
  await api.pool.query("UPDATE items SET item_type = 'PREPARED_MEAL' WHERE item_id = $1", [catalog.PKG]);
  assert.deepEqual(await supplierIds(), []);
  assert.equal((await snapshot(b)).items[0].item_is_eligible, false);
  assert.equal((await replace(a, await snapshot(a), assignments(catalog.PKG))).status, 400);
  assert.equal((await api.request("/items/9999/suppliers")).status, 404);
});

integration("combined edits and dedicated replacements serialize and reject stale revisions", async () => {
  const created = await create("Concurrent supplier", assignments(catalog.RAW));
  const id = created.body.data.supplier_id;
  const before = await snapshot(id);
  const [combined, mappingOnly] = await Promise.all([
    api.request(`/suppliers/${id}`, "PUT", {
      supplier_name: "Concurrent combined", supplied_items: assignments(catalog.BEV), [revision]: before[revision],
    }),
    replace(id, before, assignments(catalog.CLN)),
  ]);
  assert.deepEqual([combined.status, mappingOnly.status].sort(), [200, 409]);
  const conflict = combined.status === 409 ? combined : mappingOnly;
  assert.equal(conflict.body.code, "SUPPLIER_ITEMS_CONFLICT");
  const after = await snapshot(id);
  assert.equal(after.supplier.supplier_name, combined.status === 200 ? "Concurrent combined" : "Concurrent supplier");
  assert.deepEqual(after.items.filter((item) => item.is_active).map((item) => item.item_id),
    [combined.status === 200 ? catalog.BEV : catalog.CLN]);
  await api.request(`/suppliers/${id}`, "PUT", { supplier_name: "Concurrent legacy edit" });
  assert.equal((await replace(id, after, [])).status, 409);

  const results = await Promise.all([
    create("Concurrent duplicate", assignments(catalog.BEV), { contact_number: "0771234999" }),
    create("Concurrent duplicate", assignments(catalog.CLN), { contact_number: "077-123-4999" }),
  ]);
  assert.deepEqual(results.map((result) => result.status).sort(), [201, 409]);
});

integration("new assignments wait on Item Master edits and recheck eligibility after the lock", async () => {
  const editor = await api.pool.connect();
  let competingCreate;
  try {
    await editor.query("BEGIN");
    await editor.query("UPDATE items SET is_active = false WHERE item_id = $1", [catalog.BEV]);
    competingCreate = create("Concurrent item change", assignments(catalog.BEV));
    let waiting = false;
    for (let attempt = 0; attempt < 100 && !waiting; attempt += 1) {
      const { rowCount } = await api.pool.query(`
        SELECT 1 FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%FOR SHARE%'
      `);
      waiting = rowCount > 0;
      if (!waiting) await delay(20);
    }
    assert.ok(waiting, "The supplier transaction should wait for the Item Master row");
    await editor.query("COMMIT");
    const result = await competingCreate;
    assert.equal(result.status, 400);
    assert.ok(result.body.errors["supplied_items.0.item_id"]);
  } finally {
    await editor.query("ROLLBACK");
    editor.release();
    await competingCreate;
  }
});

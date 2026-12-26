import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { validateQuantity } from "../validators/itemValidator.js";
import { startTestApi } from "./testApi.js";

let api;
before(async () => { api = await startTestApi(); });
after(async () => { await api?.close(); });

const payload = {
  item_code: "RAW-FLR-001", item_name: "Wheat flour", category_id: 2,
  unit_id: 3, item_type: "RAW_MATERIAL", minimum_quantity: "0",
};

const item = {
  ...payload, item_id: 5, is_active: true, category: "Flour", unit: "kg",
  threshold: "0.00", minimum_quantity: "0.00", warehouse_location_id: 42,
};

const rows = (...records) => ({ rows: records });
const centralWarehouse = { location_id: 42 };
const duplicate = Object.assign(new Error("database details"), {
  code: "23505", constraint: "items_item_code_key",
});

function scriptQueries(steps) {
  const calls = [];
  async function query(sql, values = []) {
    const step = steps[calls.length];
    calls.push(sql);
    assert.ok(step, `Unexpected SQL: ${sql}`);
    const [pattern, params, result] = step;
    assert.match(sql.trim().replace(/\s+/g, " "), pattern);
    assert.deepEqual(values, params);
    if (result instanceof Error) throw result;
    return result ?? rows();
  }
  return { query, assertCompleted: () => assert.equal(calls.length, steps.length) };
}

function mockTransaction(t, steps) {
  const script = scriptQueries(steps);
  const released = t.mock.fn();
  t.mock.method(api.pool, "connect", async () => ({ query: script.query, release: released }));
  t.mock.method(api.pool, "query", () => { throw new Error("Transaction escaped its client"); });
  return (transactions = 1) => {
    script.assertCompleted();
    assert.equal(released.mock.callCount(), transactions);
  };
}

const begin = [/^BEGIN$/, []];
const commit = [/^COMMIT$/, []];
const rollback = [/^ROLLBACK$/, []];
const warehouse = [/FROM locations WHERE location_code = \$1 AND is_active/, ["WH-01"], rows(centralWarehouse)];
const category = [/FROM item_categories WHERE category_id = \$1/, [2], rows({ category_id: 2 })];
const unit = [/FROM units WHERE unit_id = \$1/, [3], rows({ unit_id: 3 })];
const insert = [/^INSERT INTO items/, [payload.item_code, payload.item_name, 2, payload.item_type, 3], rows({ item_id: 5 })];
const upsert = [/^INSERT INTO stock_thresholds .*ON CONFLICT \(location_id, item_id\) DO UPDATE/, [42, 5, "0"]];
const excludedTypes = ["BAKERY_PRODUCT", "PREPARED_MEAL"];
const itemDetails = [/stock_thresholds t ON t.item_id = i.item_id AND t.location_id = \$1 AND i.item_type <> ALL\(\$3::text\[\]\) WHERE i.item_id = \$2/, [42, 5, excludedTypes], rows(item)];
const lockItem = [/FROM items WHERE item_id = \$1 FOR UPDATE/, [5], rows(item)];
const noThreshold = { minimum_quantity: undefined };

test("item and reference reads, active-only selection, and 404s", async (t) => {
  const queries = scriptQueries([
    warehouse, [/t.location_id = \$1 AND i.item_type <> ALL.* WHERE \(NOT \$2::boolean OR i.is_active\)/, [42, false, excludedTypes], rows(item)],
    warehouse, [/t.location_id = \$1 AND i.item_type <> ALL.* WHERE \(NOT \$2::boolean OR i.is_active\)/, [42, true, excludedTypes], rows(item)],
    warehouse, itemDetails,
    warehouse, [itemDetails[0], [42, 999, excludedTypes], rows()],
    [/FROM item_categories ORDER BY/, [], rows({ category_id: 2 })],
    [/FROM units ORDER BY/, [], rows({ unit_id: 3 })],
  ]);
  t.mock.method(api.pool, "query", queries.query);

  assert.deepEqual(await api.request("/items"), { status: 200, body: { success: true, count: 1, data: [item] } });
  assert.equal((await api.request("/items?active_only=true")).body.count, 1);
  assert.equal((await api.request("/items?active_only=invalid")).status, 400);
  assert.deepEqual((await api.request("/items/5")).body.data, item);
  assert.equal((await api.request("/items/999")).status, 404);
  assert.equal((await api.request("/items/1e1")).status, 400);
  assert.equal((await api.request("/items/2147483648")).status, 400);
  assert.equal((await api.request("/categories")).body.data[0].category_id, 2);
  assert.equal((await api.request("/units")).body.data[0].unit_id, 3);
  queries.assertCompleted();
});

test("create writes the item and threshold to the same client and verified warehouse", async (t) => {
  const done = mockTransaction(t, [begin, category, unit, warehouse, insert, upsert, itemDetails, commit]);
  const result = await api.request("/items", "POST", { ...payload, item_name: " Wheat flour " });
  assert.equal(result.status, 201);
  assert.equal(result.body.data.warehouse_location_id, 42);
  assert.equal(result.body.data.threshold, "0.00");
  done();
});

test("beverage creation supports a positive threshold", async (t) => {
  const itemType = "BEVERAGE";
  const saved = { ...item, item_type: itemType, threshold: "6.50", minimum_quantity: "6.50" };
  const done = mockTransaction(t, [
    begin, category, unit, warehouse,
    [insert[0], [payload.item_code, payload.item_name, 2, itemType, 3], insert[2]],
    [upsert[0], [42, 5, "6.5"]], [itemDetails[0], itemDetails[1], rows(saved)], commit,
  ]);
  const result = await api.request("/items", "POST", { ...payload, item_type: itemType, minimum_quantity: 6.5 });
  assert.equal(result.status, 201);
  assert.deepEqual(result.body.data, saved);
  done();
});

for (const itemType of excludedTypes) {
  const excludedItem = { ...item, item_type: itemType, threshold: null, minimum_quantity: null };
  const excludedLock = [lockItem[0], lockItem[1], rows(excludedItem)];
  const excludedDetails = [itemDetails[0], itemDetails[1], rows(excludedItem)];

  test(`${itemType} creation and editing omit all threshold writes`, async (t) => {
    const done = mockTransaction(t, [
      begin, category, unit, warehouse,
      [insert[0], [payload.item_code, payload.item_name, 2, itemType, 3], insert[2]], excludedDetails, commit,
      begin, excludedLock, category, unit, warehouse,
      [/^UPDATE items SET item_code/, [payload.item_code, "Renamed item", 2, itemType, 3, 5]], excludedDetails, commit,
    ]);
    const input = { ...payload, ...noThreshold, item_type: itemType };
    const created = await api.request("/items", "POST", input);
    assert.equal(created.status, 201);
    assert.equal(created.body.data.threshold, null);
    const updated = await api.request("/items/5", "PUT", { ...input, item_name: "Renamed item" });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.data.minimum_quantity, null);
    done(2);
  });

  test(`${itemType} rejects explicit thresholds in every write route`, async (t) => {
    const done = mockTransaction(t, [begin, excludedLock, rollback]);
    for (const [path, method, body] of [
      ["/items", "POST", { ...payload, item_type: itemType }],
      ["/items/5", "PUT", { ...payload, ...noThreshold, item_type: itemType, threshold: null }],
      ["/items/5/thresholds/42", "PUT", { minimum_quantity: 0 }],
    ]) {
      const result = await api.request(path, method, body);
      assert.equal(result.status, 400);
      assert.match(result.body.message, /not applicable/);
    }
    done();
  });
}

test("legacy lookup accepts unique exact matches and rejects invalid or ambiguous input", async (t) => {
  const input = {
    ...payload, category_id: undefined, unit_id: undefined,
    category_name: " Flour ", unit_abbreviation: "KG", minimum_quantity: undefined, threshold: "0",
  };
  const legacyCategory = [/lower\(category_name\) = lower\(\$1\)/, ["Flour"], rows({ category_id: 2 })];
  const legacyUnit = [/lower\(abbreviation\) = lower\(\$1\)/, ["KG"], rows({ unit_id: 3 })];

  await t.test("matching names", async (t) => {
    const done = mockTransaction(t, [begin, legacyCategory, legacyUnit, warehouse, insert, upsert, itemDetails, commit]);
    assert.equal((await api.request("/items", "POST", input)).status, 201);
    done();
  });
  await t.test("ambiguous category", async (t) => {
    const done = mockTransaction(t, [begin, [legacyCategory[0], ["Flour"], rows({ category_id: 2 }, { category_id: 4 })], rollback]);
    assert.match((await api.request("/items", "POST", input)).body.message, /ambiguous category/);
    done();
  });
  await t.test("invalid legacy unit", async (t) => {
    const done = mockTransaction(t, [begin, legacyCategory, [legacyUnit[0], ["KG"], rows()], rollback]);
    assert.equal((await api.request("/items", "POST", input)).status, 400);
    done();
  });
});

test("rejects missing and invalid fields before connecting", async (t) => {
  const connect = t.mock.method(api.pool, "connect", () => { throw new Error("Should not connect"); });
  for (const input of [
    { item_code: "" }, { item_name: " " }, { item_name: 5 }, { item_name: "x".repeat(256) },
    { item_type: undefined }, { item_type: "INVALID" }, { category_id: 0 }, { unit_id: "1.5" },
    { minimum_quantity: -1 }, { minimum_quantity: "NaN" }, { minimum_quantity: "Infinity" },
    { minimum_quantity: "1.001" }, { minimum_quantity: "1000000000000.00" }, { minimum_quantity: null },
    { is_active: "false" },
  ]) {
    assert.equal((await api.request("/items", "POST", { ...payload, ...input })).status, 400, JSON.stringify(input));
  }
  assert.equal((await api.request("/items/5/thresholds/0", "PUT", { minimum_quantity: "3" })).status, 400);
  assert.equal(connect.mock.callCount(), 0);
  assert.equal(validateQuantity("999999999999.99"), "999999999999.99");
  assert.throws(() => validateQuantity(NaN));
  assert.throws(() => validateQuantity(Infinity));
});

test("rejects nonexistent category and unit IDs without falling back", async (t) => {
  await t.test("nonexistent category", async (t) => {
    const done = mockTransaction(t, [begin, [category[0], [100], rows()], rollback]);
    assert.equal((await api.request("/items", "POST", { ...payload, category_id: 100 })).status, 400);
    done();
  });
  await t.test("nonexistent unit", async (t) => {
    const done = mockTransaction(t, [begin, category, [unit[0], [100], rows()], rollback]);
    assert.equal((await api.request("/items", "POST", { ...payload, unit_id: 100 })).status, 400);
    done();
  });
});

test("missing or ambiguous Central Warehouse gives a clear 503", async (t) => {
  for (const records of [[], [centralWarehouse, { location_id: 43 }]]) {
    await t.test(`${records.length} matching warehouses`, async (t) => {
      const done = mockTransaction(t, [begin, category, unit, [warehouse[0], ["WH-01"], rows(...records)], rollback]);
      const result = await api.request("/items", "POST", payload);
      assert.equal(result.status, 503);
      assert.match(result.body.message, /unique active Central Warehouse/);
      done();
    });
  }
});

test("threshold failure rolls back creation and forwards a generic error to the client", async (t) => {
  t.mock.method(console, "error", () => {});
  const done = mockTransaction(t, [
    begin, category, unit, warehouse, insert,
    [upsert[0], upsert[1], new Error("private database failure")], rollback,
  ]);
  assert.deepEqual(await api.request("/items", "POST", payload), {
    status: 500, body: { success: false, message: "Internal server error." },
  });
  done();
});

const update = [/^UPDATE items SET item_code/, ["RAW-FLR-001", "Bread flour", 2, "RAW_MATERIAL", 3, 5]];

test("duplicate item codes on create and update return the existing 400 message", async (t) => {
  for (const method of ["POST", "PUT"]) {
    await t.test(method, async (t) => {
      const steps = method === "POST"
        ? [begin, category, unit, warehouse, [insert[0], insert[1], duplicate], rollback]
        : [begin, lockItem, category, unit, warehouse, [update[0], update[1], duplicate], rollback];
      const done = mockTransaction(t, steps);
      const result = method === "POST"
        ? await api.request("/items", method, payload)
        : await api.request("/items/5", method, { ...payload, item_name: "Bread flour" });
      assert.deepEqual(result, { status: 400, body: { success: false, message: "Item code already exists." } });
      done();
    });
  }
});

test("item details and threshold update atomically", async (t) => {
  const updated = { ...item, item_name: "Bread flour", threshold: "4.00", minimum_quantity: "4.00" };
  const done = mockTransaction(t, [
    begin, lockItem, category, unit, warehouse, update, [upsert[0], [42, 5, "4"]],
    [itemDetails[0], itemDetails[1], rows(updated)], commit,
  ]);
  const result = await api.request("/items/5", "PUT", { ...payload, item_name: "Bread flour", minimum_quantity: 4 });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.data, updated);
  done();
});

test("cleaning supply thresholds can be edited with item details", async (t) => {
  const itemType = "CLEANING_SUPPLY";
  const saved = { ...item, item_type: itemType, item_name: "Renamed item", threshold: "8.00", minimum_quantity: "8.00" };
  const done = mockTransaction(t, [
    begin, [lockItem[0], lockItem[1], rows({ ...item, item_type: itemType })], category, unit, warehouse,
    [update[0], [payload.item_code, saved.item_name, 2, itemType, 3, 5]], [upsert[0], [42, 5, "8"]],
    [itemDetails[0], itemDetails[1], rows(saved)], commit,
  ]);
  const result = await api.request("/items/5", "PUT", { ...payload, item_type: itemType, item_name: saved.item_name, minimum_quantity: 8 });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.data, saved);
  done();
});

test("threshold failure rolls back item detail changes", async (t) => {
  t.mock.method(console, "error", () => {});
  const done = mockTransaction(t, [
    begin, lockItem, category, unit, warehouse, update,
    [upsert[0], upsert[1], new Error("threshold write failed")], rollback,
  ]);
  assert.equal((await api.request("/items/5", "PUT", { ...payload, item_name: "Bread flour" })).status, 500);
  done();
});

test("item unit and type changes check operational history, while ordinary edits can proceed", async (t) => {
  const history = [/SELECT EXISTS .*purchase_items .*sale_items .*stock_movements .*stock_balances/, [5], rows({ has_history: true })];
  await t.test("blocks unit changes for used items", async (t) => {
    const replacement = [unit[0], [4], rows({ unit_id: 4 })];
    const done = mockTransaction(t, [begin, lockItem, category, replacement, history, rollback]);
    assert.equal((await api.request("/items/5", "PUT", { ...payload, unit_id: 4 })).status, 409);
    done();
  });
  await t.test("blocks type changes for used items", async (t) => {
    const done = mockTransaction(t, [begin, lockItem, category, unit, history, rollback]);
    assert.equal((await api.request("/items/5", "PUT", { ...payload, ...noThreshold, item_type: "BAKERY_PRODUCT" })).status, 409);
    done();
  });
  await t.test("allows ordinary updates without replacing an omitted threshold", async (t) => {
    const done = mockTransaction(t, [begin, lockItem, category, unit, warehouse, update, itemDetails, commit]);
    assert.equal((await api.request("/items/5", "PUT", { ...payload, item_name: "Bread flour", minimum_quantity: undefined })).status, 200);
    done();
  });
  await t.test("allows changing the unit of an unused item", async (t) => {
    const replacement = [unit[0], [4], rows({ unit_id: 4 })];
    const safe = [history[0], [5], rows({ has_history: false })];
    const done = mockTransaction(t, [
      begin, lockItem, category, replacement, safe, warehouse,
      [update[0], ["RAW-FLR-001", "Bread flour", 2, "RAW_MATERIAL", 4, 5]], upsert, itemDetails, commit,
    ]);
    assert.equal((await api.request("/items/5", "PUT", { ...payload, item_name: "Bread flour", unit_id: 4 })).status, 200);
    done();
  });
});

test("unused items can transition types without reactivating stale thresholds", async (t) => {
  const history = [/SELECT EXISTS .*purchase_items .*stock_balances/, [5], rows({ has_history: false })];
  const bakery = { ...item, item_type: "BAKERY_PRODUCT", minimum_quantity: null, threshold: null };
  const bakeryLock = [lockItem[0], lockItem[1], rows(bakery)];
  const toApplicable = [begin, bakeryLock, category, unit, history, warehouse];
  const outsideLocation = [/SELECT EXISTS .*FROM stock_thresholds WHERE item_id = \$1 AND location_id <> \$2/, [5, 42]];
  const input = { ...payload, item_name: "Bread flour" };

  await t.test("entering an excluded type preserves existing rows", async (t) => {
    const done = mockTransaction(t, [
      begin, lockItem, category, unit, history, warehouse,
      [update[0], [payload.item_code, bakery.item_name, 2, bakery.item_type, 3, 5]],
      [itemDetails[0], itemDetails[1], rows(bakery)], commit,
    ]);
    assert.equal((await api.request("/items/5", "PUT", { ...payload, ...noThreshold, item_type: bakery.item_type })).status, 200);
    done();
  });
  await t.test("returning to an applicable type requires an explicit threshold", async (t) => {
    const done = mockTransaction(t, [...toApplicable, rollback]);
    const result = await api.request("/items/5", "PUT", { ...input, ...noThreshold });
    assert.equal(result.status, 400);
    assert.match(result.body.message, /Enter a new Central Warehouse/);
    done();
  });
  await t.test("legacy thresholds at other locations prevent the transition", async (t) => {
    const done = mockTransaction(t, [...toApplicable, [...outsideLocation, rows({ has_thresholds: true })], rollback]);
    const result = await api.request("/items/5", "PUT", input);
    assert.equal(result.status, 409);
    assert.match(result.body.message, /legacy stock thresholds at other locations/);
    done();
  });
  await t.test("a configured zero replaces the warehouse threshold atomically", async (t) => {
    const done = mockTransaction(t, [
      ...toApplicable, [...outsideLocation, rows({ has_thresholds: false })], update, upsert, itemDetails, commit,
    ]);
    assert.equal((await api.request("/items/5", "PUT", input)).status, 200);
    done();
  });
});

test("activates and deactivates items without deleting rows", async (t) => {
  const change = /^UPDATE items SET is_active = \$2 WHERE item_id = \$1 RETURNING/;
  const queries = scriptQueries([
    [change, [5, false], rows({ ...item, is_active: false })],
    [change, [5, true], rows(item)],
    [change, [999, true], rows()],
  ]);
  t.mock.method(api.pool, "query", queries.query);
  assert.equal((await api.request("/items/5/deactivate", "PATCH")).body.data.is_active, false);
  assert.equal((await api.request("/items/5/activate", "PATCH")).body.data.is_active, true);
  assert.equal((await api.request("/items/999/activate", "PATCH")).status, 404);
  queries.assertCompleted();
});

test("lists thresholds and distinguishes an item with zero records from an unknown item", async (t) => {
  const lookup = /LEFT JOIN stock_thresholds .*i.item_type <> ALL\(\$2::text\[\]\).*WHERE i.item_id = \$1/;
  const threshold = { threshold_id: 8, item_id: 5, location_id: 42, minimum_quantity: "0.00" };
  const queries = scriptQueries([
    [lookup, [5, excludedTypes], rows(threshold)],
    [lookup, [7, excludedTypes], rows({ threshold_id: null })],
    [lookup, [999, excludedTypes], rows()],
  ]);
  t.mock.method(api.pool, "query", queries.query);
  assert.deepEqual((await api.request("/items/5/thresholds")).body.data, [threshold]);
  assert.deepEqual((await api.request("/items/7/thresholds")).body.data, []);
  assert.equal((await api.request("/items/999/thresholds")).status, 404);
  queries.assertCompleted();
});

test("location threshold PUT repeatedly uses the unique-pair UPSERT and rejects unknown locations", async (t) => {
  const location = [/FROM locations WHERE location_id = \$1/, [42], rows(centralWarehouse)];
  const saved = { threshold_id: 8, item_id: 5, location_id: 42, minimum_quantity: "0.00" };
  await t.test("repeated writes use the same threshold record", async (t) => {
    const operation = [begin, lockItem, location, [upsert[0], upsert[1], rows(saved)], commit];
    const done = mockTransaction(t, [...operation, ...operation]);
    for (let repeat = 0; repeat < 2; repeat += 1) {
      assert.deepEqual((await api.request("/items/5/thresholds/42", "PUT", { minimum_quantity: 0 })).body.data, saved);
    }
    // Two requests each check out and release a transaction client.
    done(2);
  });
  await t.test("unknown location", async (t) => {
    const done = mockTransaction(t, [begin, lockItem, [location[0], [999], rows()], rollback]);
    assert.equal((await api.request("/items/5/thresholds/999", "PUT", { minimum_quantity: 3 })).status, 404);
    done();
  });
});

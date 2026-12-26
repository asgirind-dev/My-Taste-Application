import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { filterSuppliers } from "../../../../../frontend/src/features/procurement-inventory/utils/supplierFilters.js";
import { startTestApi } from "./testApi.js";

let api;
before(async () => { api = await startTestApi(); });
after(async () => { await api?.close(); });

test("supplier routes retain their response shapes, messages, and validation", async (t) => {
  let supplier = {
    supplier_id: 7, supplier_name: "Local Bakery", contact_number: "0771234567",
    email: "orders@example.test", address: "Market Street", is_active: true,
  };

  const query = t.mock.method(api.pool, "query", async (sql, values) => {
    if (/^\s*SELECT/.test(sql)) {
      return { rows: !values || values[0] === 7 ? [supplier] : [] };
    }
    if (/^\s*INSERT/.test(sql) || sql.includes("supplier_name = $1")) {
      const [supplier_name, contact_number, email, address] = values;
      supplier = { ...supplier, supplier_name, contact_number, email, address };
      return { rows: [supplier] };
    }
    assert.match(sql, /SET is_active = \$1/);
    assert.equal(values[1], 7);
    supplier = { ...supplier, is_active: values[0] };
    return { rows: [supplier] };
  });
  const connect = t.mock.method(api.pool, "connect", async () => ({
    async query(sql, values) {
      if (sql.startsWith("BEGIN") || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
      if (sql.includes("pg_advisory_xact_lock") || sql.includes("IS DISTINCT FROM")) return { rows: [] };
      return query(sql, values);
    },
    release() {},
  }));

  const health = await api.request("/");
  assert.equal(health.status, 200);
  assert.equal(health.body.message, "Procurement & Inventory API is running");
  assert.deepEqual(await api.request("/suppliers"), {
    status: 200, body: { success: true, count: 1, data: [supplier] },
  });
  assert.deepEqual(await api.request("/suppliers/7"), {
    status: 200, body: { success: true, data: supplier },
  });
  assert.equal((await api.request("/suppliers/999")).status, 404);
  const previousCalls = query.mock.callCount();
  assert.equal((await api.request("/suppliers/none")).status, 400);
  assert.equal((await api.request("/suppliers", "POST", { supplier_name: " " })).status, 400);
  assert.equal((await api.request("/suppliers/7", "PUT", { supplier_name: "Bakery", email: "invalid" })).status, 400);
  assert.equal(query.mock.callCount(), previousCalls);
  assert.equal(connect.mock.callCount(), 0);

  const created = await api.request("/suppliers", "POST", {
    supplier_name: "  Mill  ", contact_number: " 077 123 4567 ", email: "  orders@example.test ", address: " ",
  });
  assert.deepEqual(created, {
    status: 201, body: { success: true, message: "Supplier created successfully.", data: supplier },
  });
  assert.equal(created.body.data.supplier_name, "Mill");
  assert.equal(created.body.data.contact_number, "0771234567");
  assert.equal(created.body.data.address, null);

  const updated = await api.request("/suppliers/7", "PUT", { supplier_name: "New Mill" });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.message, "Supplier updated successfully.");
  assert.equal(updated.body.data.supplier_name, "New Mill");
  assert.equal(updated.body.data.email, null);
  assert.equal(updated.body.data.contact_number, null);
  assert.equal(updated.body.data.address, null);

  const deactivated = await api.request("/suppliers/7/deactivate", "PATCH");
  assert.equal(deactivated.status, 200);
  assert.equal(deactivated.body.message, "Supplier deactivated successfully.");
  assert.equal(deactivated.body.data.is_active, false);
  const activated = await api.request("/suppliers/7/activate", "PATCH");
  assert.equal(activated.status, 200);
  assert.equal(activated.body.message, "Supplier activated successfully.");
  assert.equal(activated.body.data.is_active, true);
});

test("supplier search and status filtering match name, phone, email, and address", () => {
  const mill = {
    supplier_name: "Local Mill", contact_number: "0123",
    email: "orders@mill.example", address: "Market Street", is_active: true,
  };
  const bakery = { supplier_name: "Bakery", address: "Market Lane", is_active: false };
  const records = [mill, bakery];
  for (const query of [" Local ", "0123", "ORDERS@", "market street"]) {
    assert.deepEqual(filterSuppliers(records, query, "all"), [mill]);
  }
  assert.deepEqual(filterSuppliers(records, "market", "active"), [mill]);
  assert.deepEqual(filterSuppliers(records, "market", "inactive"), [bakery]);
  assert.deepEqual(filterSuppliers(records, "no results", "all"), []);
});

function mockSupplierWrites(t, initial = []) {
  const records = new Map(initial.map((supplier) => [supplier.supplier_id, supplier]));
  let nextId = Math.max(0, ...records.keys()) + 1;
  const locks = new Map();
  const connect = t.mock.method(api.pool, "connect", async () => {
    let unlock;
    let write;
    return {
      async query(sql, values) {
        const statement = sql.trim();
        if (statement === "BEGIN ISOLATION LEVEL READ COMMITTED") return { rows: [] };
        if (statement.includes("pg_advisory_xact_lock")) {
          const [key] = values;
          const previous = locks.get(key);
          locks.set(key, new Promise((resolve) => { unlock = resolve; }));
          await previous;
          return { rows: [] };
        }
        assert.ok(unlock, "Supplier writes and duplicate reads require the transaction lock");
        if (statement === "COMMIT" || statement === "ROLLBACK") {
          if (statement === "COMMIT" && write) records.set(write.supplier_id, write);
          unlock();
          unlock = undefined;
          return { rows: [] };
        }
        if (statement.includes("IS DISTINCT FROM")) {
          return { rows: [...records.values()].filter((supplier) => supplier.supplier_id !== values[0]) };
        }
        if (statement.startsWith("SELECT")) {
          const supplier = records.get(values[0]);
          return { rows: supplier ? [supplier] : [] };
        }
        assert.match(statement, /^(INSERT|UPDATE)/);
        const [supplier_name, contact_number, email, address, supplier_id = nextId++] = values;
        write = {
          supplier_id, supplier_name, contact_number, email, address,
          is_active: records.get(supplier_id)?.is_active ?? true,
        };
        return { rows: [write] };
      },
      release() { assert.equal(unlock, undefined); },
    };
  });
  return { records, connect };
}

const prima = {
  supplier_id: 1, supplier_name: "Prima Lanka", contact_number: "0771234567",
  email: "sales@example.com", address: null, is_active: true,
};

test("valid supplier fields normalize Unicode, punctuation, addresses, phones, and optional values", async (t) => {
  mockSupplierWrites(t);
  const address = "Number 12,\n  First Floor\nColombo";
  const expectedName = "ලංකා – தமிழ் Foods & Co.";
  const result = await api.request("/suppliers", "POST", {
    supplier_name: "  ලංකා \t –\u00a0 தமிழ்  Foods & Co.  ",
    contact_number: " (011) 234-5678 ", email: " Accounts+Supplier.Orders_1@Example-Domain.com ",
    address: " \n" + address + "\n ",
  });
  assert.equal(result.status, 201);
  assert.deepEqual(result.body.data, {
    supplier_id: 1, supplier_name: expectedName, contact_number: "0112345678",
    email: "accounts+supplier.orders_1@example-domain.com", address, is_active: true,
  });

  for (const [index, input, expected] of [
    [1, "077-123-4567", "0771234567"], [2, "0712345678", "0712345678"],
    [3, "+94 77 123 4567", "+94771234567"], [4, "+94112345678", "+94112345678"],
    [5, "0044 20 7946 0958", "+442079460958"], [6, "+1 (416) 555-0100", "+14165550100"],
  ]) {
    const response = await api.request("/suppliers", "POST", {
      supplier_name: "Supplier " + index, contact_number: input,
    });
    assert.equal(response.status, 201, input);
    assert.equal(response.body.data.contact_number, expected);
  }

  for (const fields of [{}, { contact_number: " ", email: null, address: "\n" }]) {
    const response = await api.request("/suppliers", "POST", { supplier_name: "Optional", ...fields });
    assert.equal(response.status, 201);
    for (const field of ["contact_number", "email", "address"]) {
      assert.equal(response.body.data[field], null, field);
    }
  }
});

test("rejects invalid types, formats, and lengths before accessing PostgreSQL", async (t) => {
  const { connect } = mockSupplierWrites(t);
  const invalid = [
    ["supplier_name", undefined], ["supplier_name", " \u00a0 "], ["supplier_name", ["Name"]],
    ["supplier_name", false], ["supplier_name", 45], ["supplier_name", { name: "Test" }],
    ["supplier_name", "😀".repeat(256)], ["supplier_name", "Mill\0Ltd"],
    ["contact_number", 771234567], ["contact_number", {}], ["contact_number", "abc"],
    ["contact_number", "077abc1234"], ["contact_number", "123"], ["contact_number", "077123456789999"],
    ["contact_number", "+94abc123"], ["contact_number", "+940771234567"], ["contact_number", "++94771234567"],
    ["contact_number", "+04771234567"], ["contact_number", "+1234567890123456"],
    ["contact_number", "077(1234567"], ["contact_number", "077" + "-".repeat(255) + "1234567"],
    ["email", "invalid-email"], ["email", "supplier@"], ["email", "@example.com"],
    ["email", "supplier example@example.com"], ["email", "a..b@example.com"], ["email", "a@-example.com"],
    ["email", "a@ex_ample.com"], ["email", "x".repeat(256) + "@example.com"], ["email", []],
    ["address", true], ["address", "Address\0"],
  ];
  for (const [field, value] of invalid) {
    const response = await api.request("/suppliers", "POST", { supplier_name: "Valid", [field]: value });
    assert.equal(response.status, 400, String(value));
    assert.equal(response.body.success, false);
    assert.equal(response.body.message, response.body.errors[field]);
  }
  const multiple = await api.request("/suppliers", "POST", {
    supplier_name: "", contact_number: "invalid", email: "invalid",
  });
  assert.deepEqual(Object.keys(multiple.body.errors), ["supplier_name", "contact_number", "email"]);
  assert.equal(connect.mock.callCount(), 0);
});

test("valid Unicode names and email accept the 255-character boundary and address remains TEXT", async (t) => {
  mockSupplierWrites(t);
  const name = "😀".repeat(255);
  const email = "orders@" + ["a".repeat(63), "b".repeat(63), "c".repeat(63), "d".repeat(52), "com"].join(".");
  assert.equal(email.length, 255);
  const address = "Suite 1\n".repeat(300);
  const result = await api.request("/suppliers", "POST", {
    supplier_name: name, email, address,
  });
  assert.equal(result.status, 201);
  assert.equal(result.body.data.supplier_name, name);
  assert.equal(result.body.data.email, email);
  assert.equal(result.body.data.address, address.trim());
});

test("duplicates require the same normalized name and either contact number or email", async (t) => {
  const { records } = mockSupplierWrites(t, [
    prima,
    { ...prima, supplier_id: 2, supplier_name: "Inactive Mill", is_active: false },
    { ...prima, supplier_id: 3, supplier_name: "Café Mill" },
  ]);
  for (const [supplier_name, data] of [
    ["prima lanka", { contact_number: "0771234567" }],
    ["  Prima \t Lanka ", { contact_number: "+94 77 123 4567" }],
    ["PRIMA LANKA", { email: " SALES@EXAMPLE.COM " }],
    ["CAFE\u0301 Mill", { email: "sales@example.com" }],
  ]) {
    const response = await api.request("/suppliers", "POST", { supplier_name, ...data });
    assert.equal(response.status, 409);
    assert.equal(response.body.code, "SUPPLIER_DUPLICATE");
    assert.equal(response.body.success, false);
    assert.equal(response.body.data, undefined);
  }
  const inactive = await api.request("/suppliers", "POST", {
    supplier_name: "inactive mill", contact_number: "0094 77 123 4567",
  });
  assert.equal(inactive.status, 409);
  assert.equal(inactive.body.code, "SUPPLIER_DUPLICATE");
  assert.match(inactive.body.message, /inactive supplier.*reactivate/i);
  assert.equal(records.get(2).is_active, false);

  for (const payload of [
    { supplier_name: "Prima Lanka", contact_number: "0712345678", email: "other@example.net" },
    { supplier_name: "Other Supplier", contact_number: "0771234567", email: "sales@example.com" },
    { supplier_name: "Prima Lanka" },
    { supplier_name: "Prima Lanka", contact_number: "", email: "" },
  ]) {
    assert.equal((await api.request("/suppliers", "POST", payload)).status, 201);
  }
});

test("updates exclude the current supplier and validate the final replacement", async (t) => {
  const other = { ...prima, supplier_id: 2, supplier_name: "Another Mill" };
  const { records } = mockSupplierWrites(t, [prima, other]);
  const unchanged = await api.request("/suppliers/1", "PUT", prima);
  assert.equal(unchanged.status, 200);
  assert.deepEqual(unchanged.body.data, prima);

  const conflict = await api.request("/suppliers/2", "PUT", {
    supplier_name: "prima lanka", contact_number: "+94771234567",
  });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.code, "SUPPLIER_DUPLICATE");
  assert.deepEqual(records.get(2), other);

  const cleared = await api.request("/suppliers/2", "PUT", { supplier_name: "Prima Lanka", address: "Address" });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.data.contact_number, null);
  assert.equal(cleared.body.data.email, null);
  assert.equal(cleared.body.data.address, "Address");

  for (const id of ["-1", "1.5", "1e0", "2147483648"]) {
    assert.equal((await api.request("/suppliers/" + id, "PUT", prima)).status, 400);
  }
  assert.equal((await api.request("/suppliers/99", "PUT", prima)).status, 404);
  for (const field of ["contact_number", "email"]) {
    const response = await api.request("/suppliers/1", "PUT", { ...prima, [field]: "invalid" });
    assert.equal(response.status, 400);
    assert.ok(response.body.errors[field]);
  }
});

test("concurrent matching creates serialize duplicate lookup and insert under the normalized name lock", async (t) => {
  const { records } = mockSupplierWrites(t);
  const responses = await Promise.all([
    api.request("/suppliers", "POST", { supplier_name: "Concurrent Mill", contact_number: "0771234567" }),
    api.request("/suppliers", "POST", { supplier_name: " concurrent   MILL ", contact_number: "+94771234567" }),
  ]);
  assert.deepEqual(responses.map(({ status }) => status).sort(), [201, 409]);
  assert.equal(responses.find(({ status }) => status === 409).body.code, "SUPPLIER_DUPLICATE");
  assert.equal(records.size, 1);
});

test("supplier database errors are rolled back and database details stay private", async (t) => {
  const writeError = Object.assign(new Error("private database message"), { code: "22001" });
  const statements = [];
  const release = t.mock.fn();
  t.mock.method(api.pool, "connect", async () => ({
    async query(sql) {
      statements.push(sql.trim().split(/\s+/)[0]);
      if (sql.trim().startsWith("INSERT")) throw writeError;
      return { rows: [] };
    },
    release,
  }));
  const result = await api.request("/suppliers", "POST", { supplier_name: "Supplier" });
  assert.deepEqual(result, {
    status: 400, body: { success: false, message: "A supplier field exceeds the database length limit." },
  });
  assert.deepEqual(statements, ["BEGIN", "SELECT", "INSERT", "ROLLBACK"]);
  assert.equal(release.mock.callCount(), 1);
});

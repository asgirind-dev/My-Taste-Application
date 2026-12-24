import assert from "node:assert/strict";
import test from "node:test";
import { businessDate, calculateLine, compareQuotations, formatDifference, quotationFields, formatLkr, quotation, minorUnitsToDecimal } from "../src/features/procurement-inventory/utils/purchaseForm.js";

import { emptySupplierItemDraft, prepareSuppliedItems } from "../src/features/procurement-inventory/utils/supplierItemForm.js";

test("distinguishes unconfigured, free and required supplier prices", () => {
  const legacy = { item_id: 10, unit_cost: null, unit: "kg" };
  const prepare = (item, required = false) => prepareSuppliedItems([item], emptySupplierItemDraft, required);
  assert.equal(quotation(legacy), "Not configured");
  assert.match(quotation({ ...legacy, unit_cost: 0 }), /^LKR\s0\.00 \/ 1 kg$/);
  assert.deepEqual(prepare(legacy).errors, {});
  assert.ok(prepare(legacy, true).errors["supplied_items.0.unit_cost"]);
  assert.ok(prepare({ ...legacy, priceRequired: true }).errors["supplied_items.0.unit_cost"]);
  for (const unit_cost of ["", "-1", "1e2", "1.000", "1000000000000"]) {
    assert.ok(prepare({ ...legacy, unit_cost }).errors["supplied_items.0.unit_cost"]);
  }
  assert.equal(prepare({ ...legacy, unit_cost: "0" }, true).supplied_items[0].unit_cost, "0");
});

test("derives the business date at the Sri Lanka midnight boundary", () => {
  assert.equal(businessDate(new Date("2026-12-12T18:29:59Z")), "2026-12-12");
  assert.equal(businessDate(new Date("2026-12-12T18:30:00Z")), "2026-12-13");
});

test("rounds each line to cents before summing and preserves zero cost", () => {
  const first = calculateLine("1.01", "0.50");
  const second = calculateLine("2.10", "3.03");
  assert.equal(first.total, 51n);
  assert.equal(second.total, 636n);
  assert.equal(minorUnitsToDecimal(first.total + second.total), "6.87");
  assert.equal(calculateLine("0.01", "0").total, 0n);
});

test("validates quantity, cost and overflow, and formats LKR without losing cents", () => {
  assert.ok(calculateLine("0", "25").errors.quantity);
  assert.ok(calculateLine("1e3", "25").errors.quantity);
  assert.ok(calculateLine("1", "12.345").errors.unit_cost);
  assert.ok(calculateLine("1000000", "1000000").errors.unit_cost);
  assert.equal(calculateLine("1", "999999999999.99").total, 99999999999999n);
  assert.match(formatLkr("12345678901234567.89"), /^LKR.*\.89$/);
});

test("validates the quotation basis and rounds only the final line", () => {
  const item = { item_id: 1, unit: "kg", pricing_quantity: "5.00", unit_cost: "700" };
  assert.match(quotation(item), /^LKR\s700\.00 \/ 5 kg$/);
  for (const pricing_quantity of ["0", "", null, -1, NaN, Infinity, "1e2", "0.001", "1000000000000"]) {
    assert.ok(prepareSuppliedItems([{ ...item, pricing_quantity }], emptySupplierItemDraft, false).errors["supplied_items.0.pricing_quantity"]);
    assert.ok(calculateLine(1, 1, pricing_quantity).errors.pricing_quantity);
  }
  for (const [basis, price, order, cents] of [
    [100, 250, 1, 250n], [100, 250, 500, 125000n], [100, 230, 500, 115000n],
    [1, 150, 50, 750000n], [1, 250, 50, 1250000n], [5, 700, 50, 700000n],
    [5, 700, 12, 168000n], [5, 700, 1, 14000n], [5, 650, 12, 156000n],
    [100, 300, 250, 75000n], [3, 100, 3, 10000n], [3, 100, 10, 33333n],
    [100, "255.50", 100, 25550n], ["0.5", 75, 2, 30000n], [5, 0, 10, 0n],
    ["999999999999.97", "999999999999.98", "499999999999.98", 49999999999998n],
    [2, "0.01", 1, 1n], [3, "0.05", "0.75", 1n],
  ]) assert.equal(calculateLine(order, price, basis).total, cents);
});

test("quotation edits copy only applied terms and keep missing and zero prices distinct", () => {
  const line = { item_id: 1, quantity: "500", pricing_quantity: "100.00", unit_cost: "230.00" };
  const edit = quotationFields(line);
  edit.unit_cost = "210";
  assert.equal(line.unit_cost, "230.00");
  assert.deepEqual(edit, { pricing_quantity: "100.00", unit_cost: "210" });
  assert.equal(quotationFields({ unit_cost: 0 }).unit_cost, 0);
  assert.deepEqual(quotationFields({ pricing_quantity: "5", unit_cost: null }), { pricing_quantity: "5", unit_cost: "" });
});

test("compares rounded totals for the same order and recognizes changes to either term", () => {
  const registered = { pricing_quantity: "100.00", unit_cost: "250.00" };
  const compare = (basis, price, supplier = registered) => compareQuotations(
    { quantity: "500", pricing_quantity: basis, unit_cost: price }, supplier, calculateLine(500, price, basis).total,
  );
  assert.equal(compare("100.0", "250"), null);
  assert.equal(compare("100", "230", { ...registered, unit_cost: null }), null);
  assert.equal(compare("100", ""), null);
  assert.equal(compare("100", "230", { pricing_quantity: "0.01", unit_cost: "999999999999" }), null);
  assert.deepEqual(compare("100", "230"), { registered: 125000n, actual: 115000n, difference: -10000n });
  assert.equal(compare("50", "125").difference, 0n);
  assert.equal(compare("100", "0").difference, -125000n);
  assert.equal(compare("100", "250", { ...registered, unit_cost: "0" }).difference, 125000n);
  assert.match(formatDifference(-1n), /^-LKR\s0\.01$/);
  assert.match(formatDifference(10000n), /^\+LKR\s100\.00$/);
  assert.match(formatDifference(0n), /^LKR\s0\.00$/);
});

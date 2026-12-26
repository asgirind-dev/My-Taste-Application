import assert from "node:assert/strict";
import test from "node:test";
import { errorText, stockLevel } from "../src/features/procurement-inventory/utils/inventory.js";

const item = { has_stock_balance: true, threshold_state: "CONFIGURED", unit_abbreviation: "kg" };

test("stock differences keep decimal precision and use inventory units", () => {
  const level = (difference_from_minimum) => stockLevel({ ...item, difference_from_minimum });
  assert.equal(level("100000000000.01"), "100,000,000,000.01 kg above minimum");
  assert.equal(level("-0.10"), "0.1 kg below minimum");
  assert.equal(level("0.00"), "At minimum stock level");
  assert.equal(level(null), "—");
});

test("stock level distinguishes missing stock, zero and threshold exclusions", () => {
  assert.equal(stockLevel({ has_stock_balance: false }), "No stock record");
  assert.equal(stockLevel({ ...item, stock_status: "OUT_OF_STOCK", threshold_state: "NOT_APPLICABLE" }), "Out of stock");
  assert.equal(stockLevel({ ...item, threshold_state: "NOT_APPLICABLE" }), "Threshold not applicable");
  assert.match(stockLevel({ ...item, threshold_state: "NOT_CONFIGURED" }), /sufficiency is unknown/);
});

test("inventory error feedback distinguishes access, data and network failures", () => {
  assert.match(errorText({ status: 401 }), /expired/);
  assert.match(errorText({ status: 403 }), /access/);
  assert.match(errorText({ status: 404 }), /not found/);
  assert.match(errorText({ status: 400 }), /Invalid inventory request/);
  assert.match(errorText({ code: "INVENTORY_DATA_INVALID" }), /cannot be verified/);
  assert.match(errorText(new TypeError()), /connection/);
});

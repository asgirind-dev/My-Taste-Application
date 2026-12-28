import test from "node:test";
import assert from "node:assert/strict";
import { formatQuantity, formatThreshold } from "../src/features/procurement-inventory/utils/quantityFormatter.js";
import { calculateLine, formatLkr, quotation, quotationFields } from "../src/features/procurement-inventory/utils/purchaseForm.js";
import { display, receiveAll, summarize } from "../src/features/procurement-inventory/utils/goodsReceiptForm.js";

test("quantities group whole digits and preserve significant decimal places and signs", () => {
  for (const [input, expected] of [
    ["250.00", "250"], ["25.50", "25.5"], ["12.75", "12.75"], ["5000.00", "5,000"],
    ["1000000.00", "1,000,000"], ["0.00", "0"], ["0.25", "0.25"], ["0.01", "0.01"],
    ["-250.00", "-250"], ["-25.50", "-25.5"], ["+5000.10", "+5,000.1"], [0, "0"],
    ["999999999999.99", "999,999,999,999.99"], ["12345678901234567890.0012300", "12,345,678,901,234,567,890.00123"],
  ]) assert.equal(formatQuantity(input), expected, String(input));
});

test("missing and invalid quantities do not display a zero or orphan unit", () => {
  for (const value of [null, undefined, "", " ", false, [], NaN, Infinity, "1e2", "1,000", "2.3.4"]) {
    assert.equal(formatQuantity(value, "kg"), "—");
  }
  assert.equal(formatThreshold("0.00", "CONFIGURED", "kg"), "0 kg");
  assert.equal(formatThreshold(null), "Not Configured");
  assert.equal(formatThreshold(null, "NOT_CONFIGURED", "kg"), "Not Configured");
  assert.equal(formatThreshold("20.00", "NOT_APPLICABLE", "kg"), "N/A");
});

test("quotation display leaves LKR cents, editable values and line arithmetic intact", () => {
  const fields = { unit_cost: "1250.50", pricing_quantity: "2500.00" };
  const item = { ...fields, unit: "g" };
  assert.match(quotation(item), /^LKR\s1,250\.50 \/ 2,500 g$/);
  assert.deepEqual(quotationFields(item), fields);
  const { total } = calculateLine("5000.00", item.unit_cost, item.pricing_quantity);
  assert.equal(total, 250100n);
  assert.match(formatLkr(total), /^LKR\s2,501\.00$/);
});

test("receipt previews leave editable quantities, submitted text and hundredths intact", () => {
  const order = { items: [{ purchase_item_id: 1, remaining_quantity: "5000.50" }] };
  const entries = receiveAll(order);
  const [line] = summarize(order, entries).lines;
  assert.equal(display(line.accepted), "5,000.5");
  assert.equal(display(line.remaining), "0");
  assert.equal(line.accepted, 500050);
  assert.equal(entries[1].delivered_quantity, "5000.50");
  assert.equal(line.input.delivered_quantity, "5000.50");
});

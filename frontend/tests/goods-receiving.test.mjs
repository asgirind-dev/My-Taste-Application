import { test } from "node:test";
import assert from "node:assert/strict";
import { receiveAll, summarize, display } from "../src/features/procurement-inventory/utils/goodsReceiptForm.js";

const order = { status: "PARTIALLY_RECEIVED", items: [
  { purchase_item_id: 7, remaining_quantity: "0.30", pricing_quantity: "100" },
  { purchase_item_id: 9, remaining_quantity: "0.00" },
] };
const entry = (delivered_quantity, rejected_quantity, rejection_reason, rejection_note) =>
  summarize(order, { 7: { delivered_quantity, rejected_quantity, rejection_reason, rejection_note } });

test("receive all uses only outstanding purchase units and predicts completion", () => {
  const entries = receiveAll(order);
  assert.equal(entries[7].delivered_quantity, "0.30");
  assert.equal(entries[9].delivered_quantity, "0.00");
  assert.equal(summarize(order, entries).status, "RECEIVED");
  assert.equal(summarize(order, {}).valid, false);
});

test("mixed delivery subtracts exactly and requires explicit rejection of excess", () => {
  const result = entry("0.30","0.20","EXPIRED");
  assert.equal(result.valid,true);
  assert.equal(result.status,"PARTIALLY_RECEIVED");
  assert.equal(display(result.lines[0].accepted),"0.10");
  assert.equal(display(result.lines[0].remaining),"0.20");
  assert.equal(entry("0.31").valid,false);
  assert.equal(entry("0.31","0.01","EXCESS").status,"RECEIVED");
});

test("reject-only keeps the prior status and needs an explanation for Other", () => {
  for (const reason of ["OTHER", "UNKNOWN", undefined]) assert.equal(entry("1","1",reason).valid,false);
  const result = entry("1","1","OTHER","Wrong delivery");
  assert.equal(result.valid,true);
  assert.equal(result.stock,false);
  assert.equal(result.status,order.status);
  assert.equal(display(result.lines[0].remaining),"0.30");
});

test("invalid delivery cannot advance to confirmation", () => {
  for (const value of ["1e-1","0.101","NaN","Infinity","-1","1000000000000"]) assert.equal(entry(value).valid,false);
  assert.equal(entry("0.1","0.11","DAMAGED_GOODS").valid,false);
});

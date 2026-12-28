import test from "node:test";
import assert from "node:assert/strict";
import { referenceLabel, signedChange, typeLabel } from "../src/features/procurement-inventory/utils/stockMovements.js";
import { timeFormat } from "../src/features/procurement-inventory/utils/inventory.js";

test("signed decimal movement display never rounds stock", () => {
  for (const [quantity_change, expected] of [["250.00","+250"],["5000.00","+5,000"],["-25.50","−25.5"],
    ["-0.25","−0.25"],["-12.75","−12.75"],["999999999999.99","+999,999,999,999.99"]]) {
    assert.equal(signedChange({ quantity_change, unit_abbreviation:"kg" }),expected+" kg");
  }
  for (const quantity_change of ["NaN","0.00"]) {
    assert.equal(signedChange({ quantity_change, direction:"INVALID" }),"Invalid quantity");
  }
});

test("Colombo midnight and future identifiers", () => {
  assert.match(timeFormat.format(new Date("2026-12-01T18:30:00Z")),/2 Dec 2026.*00:00:00/);
  assert.equal(typeLabel("FUTURE_TYPE"),"Future Type");
  assert.equal(typeLabel("PURCHASE_RECEIPT"),"Purchase Receipt");
});

test("reference availability distinguishes absent type, missing ID and mismatch", () => {
  const label = reference_state => referenceLabel({ reference_state, reference_id: 23 });
  assert.equal(label("NO_TYPE"),"No reference type #23");
  assert.equal(label("OPENING_BALANCE"),"Opening Balance");
  assert.match(label("QUANTITY_MISMATCH"),/mismatch/);
  assert.match(label("NO_ID"),/Missing ID/);
  assert.match(label("UNRESOLVED"),/Unresolved/);
});

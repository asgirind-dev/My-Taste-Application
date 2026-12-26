import assert from "node:assert/strict";
import test from "node:test";
import { formatContactNumber } from "../src/features/procurement-inventory/utils/formatContactNumber.js";
import { filterSuppliers } from "../src/features/procurement-inventory/utils/supplierFilters.js";

test("formats Sri Lankan mobile and landline numbers using international spacing", () => {
  for (const contact of [
    "0773300700", "+94773300700", "077-330-0700", "077 330 0700",
    "0094773300700", "+94 77 330 0700", "(077) 330.0700", " 077\u00a0330\t0700 ",
  ]) {
    assert.equal(formatContactNumber(contact), "+94 77 330 0700", contact);
  }
  for (const contact of ["0112345678", "+94112345678", "(011) 234-5678", "0094 11 234 5678"]) {
    assert.equal(formatContactNumber(contact), "+94 11 234 5678", contact);
  }
});

test("preserves foreign numbers and legacy text exactly as supplied", () => {
  for (const contact of ["+1 (212) 555-0199", "0044 20 7946 0958", "+940773300700", "077 ext. 4"]) {
    assert.equal(formatContactNumber(contact), contact);
  }
  assert.equal(formatContactNumber(773300700), "773300700");
});

test("returns an empty display value for absent or unsupported values", () => {
  for (const contact of [undefined, null, "", " \t ", {}, [], false, NaN, Infinity]) {
    assert.equal(formatContactNumber(contact), "");
  }
});

test("search accepts the stored and displayed phone formats with status filtering", () => {
  const active = { supplier_name: "Active supplier", contact_number: "077-330-0700", is_active: true };
  const inactive = { supplier_name: "Inactive supplier", contact_number: "+94773300700", is_active: false };
  const legacy = { supplier_name: "Legacy supplier", contact_number: { toString: null }, is_active: true };
  const suppliers = [active, inactive, legacy];
  assert.deepEqual(filterSuppliers(suppliers, "077-330-0700", "all"), [active]);
  assert.deepEqual(filterSuppliers(suppliers, "+94 77 330 0700", "all"), [active, inactive]);
  assert.deepEqual(filterSuppliers(suppliers, "+94 77 330 0700", "inactive"), [inactive]);
  assert.deepEqual(filterSuppliers(suppliers, "legacy", "active"), [legacy]);
});

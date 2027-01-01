import test from "node:test";
import assert from "node:assert/strict";
import { canUseCredit, previewAssignment, routesFor } from "../src/utils/access.js";

test("cashier preview uses only enabled features at the assigned location", () => {
  const matrix = {
    features: ["POS_SALES", "CANTEEN_CREDIT", "STOCK_TRANSFERS", "POS_VOID_APPROVAL"]
      .map((feature_code, feature_id) => ({ feature_id, feature_code })),
    settings: [
      ...[0, 1, 2].map(feature_id => ({ feature_id, location_id: 4, is_enabled: true })),
      { feature_id: 3, location_id: 4, is_enabled: false },
      { feature_id: 3, location_id: 3, is_enabled: true },
    ],
  };
  const assignment = previewAssignment(matrix, { role_name: "Cashier" },
    { location_id: 4, location_type: "CANTEEN" });
  assert.deepEqual(routesFor(assignment), ["dashboard", "pos", "notifications"]);
  assert.equal(canUseCredit(assignment), true);
  assert.equal(canUseCredit({ ...assignment, location_type: "RESTAURANT" }), false);
  assert.deepEqual(routesFor({ ...assignment, role_name: "POS_CASHIER" }), routesFor(assignment));
});

test("a role cannot enable a disabled module or inherit a different role's features", () => {
  assert.deepEqual(routesFor(null), []);
  assert.deepEqual(routesFor({ role_name: "unknown" }), []);
  const role = { role_name: "HEAD_BAKER", enabled_features: ["POS_SALES"] };
  assert.deepEqual(routesFor(role), ["dashboard", "reports", "notifications"]);
  assert.ok(routesFor({ ...role, enabled_features: ["BAKERY_PRODUCTION"] }).includes("production"));
  assert.ok(routesFor({ role_name: "SYSTEM_ADMIN" }).includes("settings"));
});

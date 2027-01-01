import { roleRoutes } from "./constants.js";

const requiredFeature = {
  suppliers: "PROCUREMENT_GRN",
  purchases: "PROCUREMENT_GRN",
  invoices: "PROCUREMENT_GRN",
  distribution: "STOCK_TRANSFERS",
  production: "BAKERY_PRODUCTION",
  pos: "POS_SALES",
  voids: "POS_VOID_APPROVAL",
  credit: "CANTEEN_CREDIT",
  ledger: "CANTEEN_CREDIT",
};

export function routesFor(assignment) {
  if (!assignment || !Object.hasOwn(roleRoutes, assignment.role_name)) return [];
  const routes = roleRoutes[assignment.role_name];
  if (assignment.role_name === "SYSTEM_ADMIN") return routes;
  return routes.filter(route => {
    if (route === "settings" || route === "audit") return false;
    const code = requiredFeature[route];
    return !code || assignment.enabled_features?.includes(code);
  });
}

export function previewAssignment(matrix, role, location) {
  const enabled = matrix.settings.filter(row =>
    row.is_enabled && String(row.location_id) === String(location.location_id)
  );
  return {
    ...location,
    role_name: role.role_name,
    enabled_features: matrix.features.filter(feature =>
      enabled.some(row => row.feature_id === feature.feature_id)
    ).map(feature => feature.feature_code),
  };
}

export function canUseCredit(assignment) {
  return assignment?.location_type === "CANTEEN" &&
    assignment.enabled_features?.includes("CANTEEN_CREDIT") &&
    routesFor(assignment).includes("pos");
}

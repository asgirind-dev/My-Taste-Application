import { authorizeAccess } from "../../../middleware/auth.js";
import { resolveWarehouse } from "../services/purchaseService.js";
import { inventoryFilters, inventoryId, movementFilters, movementId } from "../validators/inventoryValidator.js";
import { getOverview, getItems, getItem, getOptions, getMovements, getMovement, getMovementSummary } from "../services/inventoryService.js";
import { SupplierError, validateSupplierId } from "../validators/supplierValidator.js";
import { respond } from "./supplierController.js";

// M04 checks the account, assignment and role. The snapshot pairs each role
// with its own feature(s), which the single-feature middleware cannot express.
const authorize = authorizeAccess({
  allowedRoles: ["PROCUREMENT_OFFICER", "INVENTORY_CONTROLLER"],
  checkLocationParam: "inventoryWarehouse",
});

export async function requireInventoryAccess(req, res, next) {
  res.set("Cache-Control", "no-store");
  if (!validateSupplierId(req.user?.user_id)) {
    return res.status(401).json({ success: false, message: "Authentication required." });
  }
  try {
    const warehouse = await resolveWarehouse();
    req.params.inventoryWarehouse = warehouse.location_id;
    return authorize(req, res, next);
  } catch (error) {
    if (!(error instanceof SupplierError)) return next(error);
    return res.status(error.status).json({ success: false, message: error.message, code: error.code });
  }
}

export const overview = respond((req) => getOverview(req.locationContext.location_id, req.user.user_id));
export const items = respond((req) => getItems(req.locationContext.location_id, req.user.user_id, inventoryFilters(req.query)));
export const item = respond((req) => getItem(req.locationContext.location_id, req.user.user_id, inventoryId(req.params.id)));
export const options = respond((req) => getOptions(req.locationContext.location_id, req.user.user_id));

export const movements = respond((req) =>
  getMovements(req.locationContext.location_id, req.user.user_id, movementFilters(req.query)));
export const movement = respond((req) =>
  getMovement(req.locationContext.location_id, req.user.user_id, movementId(req.params.id)));
export const movementSummary = respond((req) =>
  getMovementSummary(req.locationContext.location_id, req.user.user_id));

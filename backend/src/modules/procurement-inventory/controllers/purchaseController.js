import { authorizeAccess } from "../../../middleware/auth.js";
import { respond } from "./supplierController.js";
import * as purchases from "../services/purchaseService.js";
import { SupplierError, validateSupplierId } from "../validators/supplierValidator.js";

const authorizeWarehouse = authorizeAccess({
  allowedRoles: ["PROCUREMENT_OFFICER"],
  requiredFeature: "PROCUREMENT_GRN",
  checkLocationParam: "purchaseWarehouse",
});

export async function requirePurchaseAccess(req, res, next) {
  if (!validateSupplierId(req.user?.user_id)) {
    return res.status(401).json({ success: false, message: "Authentication required." });
  }
  try {
    req.purchaseWarehouse = await purchases.resolveWarehouse();
    // The shared helper reads this server-resolved param before any client location input.
    req.params.purchaseWarehouse = req.purchaseWarehouse.location_id;
    return authorizeWarehouse(req, res, next);
  } catch (error) {
    if (error instanceof SupplierError) {
      return res.status(error.status).json({ success: false, message: error.message, code: error.code });
    }
    return next(error);
  }
}

const warehouseId = (req) => req.purchaseWarehouse.location_id;

export const options = respond((req) => purchases.getPurchaseOptions(req.purchaseWarehouse));
export const eligibleItems = respond((req) => purchases.getEligibleItems(req.params.id), { list: true });
export const list = respond((req) => purchases.listPurchases(warehouseId(req), req.query));
export const stats = respond((req) => purchases.getPurchaseStats(warehouseId(req)));
export const detail = respond((req) => purchases.getPurchase(warehouseId(req), req.params.id));
export const create = respond((req) => purchases.createPurchase(warehouseId(req), req.user.user_id, req.body), { status: 201 });
export const edit = respond((req) => purchases.editPurchase(warehouseId(req), req.user.user_id, req.params.id, req.body));
export const order = respond((req) => purchases.orderPurchase(warehouseId(req), req.user.user_id, req.params.id, req.body));
export const cancel = respond((req) => purchases.cancelPurchase(warehouseId(req), req.user.user_id, req.params.id, req.body));

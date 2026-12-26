import { verifyToken } from "../../../middleware/auth.js";
import { requirePurchaseAccess } from "./purchaseController.js";
import { respond } from "./supplierController.js";
import * as supplierItems from "../services/supplierItemService.js";

// Existing clients can still maintain assignments without submitting prices.
export function requirePriceAccess(req, res, next) {
  const items = req.body?.supplied_items;
  if (!Array.isArray(items) || !items.some((item) => Object.hasOwn(item ?? {}, "unit_cost") || Object.hasOwn(item ?? {}, "pricing_quantity"))) return next();
  return verifyToken(req, res, () => requirePurchaseAccess(req, res, next));
}

export const getSupplierItems = respond((req) => supplierItems.getSupplierItems(req.params.id));
export const updateSupplierItems = respond((req) => supplierItems.updateSupplierItems(req.params.id, req.body, req.user?.user_id), {
  message: "Supplied items updated successfully.",
});
export const getItemSuppliers = respond((req) => supplierItems.getPurchasingSuppliers(req.params.id), { list: true });

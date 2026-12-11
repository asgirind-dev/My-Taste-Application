import { respond } from "./supplierController.js";
import * as supplierItems from "../services/supplierItemService.js";

export const getSupplierItems = respond((req) => supplierItems.getSupplierItems(req.params.id));
export const updateSupplierItems = respond((req) => supplierItems.updateSupplierItems(req.params.id, req.body), {
  message: "Supplied items updated successfully.",
});
export const getItemSuppliers = respond((req) => supplierItems.getPurchasingSuppliers(req.params.id), { list: true });

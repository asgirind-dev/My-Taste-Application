import * as suppliers from "../services/supplierService.js";
import { SupplierError } from "../validators/supplierValidator.js";

export function respond(operation, { status = 200, message, list = false } = {}) {
  return async (req, res, next) => {
    try {
      const data = await operation(req);
      return res.status(status).json({
        success: true,
        ...(list && { count: data.length }),
        ...(message && { message }),
        data,
      });
    } catch (error) {
      if (error instanceof SupplierError) {
        return res.status(error.status).json({
          success: false,
          message: error.message,
          ...(error.code && { code: error.code }),
          ...(error.errors && { errors: error.errors }),
        });
      }
      next(error);
    }
  };
}

export const getAllSuppliers = respond(
  (req) => suppliers.getSuppliers(req.query.include === "supplied_items"),
  { list: true },
);
export const getSupplierById = respond((req) => suppliers.getSupplier(req.params.id));
export const addSupplier = respond((req) => suppliers.createSupplier(req.body, req.user?.user_id), {
  status: 201,
  message: "Supplier created successfully.",
});
export const editSupplier = respond((req) => suppliers.updateSupplier(req.params.id, req.body, req.user?.user_id), {
  message: "Supplier updated successfully.",
});
export const deactivateSupplier = respond((req) => suppliers.setSupplierStatus(req.params.id, false), {
  message: "Supplier deactivated successfully.",
});
export const activateSupplier = respond((req) => suppliers.setSupplierStatus(req.params.id, true), {
  message: "Supplier activated successfully.",
});

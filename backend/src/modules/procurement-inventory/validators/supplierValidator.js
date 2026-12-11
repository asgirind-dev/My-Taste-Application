import { validateSupplierFields } from "../../../../../shared/supplierFields.mjs";

export class SupplierError extends Error {
  constructor(status, message, { code, errors } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.errors = errors;
  }
}

export function validateSupplierId(id) {
  const value = typeof id === "string" && /^\d+$/.test(id) ? Number(id) : id;
  return Number.isInteger(value) && value > 0 && value <= 2147483647 ? value : null;
}

export function validateSupplierData(input) {
  const { data, errors } = validateSupplierFields(input);
  const [error] = Object.values(errors);
  return error ? { error, errors } : { data };
}

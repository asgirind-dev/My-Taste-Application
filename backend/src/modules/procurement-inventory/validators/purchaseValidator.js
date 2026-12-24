import { costError, isPricingQuantity, isValidAmount, pricingQuantityError } from "../../../../../shared/supplierItems.mjs";
import { SupplierError, validateSupplierId } from "./supplierValidator.js";

export const PURCHASE_STATUSES = ["DRAFT", "ORDERED", "PARTIALLY_RECEIVED", "RECEIVED", "CANCELLED"];
const filterStatuses = [...PURCHASE_STATUSES, "Pending", "Completed"];

function invalid(field, message) {
  throw new SupplierError(400, message, {
    code: "PURCHASE_VALIDATION",
    errors: { [field]: message },
  });
}

export function purchaseId(value, field = "purchase_id") {
  return validateSupplierId(value) ?? invalid(field, "Enter a valid positive integer ID.");
}

function calendarDate(value, field) {
  if (typeof value === "string" && /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value) return value;
  }
  invalid(field, "Enter a valid date in YYYY-MM-DD format.");
}

function decimal(value, field, positive = false) {
  if (!isValidAmount(value) || (positive && Number(value) === 0)) {
    invalid(field, positive
      ? "Enter a quantity greater than zero with up to 12 whole and 2 decimal digits."
      : costError);
  }
  return String(value);
}

export function validatePurchaseFields(input, fields, prefix = "") {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    invalid(prefix || "purchase", "Expected an object.");
  }
  const extra = Object.keys(input).find((key) => !fields.includes(key));
  if (extra !== undefined) invalid(`${prefix}${extra}`, "This field is not accepted.");
}

export function validateRevision(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) invalid("revision", "A valid draft revision is required.");
  return value;
}

export function validatePurchase(input, { create = false } = {}) {
  validatePurchaseFields(input, ["supplier_id", "purchase_date", "items", create ? "status" : "revision"]);
  const supplier_id = purchaseId(input.supplier_id, "supplier_id");
  const purchase_date = calendarDate(input.purchase_date, "purchase_date");
  if (!Array.isArray(input.items) || !input.items.length) invalid("items", "Add at least one purchase item.");
  const ids = new Set();
  const items = input.items.map((line, index) => {
    const prefix = `items.${index}.`;
    validatePurchaseFields(line, ["item_id", "quantity", "unit_cost", "pricing_quantity"], prefix);
    const item_id = purchaseId(line.item_id, prefix + "item_id");
    if (ids.has(item_id)) invalid(prefix + "item_id", "Each item can appear only once.");
    ids.add(item_id);
    if (line.pricing_quantity !== undefined && !isPricingQuantity(line.pricing_quantity)) {
      invalid(prefix + "pricing_quantity", pricingQuantityError);
    }
    return {
      item_id,
      pricing_quantity: line.pricing_quantity === undefined ? (create ? "1" : undefined) : String(line.pricing_quantity),
      quantity: decimal(line.quantity, prefix + "quantity", true),
      unit_cost: decimal(line.unit_cost, prefix + "unit_cost"),
    };
  });
  if (!create) return { supplier_id, purchase_date, items, revision: validateRevision(input.revision) };
  if (!["DRAFT", "ORDERED"].includes(input.status)) invalid("status", "Choose DRAFT or ORDERED.");
  return { supplier_id, purchase_date, items, status: input.status };
}

export function validatePurchaseQuery(query) {
  validatePurchaseFields(query, ["search", "supplier_id", "status", "date_from", "date_to", "page", "limit"]);
  const { search = "", status, date_from, date_to } = query;
  if (typeof search !== "string" || search.length > 255 || search.includes("\0")) invalid("search", "Use up to 255 characters.");
  if (status !== undefined && !filterStatuses.includes(status)) invalid("status", "Choose a supported status.");
  const from = date_from === undefined ? null : calendarDate(date_from, "date_from");
  const to = date_to === undefined ? null : calendarDate(date_to, "date_to");
  if (from && to && from > to) invalid("date_to", "End date must be on or after the start date.");
  const page = purchaseId(query.page ?? 1, "page");
  const limit = purchaseId(query.limit ?? 20, "limit");
  if (limit > 100) invalid("limit", "Use at most 100 purchases per page.");
  return {
    search: search.trim(), status: status ?? null, from, to, page, limit,
    supplierId: query.supplier_id === undefined ? null : purchaseId(query.supplier_id, "supplier_id"),
  };
}

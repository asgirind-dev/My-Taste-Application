import { ITEM_TYPE_LABELS } from "../../../../../shared/itemTypes.mjs";
import { SupplierError, validateSupplierId } from "./supplierValidator.js";

const defaults = {
  search: "", category_id: null, item_type: null, stock_status: "RECORDED",
  activation: "DEFAULT", threshold_state: "ALL", sort: "item_name_asc", page: 1, limit: 10,
};

function invalid(key) {
  throw new SupplierError(400, "Invalid inventory parameter: " + key);
}

export function inventoryId(value) {
  return validateSupplierId(value) ?? invalid("id");
}

function browsing(query, defaults, id) {
  for (const [key, value] of Object.entries(query)) {
    if (!Object.hasOwn(defaults, key) || typeof value !== "string") invalid(key);
  }
  const filters = { ...defaults, ...query };
  filters.search = filters.search.trim();
  if (filters.search.includes("\0") || [...filters.search].length > 255) invalid("search");
  for (const key of ["page", "limit", id]) {
    if (filters[key] !== null) filters[key] = validateSupplierId(filters[key]) ?? invalid(key);
  }
  if (![10, 25, 50].includes(filters.limit)) invalid("limit");
  return filters;
}

export function inventoryFilters(query) {
  const filters = browsing(query, defaults, "category_id");
  if (filters.item_type !== null && !Object.hasOwn(ITEM_TYPE_LABELS, filters.item_type)) invalid("item_type");
  if (!["DEFAULT", "ACTIVE", "INACTIVE", "ALL"].includes(filters.activation)) invalid("activation");
  if (!["ALL", "CONFIGURED", "NOT_CONFIGURED", "NOT_APPLICABLE"].includes(filters.threshold_state)) invalid("threshold_state");
  if (!["RECORDED", "ALL", "IN_STOCK", "LOW_STOCK", "OUT_OF_STOCK", "NO_BALANCE_RECORDED"].includes(filters.stock_status)) invalid("stock_status");
  if (!["item_name_asc", "item_name_desc", "item_code_asc", "item_code_desc",
    "stock_priority", "updated_desc", "updated_asc"].includes(filters.sort)) invalid("sort");
  return filters;
}

export function movementId(value) {
  if (!/^[1-9]\d{0,18}$/.test(value) || BigInt(value) > 9223372036854775807n) invalid("movement ID");
  return value;
}

export function movementFilters(query) {
  const filters = browsing(query, {
    search: "", item_id: null, direction: "ALL", movement_type: null, reference_type: null,
    missing_reference_type: null, from_date: null, to_date: null, sort: "newest", page: 1, limit: 10,
  }, "item_id");
  if (!["ALL", "INCOMING", "OUTGOING"].includes(filters.direction)) invalid("direction");
  if (!["newest", "oldest"].includes(filters.sort)) invalid("sort");
  for (const key of ["movement_type", "reference_type"]) {
    const value = filters[key];
    if (value !== null && (value.includes("\0") || [...value].length > 255)) invalid(key);
  }
  if (filters.missing_reference_type !== null &&
      (filters.missing_reference_type !== "true" || filters.reference_type !== null)) invalid("missing_reference_type");
  for (const key of ["from_date", "to_date"]) {
    const value = filters[key];
    if (value === null) continue;
    const date = new Date(value + "T00:00:00Z");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000") ||
        !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) invalid(key);
  }
  if (filters.from_date && filters.to_date && filters.from_date > filters.to_date) invalid("date range");
  return filters;
}

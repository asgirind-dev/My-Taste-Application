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

export function inventoryFilters(query) {
  for (const [key, value] of Object.entries(query)) {
    if (!Object.hasOwn(defaults, key) || typeof value !== "string") invalid(key);
  }
  const filters = { ...defaults, ...query };
  filters.search = filters.search.trim();
  if (filters.search.includes("\0") || [...filters.search].length > 255) invalid("search");
  for (const key of ["page", "limit", "category_id"]) {
    if (filters[key] !== null) filters[key] = validateSupplierId(filters[key]) ?? invalid(key);
  }
  if (![10, 25, 50].includes(filters.limit)) invalid("limit");
  if (filters.item_type !== null && !Object.hasOwn(ITEM_TYPE_LABELS, filters.item_type)) invalid("item_type");
  if (!["DEFAULT", "ACTIVE", "INACTIVE", "ALL"].includes(filters.activation)) invalid("activation");
  if (!["ALL", "CONFIGURED", "NOT_CONFIGURED", "NOT_APPLICABLE"].includes(filters.threshold_state)) invalid("threshold_state");
  if (!["RECORDED", "ALL", "IN_STOCK", "LOW_STOCK", "OUT_OF_STOCK", "NO_BALANCE_RECORDED"].includes(filters.stock_status)) invalid("stock_status");
  if (!["item_name_asc", "item_name_desc", "item_code_asc", "item_code_desc",
    "stock_priority", "updated_desc", "updated_asc"].includes(filters.sort)) invalid("sort");
  return filters;
}

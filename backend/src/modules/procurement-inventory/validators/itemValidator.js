import { supportsMinimumStockThreshold } from "../../../../../shared/itemThresholds.mjs";
import { ITEM_TYPE_LABELS } from "../../../../../shared/itemTypes.mjs";

const ITEM_TYPES = new Set(Object.keys(ITEM_TYPE_LABELS));

export class ItemError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function validateId(value, label) {
  const id = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value;
  if (!Number.isInteger(id) || id < 1 || id > 2147483647) {
    throw new ItemError(400, `Invalid ${label} ID.`);
  }
  return id;
}

function requiredText(value, label) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new ItemError(400, `${label} is required and must be text.`);
  if ([...text].length > 255 || text.includes("\0")) {
    throw new ItemError(400, `${label} must contain valid text of at most 255 characters.`);
  }
  return text;
}

export function validateQuantity(value) {
  const text = typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
  const decimal = text.replace(/^0+(?=\d)/, "");
  if (!/^(?:\d{1,12}(?:\.\d{1,2})?|\.\d{1,2})$/.test(decimal)) {
    throw new ItemError(400, "Minimum stock must be a non-negative number with up to 12 whole digits and 2 decimal places.");
  }
  return decimal;
}

export function validateThresholdData(body) {
  return validateQuantity(body?.minimum_quantity === undefined ? body?.threshold : body.minimum_quantity);
}

export function requireThresholdApplicable(itemType) {
  if (!supportsMinimumStockThreshold(itemType)) {
    throw new ItemError(400, "Minimum stock thresholds are not applicable to Bakery Products or Prepared Meals.");
  }
}

export function validateItemData(body, { create = false } = {}) {
  const input = body ?? {};
  const item_code = requiredText(input.item_code, "Item code");
  const item_name = requiredText(input.item_name, "Item name");
  const item_type = requiredText(input.item_type, "Item type");
  if (!ITEM_TYPES.has(item_type)) throw new ItemError(400, "Invalid item type.");
  if (input.is_active !== undefined) {
    throw new ItemError(400, "Use the activate or deactivate endpoint to set item status.");
  }

  const hasThreshold = Object.hasOwn(input, "minimum_quantity") || Object.hasOwn(input, "threshold");
  if (hasThreshold) requireThresholdApplicable(item_type);
  const minimumQuantity = hasThreshold ? validateThresholdData(input) : undefined;
  return {
    item_code, item_name, item_type,
    category: input.category_id === undefined
      ? requiredText(input.category_name, "Category")
      : validateId(input.category_id, "category"),
    unit: input.unit_id === undefined
      ? requiredText(input.unit_abbreviation, "Unit")
      : validateId(input.unit_id, "unit"),
    minimumQuantity: create && supportsMinimumStockThreshold(item_type) ? minimumQuantity ?? "0" : minimumQuantity,
  };
}

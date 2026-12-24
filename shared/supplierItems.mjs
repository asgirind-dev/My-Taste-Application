import { ITEM_TYPE_LABELS } from "./itemTypes.mjs";

export const PURCHASABLE_ITEM_TYPES = Object.freeze(
  Object.keys(ITEM_TYPE_LABELS).filter((type) => type !== "BAKERY_PRODUCT" && type !== "PREPARED_MEAL"),
);

export function isPurchasableItemType(type) {
  return PURCHASABLE_ITEM_TYPES.includes(type);
}

export const ITEM_DESCRIPTION_LIMIT = 500;

export function validateItemDescription(value) {
  if (value == null) return { value: null };
  if (typeof value !== "string" || /\p{Surrogate}|\u0000/u.test(value)) {
    return { error: "Item description must be valid text." };
  }
  const trimmed = value.trim();
  if ([...trimmed].length > ITEM_DESCRIPTION_LIMIT) {
    return { error: "Item description must be 500 characters or fewer." };
  }
  return { value: trimmed || null };
}

export const costError = "Enter a non-negative cost with up to 12 whole and 2 decimal digits.";

export function isValidAmount(value) {
  return (typeof value === "string" || typeof value === "number")
    && /^\d{1,12}(\.\d{1,2})?$/.test(String(value));
}

export const pricingQuantityError = "Enter a pricing quantity greater than zero with up to 12 whole and 2 decimal digits.";

export function isPricingQuantity(value) {
  return isValidAmount(value) && /[1-9]/.test(String(value));
}

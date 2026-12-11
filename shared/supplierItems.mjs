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

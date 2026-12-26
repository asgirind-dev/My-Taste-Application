export const THRESHOLD_EXCLUDED_ITEM_TYPES = Object.freeze(["BAKERY_PRODUCT", "PREPARED_MEAL"]);

export function supportsMinimumStockThreshold(itemType) {
  return !THRESHOLD_EXCLUDED_ITEM_TYPES.includes(itemType?.toUpperCase().replaceAll(" ", "_"));
}

export const ITEM_TYPES = {
  RAW_MATERIAL: { label: "Raw material", prefix: "RAW", start: 1 },
  BAKERY_PRODUCT: { label: "Bakery product", prefix: "BAK", start: 101, category: "Bakery Products" },
  PREPARED_MEAL: { label: "Prepared meal", prefix: "MEA", start: 201 },
  BEVERAGE: { label: "Beverage", prefix: "BEV", start: 301, category: "Beverages" },
  PACKAGING_MATERIAL: { label: "Packaging material", prefix: "PKG", start: 1, category: "Packaging Materials" },
  CLEANING_SUPPLY: { label: "Cleaning supply", prefix: "CLN", start: 1, category: "Cleaning & Hygiene Supplies" },
};

export function generateItemCode(items, type, subCode) {
  const { prefix, start } = ITEM_TYPES[type];
  if (!subCode) return `${prefix}-`;
  const next = items.reduce((number, item) => {
    if (!item.item_code.startsWith(`${prefix}-`)) return number;
    const suffix = item.item_code.split("-").at(-1);
    const existing = /^\d+$/.test(suffix) ? Number(suffix) : NaN;
    return Number.isSafeInteger(existing + 1) ? Math.max(number, existing + 1) : number;
  }, start);
  return `${prefix}-${subCode}-${String(next).padStart(3, "0")}`;
}

export function defaultCategoryId(categories, type) {
  const matches = categories.filter(({ category_name }) => category_name === ITEM_TYPES[type].category);
  return matches.length === 1 ? String(matches[0].category_id) : "";
}

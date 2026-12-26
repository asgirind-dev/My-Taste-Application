import { ITEM_TYPE_LABELS } from "../../../../../shared/itemTypes.mjs";
import { costError, isPricingQuantity, pricingQuantityError, isValidAmount, isPurchasableItemType, validateItemDescription } from "../../../../../shared/supplierItems.mjs";

export const emptySupplierItemDraft = { type: "", itemId: "", description: "", cost: "", pricingQuantity: "1" };

export function itemTypeLabel(type) {
  return Object.hasOwn(ITEM_TYPE_LABELS, type) ? ITEM_TYPE_LABELS[type] : type;
}

export function itemChoices(catalog, assigned, type) {
  const assignedIds = new Set(assigned.map((item) => item.item_id));
  const eligible = catalog.filter((item) => item.is_active && isPurchasableItemType(item.item_type));
  return {
    types: [...new Set(eligible.map((item) => item.item_type))]
      .sort((a, b) => itemTypeLabel(a).localeCompare(itemTypeLabel(b))),
    items: eligible.filter((item) => item.item_type === type && !assignedIds.has(item.item_id))
      .sort((a, b) => a.item_name.localeCompare(b.item_name) || a.item_code.localeCompare(b.item_code)),
  };
}

export function prepareSuppliedItems(items, draft, required) {
  if (draft.type || draft.itemId || draft.cost || draft.description.trim()) {
    return { errors: { draft: "Add the unfinished item or clear the selection before saving." } };
  }
  if (required && !items.length) return { errors: { supplied_items: "Add at least one supplied item." } };

  const errors = {};
  const supplied_items = items.map((item, index) => {
    const description = validateItemDescription(item.item_description);
    if (description.error) errors[`supplied_items.${index}.item_description`] = description.error;
    const cost = item.unit_cost;
    const pricing_quantity = item.pricing_quantity === undefined ? "1" : item.pricing_quantity;
    if (!isPricingQuantity(pricing_quantity)) errors[`supplied_items.${index}.pricing_quantity`] = pricingQuantityError;
    if ((required || item.priceRequired || cost != null) && !isValidAmount(cost)) {
      errors[`supplied_items.${index}.unit_cost`] = costError;
    }
    return { item_id: item.item_id, item_description: description.value, unit_cost: cost, pricing_quantity };
  });
  return { errors, supplied_items };
}

export function assignmentStatus(item, supplierActive, mappingActive = item.is_active) {
  const statuses = [];
  if (!mappingActive) statuses.push("Inactive mapping");
  if (!item.item_is_active) statuses.push("Inactive Item Master item");
  if (!item.item_is_eligible) statuses.push("Ineligible for external purchasing");
  if (!supplierActive) statuses.push("Inactive supplier");
  return statuses.length ? statuses.join(" · ") : "Available";
}

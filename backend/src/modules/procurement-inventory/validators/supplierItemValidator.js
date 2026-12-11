import { validateItemDescription } from "../../../../../shared/supplierItems.mjs";
import { SupplierError, validateSupplierId } from "./supplierValidator.js";

export function invalidAssignment(field, message) {
  return new SupplierError(400, message, { errors: { [field]: message } });
}

export function validateSuppliedItems(input, { required = false, revisionRequired = false } = {}) {
  const items = input?.supplied_items;
  if (!Array.isArray(items) || (required && !items.length)) {
    const message = required && Array.isArray(items)
      ? "Add at least one supplied item."
      : "Supplied items must be an array.";
    throw invalidAssignment("supplied_items", message);
  }
  const revision = input.supplied_items_revision;
  if (revisionRequired && (typeof revision !== "string" || !/^[a-f0-9]{64}$/.test(revision))) {
    throw invalidAssignment("supplied_items_revision", "Load the current supplied items before saving.");
  }
  const ids = new Set();
  return {
    revision,
    items: items.map((item, index) => {
      const itemId = validateSupplierId(item?.item_id);
      const path = `supplied_items.${index}`;
      if (!itemId) throw invalidAssignment(`${path}.item_id`, "Invalid item ID.");
      if (ids.has(itemId)) throw invalidAssignment(`${path}.item_id`, "This item is already assigned.");
      ids.add(itemId);
      const description = validateItemDescription(item.item_description);
      if (description.error) throw invalidAssignment(`${path}.item_description`, description.error);
      return { item_id: itemId, item_description: description.value };
    }),
  };
}

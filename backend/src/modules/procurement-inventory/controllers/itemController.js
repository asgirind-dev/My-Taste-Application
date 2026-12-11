import * as items from "../services/itemService.js";
import { ItemError, validateId, validateItemData } from "../validators/itemValidator.js";

const itemId = (req) => validateId(req.params.id, "item");

function respond(operation, { status = 200, message, list = false } = {}) {
  return async (req, res, next) => {
    try {
      const data = await operation(req);
      return res.status(status).json({
        success: true,
        ...(list && { count: data.length }),
        ...(message && { message }),
        data,
      });
    } catch (error) {
      if (error instanceof ItemError) {
        return res.status(error.status).json({ success: false, message: error.message });
      }
      next(error);
    }
  };
}

export const getAllItems = respond((req) => {
  const { active_only } = req.query;
  if (active_only !== undefined && active_only !== "true" && active_only !== "false") {
    throw new ItemError(400, "active_only must be true or false.");
  }
  return items.getItems(active_only === "true");
}, { list: true });

export const getItemById = respond((req) => items.getItem(itemId(req)));
export const addItem = respond(
  (req) => items.createItem(validateItemData(req.body, { create: true })),
  { status: 201, message: "Item created successfully." },
);
export const editItem = respond(
  (req) => items.updateItem(itemId(req), validateItemData(req.body)),
  { message: "Item updated successfully." },
);
export const activateItem = respond((req) => items.setItemStatus(itemId(req), true), {
  message: "Item activated successfully.",
});
export const deactivateItem = respond((req) => items.setItemStatus(itemId(req), false), {
  message: "Item deactivated successfully.",
});
export const getAllCategories = respond(items.findAllCategories, { list: true });
export const getAllUnits = respond(items.findAllUnits, { list: true });
export const getItemThresholds = respond((req) => items.getItemThresholds(itemId(req)), { list: true });
export const updateItemThreshold = respond(
  (req) => items.updateItemThreshold(
    itemId(req),
    validateId(req.params.locationId, "location"),
    req.body,
  ),
  { message: "Stock threshold saved successfully." },
);

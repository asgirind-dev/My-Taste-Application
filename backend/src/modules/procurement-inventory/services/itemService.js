import pool from "../../../config/db.js";
import * as repository from "../repositories/itemRepository.js";
import { ItemError, requireThresholdApplicable, validateThresholdData } from "../validators/itemValidator.js";
import { supportsMinimumStockThreshold } from "../../../../../shared/itemThresholds.mjs";

const CENTRAL_WAREHOUSE_CODE = "WH-01";

async function warehouseId(client) {
  const warehouses = await repository.findWarehouse(client, CENTRAL_WAREHOUSE_CODE);
  if (warehouses.length !== 1) {
    throw new ItemError(503, "Could not identify a unique active Central Warehouse (WH-01).");
  }
  return warehouses[0].location_id;
}

function requireItem(item) {
  if (!item) throw new ItemError(404, "Item not found.");
  return item;
}

async function withTransaction(work) {
  const client = await pool.connect();
  let rollbackError;
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (failure) {
      rollbackError = failure;
    }
    if (error.code === "23505" && error.constraint === "items_item_code_key") {
      throw new ItemError(400, "Item code already exists.");
    }
    throw error;
  } finally {
    client.release(rollbackError);
  }
}

async function resolveReferences(client, item) {
  const categories = await repository.findCategories(client, item.category);
  if (categories.length !== 1) throw new ItemError(400, "Invalid or ambiguous category.");
  const units = await repository.findUnits(client, item.unit);
  if (units.length !== 1) throw new ItemError(400, "Invalid or ambiguous unit.");
  return { ...item, category_id: categories[0].category_id, unit_id: units[0].unit_id };
}

export { findAllCategories, findAllUnits } from "../repositories/itemRepository.js";

export async function getItems(activeOnly) {
  return repository.findAllItems(await warehouseId(pool), activeOnly);
}

export async function getItem(itemId) {
  return requireItem(await repository.findItemById(pool, itemId, await warehouseId(pool)));
}

export function createItem(input) {
  return withTransaction(async (client) => {
    const item = await resolveReferences(client, input);
    const locationId = await warehouseId(client);
    const { item_id } = await repository.createItem(client, item);
    if (input.minimumQuantity !== undefined) {
      await repository.upsertStockThreshold(client, item_id, locationId, input.minimumQuantity);
    }
    return repository.findItemById(client, item_id, locationId);
  });
}

export function updateItem(itemId, input) {
  return withTransaction(async (client) => {
    // The row lock also conflicts with foreign-key checks on new operational records.
    const current = requireItem(await repository.lockItem(client, itemId));
    const item = await resolveReferences(client, input);
    const changesHistory = current.unit_id !== item.unit_id || current.item_type !== item.item_type;
    if (changesHistory && await repository.hasOperationalHistory(client, itemId)) {
      throw new ItemError(409, "Unit and item type cannot be changed after the item has been used in inventory or transactions.");
    }
    const locationId = await warehouseId(client);
    if (!supportsMinimumStockThreshold(current.item_type) && supportsMinimumStockThreshold(item.item_type)) {
      if (input.minimumQuantity === undefined) {
        throw new ItemError(400, "Enter a new Central Warehouse minimum stock threshold when changing to this item type.");
      }
      if (await repository.hasThresholdsOutsideLocation(client, itemId, locationId)) {
        throw new ItemError(409, "Review legacy stock thresholds at other locations before changing this item's type.");
      }
    }
    await repository.updateItem(client, itemId, item);
    if (input.minimumQuantity !== undefined) {
      await repository.upsertStockThreshold(client, itemId, locationId, input.minimumQuantity);
    }
    return repository.findItemById(client, itemId, locationId);
  });
}

export async function setItemStatus(itemId, isActive) {
  return requireItem(await repository.updateItemStatus(itemId, isActive));
}

export async function getItemThresholds(itemId) {
  return requireItem(await repository.findItemThresholds(itemId));
}

export function updateItemThreshold(itemId, locationId, thresholdData) {
  return withTransaction(async (client) => {
    const item = requireItem(await repository.lockItem(client, itemId));
    requireThresholdApplicable(item.item_type);
    const minimumQuantity = validateThresholdData(thresholdData);
    if (!await repository.findLocation(client, locationId)) {
      throw new ItemError(404, "Location not found.");
    }
    return repository.upsertStockThreshold(client, itemId, locationId, minimumQuantity);
  });
}

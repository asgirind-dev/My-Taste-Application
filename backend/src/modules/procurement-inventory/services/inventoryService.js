import { readMovements, readMovement, readMovementSummary } from "../repositories/stockMovementRepository.js";
import { readOverview, readItems, readItem, readOptions } from "../repositories/inventoryRepository.js";
import { SupplierError } from "../validators/supplierValidator.js";

export async function getOverview(locationId, userId) {
  return checked(await readOverview(locationId, userId));
}

function checked(result) {
  if (!result) throw new SupplierError(503, "Active Central Warehouse (WH-01) unavailable.", {
    code: "INVENTORY_WAREHOUSE_UNAVAILABLE",
  });
  const { authorized, invalid, ...data } = result;
  if (!authorized) throw new SupplierError(403, "Central inventory access denied.");
  if (invalid) throw new SupplierError(503, "Invalid warehouse balance or minimum quantity. Check inventory data.", {
    code: "INVENTORY_DATA_INVALID",
  });
  return data;
}

export async function getItems(locationId, userId, filters) {
  return paginated(await readItems(locationId, userId, filters), filters);
}

function paginated(result, filters) {
  const { total, ...data } = checked(result);
  const { page, limit } = filters;
  const total_pages = Math.ceil(total / limit);
  return { ...data, applied_filters: filters, pagination: {
    page, limit, total, total_pages, has_previous: page > 1 && total > 0, has_next: page < total_pages,
  } };
}

export async function getItem(locationId, userId, id) {
  const data = checked(await readItem(locationId, userId, id));
  if (!data.item) throw new SupplierError(404, "Inventory item not found.");
  return data;
}

export async function getOptions(locationId, userId) {
  return checked(await readOptions(locationId, userId));
}

export async function getMovements(location, user, filters) {
  return paginated(await readMovements(location, user, filters), filters);
}

export async function getMovementSummary(location, user) {
  return checked(await readMovementSummary(location, user));
}

export async function getMovement(location, user, id) {
  const data = checked(await readMovement(location, user, id));
  if (!data.movement) throw new SupplierError(404, "Stock movement not found.");
  return data;
}

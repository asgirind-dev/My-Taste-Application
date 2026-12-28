import { formatQuantity } from "./quantityFormatter.js";

export const timeFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Colombo", dateStyle: "medium", timeStyle: "medium" });

export function errorText(error) {
  if (error.status === 400) return "Invalid inventory request. Check your search and filters.";
  if (error.status === 404) return "Inventory item not found.";
  if (error.status === 401) return "Your session has expired. Sign in again.";
  if (error.status === 403) return "You do not have access to Central Warehouse inventory.";
  if (["INVENTORY_WAREHOUSE_UNAVAILABLE", "PURCHASE_WAREHOUSE_UNAVAILABLE"].includes(error.code)) {
    return "Central Warehouse (WH-01) is unavailable. Check the warehouse configuration.";
  }
  if (error.code === "INVENTORY_DATA_INVALID") return "Invalid balance or minimum quantity. Inventory totals cannot be verified.";
  if (error.name === "TimeoutError") return "Inventory took too long to load. Please retry.";
  if (error instanceof TypeError) return "Could not reach the inventory service. Check your connection.";
  return "The server could not load inventory. Please try again.";
}

export function stockLevel(item) {
  if (!item.has_stock_balance) return "No stock record";
  if (item.stock_status === "OUT_OF_STOCK") return "Out of stock";
  if (item.threshold_state === "NOT_CONFIGURED") return "Threshold not configured. Stock sufficiency is unknown.";
  if (item.threshold_state === "NOT_APPLICABLE") return "Threshold not applicable";
  const difference = item.difference_from_minimum;
  if (difference == null) return "—";
  if (formatQuantity(difference) === "0") return "At minimum stock level";
  return formatQuantity(difference.replace(/^-/, ""), item.unit_abbreviation)
    + (difference.startsWith("-") ? " below minimum" : " above minimum");
}

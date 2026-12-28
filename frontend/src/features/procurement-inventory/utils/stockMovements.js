import { formatQuantity } from "./quantityFormatter.js";
import { errorText } from "./inventory.js";

export function signedChange(row) {
  const text = formatQuantity(row.quantity_change, row.unit_abbreviation);
  if (row.direction === "INVALID" || text === "—" || /^[-+]?0+(?:\.0+)?$/.test(row.quantity_change)) return "Invalid quantity";
  return text.startsWith("-") ? "−" + text.slice(1) : "+" + text;
}

export function typeLabel(value) {
  return value?.trim().replaceAll("_", " ").toLowerCase().replace(/\b\w/g, c => c.toUpperCase()) || "Unspecified";
}

export function referenceLabel(row) {
  const id = row.reference_id == null ? "" : " #" + row.reference_id;
  switch (row.reference_state) {
    case "OPENING_BALANCE": return "Opening Balance";
    case "RESOLVED": return row.receipt_reference || "Goods Receipt" + id;
    case "NO_TYPE": return "No reference type" + id;
    case "NO_ID": return "Goods Receipt · Missing ID";
    case "UNRESOLVED": return "Unresolved receipt" + id;
    case "QUANTITY_MISMATCH": return "Receipt quantity mismatch" + id;
    default: return typeLabel(row.reference_type) + id;
  }
}

export function movementError(error) {
  if (error.status === 404) return "Stock movement not found.";
  if (error.status === 400) return "Invalid movement filters. Check the dates and search.";
  if (error.message === "Invalid movement response") return "Invalid movement data. Please retry.";
  return errorText(error);
}

import { inspect, decimal } from "../../../../../shared/goodsReceiving.mjs";
import { purchaseId, validatePurchaseFields, validatePurchaseQuery } from "./purchaseValidator.js";
import { SupplierError } from "./supplierValidator.js";

export function invalid(message) {
  throw new SupplierError(400, message, { code: "GRN_VALIDATION" });
}

export function validateConfirmation(input) {
  validatePurchaseFields(input, ["purchase_id", "received_at", "confirmation_request_id", "revision", "items"]);
  const { received_at, confirmation_request_id: key, revision } = input;
  if (typeof revision !== "string" || !/^[a-f0-9]{64}$/.test(revision)) invalid("Load the current receiving revision.");
  if (typeof key !== "string" || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(key)) invalid("Provide a request UUID.");
  const date = new Date(typeof received_at === "string" ? received_at : NaN);
  if (!Number.isFinite(date.valueOf()) || date.toISOString() !== received_at || !/^(?!0000)\d{4}-/.test(received_at)) {
    invalid("Use a valid UTC timestamp with milliseconds.");
  }
  if (!Array.isArray(input.items) || !input.items.length) invalid("Add a delivery.");
  const ids = new Set();
  const items = input.items.map((line) => {
    validatePurchaseFields(line, ["purchase_item_id", "delivered_quantity", "rejected_quantity", "rejection_reason", "rejection_note"]);
    const purchase_item_id = purchaseId(line.purchase_item_id, "purchase_item_id");
    if (ids.has(purchase_item_id)) invalid("Duplicate purchase line.");
    ids.add(purchase_item_id);
    if ([line.rejection_reason, line.rejection_note].some((v) => v != null && typeof v !== "string")) invalid("Use text for rejection details.");
    const { delivered, rejected, accepted, note, error } = inspect(line);
    if (error) invalid(error);
    return {
      purchase_item_id, delivered_quantity: decimal(delivered), accepted_quantity: decimal(accepted),
      rejected_quantity: decimal(rejected), rejection_reason: rejected ? line.rejection_reason : null,
      rejection_note: rejected && note ? note : null,
    };
  }).sort((a, b) => a.purchase_item_id - b.purchase_item_id);
  if (!items.some((line) => line.delivered_quantity !== "0.00")) invalid("Enter a positive delivered quantity.");
  return { purchase_id: purchaseId(input.purchase_id), received_at, confirmation_request_id: key.toLowerCase(),
    revision, items };
}

export function receiptFilters({ rejected, reference = "", ...query }) {
  if (rejected !== undefined && !["true", "false"].includes(rejected)) invalid("Invalid rejection filter.");
  if (query.status !== undefined || typeof reference !== "string" || reference.length > 255 || reference.includes("\0")) invalid("Invalid filter.");
  return { ...validatePurchaseQuery(query), reference: reference.trim(), rejected: rejected ?? null };
}

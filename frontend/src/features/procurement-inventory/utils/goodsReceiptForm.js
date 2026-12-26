import { hundredths, decimal, inspect } from "../../../../../shared/goodsReceiving.mjs";
import { formatQuantity } from "./quantityFormatter.js";

export function summarize(order, entries) {
  const lines = order.items.map((item) => {
    const entry = entries[item.purchase_item_id] ?? {};
    const input = {
      purchase_item_id: item.purchase_item_id,
      delivered_quantity: entry.delivered_quantity || "0",
      rejected_quantity: entry.rejected_quantity || "0",
      rejection_reason: entry.rejection_reason,
      rejection_note: entry.rejection_note,
    };
    const { accepted, rejected, delivered, error } = inspect(input);
    const remaining = hundredths(item.remaining_quantity) - accepted;
    return { item, entry, input, delivered, rejected, accepted, remaining,
      error: error || (remaining < 0 ? "Record the excess as rejected." : null) };
  });
  const delivered = lines.some((line) => line.delivered > 0);
  const stock = lines.some((line) => line.accepted > 0);
  const complete = lines.every((line) => line.remaining === 0);
  return { lines, stock, valid: delivered && !lines.some((line) => line.error),
    status: complete ? "RECEIVED" : stock ? "PARTIALLY_RECEIVED" : order.status };
}

export function display(value) {
  return value >= 0 && Number.isFinite(value) ? formatQuantity(decimal(value)) : "—";
}

export function receiveAll(order) {
  return Object.fromEntries(order.items.map((line) => [line.purchase_item_id, {
    delivered_quantity: line.remaining_quantity, rejected_quantity: "0",
  }]));
}

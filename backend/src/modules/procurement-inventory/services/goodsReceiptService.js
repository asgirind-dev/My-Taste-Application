import { createHash } from "node:crypto";
import { hundredths } from "../../../../../shared/goodsReceiving.mjs";
import { recordAuditLog } from "../../../shared/utils/auditLogger.js";
import * as receipts from "../repositories/goodsReceiptRepository.js";
import * as orders from "../repositories/purchaseRepository.js";
import { SupplierError } from "../validators/supplierValidator.js";
import { invalid, validateConfirmation } from "../validators/goodsReceiptValidator.js";
import { getPurchase, resolveWarehouse } from "./purchaseService.js";
import { withSupplierTransaction } from "./supplierItemService.js";

const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const businessDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Colombo" });

export async function detail(warehouse, id) {
  const [receipt] = await receipts.details(warehouse, { id });
  if (!receipt) throw new SupplierError(404, "Goods receipt not found.");
  return receipt;
}

export async function receivable(warehouse, id, client) {
  const order = await getPurchase(warehouse, id, client);
  const instant = await receipts.transactionTime(client);
  if (!["ORDERED", "PARTIALLY_RECEIVED"].includes(order.status) || order.delivery_progress.inconsistent ||
      order.purchase_date > businessDate.format(instant) ||
      !order.items.some((line) => hundredths(line.remaining_quantity) > 0) ||
      order.items.some((line) => !(hundredths(line.quantity) > 0) ||
        !(hundredths(line.remaining_quantity) >= 0) || hundredths(line.unconfirmed_received_quantity) !== 0)) {
    throw new SupplierError(409, "This purchase is no longer available for receiving.", {
      code: "GRN_UNAVAILABLE", errors: { current: order },
    });
  }
  return { ...order, server_time: instant, revision: hash([order.status, order.purchase_date, order.items.map((line) =>
    [line.purchase_item_id, line.item_id, line.quantity, line.remaining_quantity])]) };
}

export function confirm(warehouse, user, body) {
  const input = validateConfirmation(body);
  const { purchase_id: purchase, confirmation_request_id: key, items } = input;
  const fingerprint = hash([warehouse, Number(user), input]);
  return withSupplierTransaction(async (client) => {
    await resolveWarehouse(client, warehouse);
    if (!await orders.lockPurchase(client, warehouse, purchase)) throw new SupplierError(404, "Purchase not found.");
    // Retry before testing eligibility, since the original request may have closed the order.
    const saved = await receipts.replay(client, key);
    if (saved) {
      if (saved.request_hash !== fingerprint) throw new SupplierError(409, "Confirmation identifier already used.", { code: "GRN_KEY_CONFLICT" });
      return saved.result;
    }
    await receipts.lockLines(client, purchase);
    const order = await receivable(warehouse, purchase, client);
    if (order.revision !== input.revision) {
      throw new SupplierError(409, "Receiving quantities changed. Review the updated order.", {
        code: "GRN_CHANGED", errors: { current: order },
      });
    }
    const received = new Date(input.received_at);
    if (businessDate.format(received) < order.purchase_date || received > order.server_time) {
      invalid("Receipt must be on or after the purchase date and cannot be in the future.");
    }
    const lines = new Map(order.items.map((line) => [line.purchase_item_id, line]));
    for (const line of items) {
      const original = lines.get(line.purchase_item_id);
      if (!original) invalid("Line does not belong to this purchase.");
      if (hundredths(line.accepted_quantity) > hundredths(original.remaining_quantity)) {
        invalid("Accepted quantity exceeds outstanding. Record any excess as rejected.");
      }
    }

    const id = await receipts.insert(client, warehouse, user, input);
    await receipts.post(client, id, warehouse, user, items);
    const progress = await orders.detail(warehouse, purchase, client);
    const status = progress.completed_lines === progress.total_lines ? "RECEIVED"
      : progress.has_confirmed ? "PARTIALLY_RECEIVED" : "ORDERED";
    if (status !== order.status) await orders.setStatus(client, purchase, status);
    const [result] = await receipts.details(warehouse, { id }, client);
    await recordAuditLog(client, {
      userId: user, action: "GOODS_RECEIPT_CONFIRM", entityName: "goods_receipts", entityId: id,
      oldValues: { purchase_id: purchase, purchase_status: order.status }, newValues: result,
    });
    await receipts.remember(client, key, fingerprint, result);
    return result;
  }).catch((error) => {
    if (error.code === "22003") throw new SupplierError(409, "The accepted quantity would exceed inventory capacity.");
    throw error;
  });
}

import pool from "../../../config/db.js";
import {
  findProductsByLocation,
  insertSale,
  insertSaleItem,
  decrementStockBalance,
  insertSalePayment,
} from "../repositories/pos.repository.js";

function normalizePaymentMethod(method) {
  if (method === "External Card" || method === "CARD") return "CARD";
  if (method === "Employee Credit" || method === "EMPLOYEE_CREDIT") {
    return "EMPLOYEE_CREDIT";
  }
  return "CASH";
}

export async function getPosProducts(locationId) {
  return findProductsByLocation(locationId);
}

export async function createPosSale({
  locationId = 1,
  cashierId = 3,
  paymentMethod = "CASH",
  items = [],
}) {
  if (!Array.isArray(items) || items.length === 0) {
    const err = new Error("Cart items are required");
    err.statusCode = 400;
    throw err;
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const subtotalRaw = items.reduce(
      (sum, item) => sum + Number(item.unitPrice) * Number(item.quantity),
      0
    );
    const subtotal = Number(subtotalRaw.toFixed(2));
    const totalAmount = subtotal;
    const receiptNumber = `REC-2026-${Date.now()}`;

    const sale = await insertSale(client, {
      locationId,
      cashierId,
      receiptNumber,
      subtotal,
      totalAmount,
    });

    for (const item of items) {
      const itemId = Number(item.itemId);
      const quantity = Number(item.quantity);
      const unitPrice = Number(item.unitPrice);

      if (!itemId || quantity <= 0 || unitPrice < 0) {
        const err = new Error("Invalid cart item payload");
        err.statusCode = 400;
        throw err;
      }

      const lineTotal = Number((quantity * unitPrice).toFixed(2));

      await insertSaleItem(client, {
        saleId: sale.sale_id,
        itemId,
        quantity,
        unitPrice,
        lineTotal,
      });

      const updatedRows = await decrementStockBalance(client, {
        locationId,
        itemId,
        quantity,
      });

      if (updatedRows === 0) {
        const err = new Error(`Insufficient stock for item_id ${itemId}`);
        err.statusCode = 400;
        throw err;
      }
    }

    await insertSalePayment(client, {
      saleId: sale.sale_id,
      paymentMethod: normalizePaymentMethod(paymentMethod),
      amount: totalAmount,
    });

    await client.query("COMMIT");

    return sale;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
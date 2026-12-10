import pool from "../../../config/db.js";
import {
  listVoidRequests,
  findActiveVoidBySaleId,
  insertVoidRequest,
  getVoidByIdForUpdate,
  getSaleByIdForUpdate,
  getSaleItemsBySaleId,
  incrementStockBalance,
  markSaleVoided,
  updateVoidDecision,
} from "../repositories/void.repository.js";

export async function getVoidRequests(status) {
  return await listVoidRequests(status);
}

export async function requestSaleVoid({
  saleId,
  requestedBy,
  voidReason,
  goodsAvailableForResale = false,
}) {
  if (!saleId) {
    const err = new Error("saleId is required");
    err.statusCode = 400;
    throw err;
  }
  if (!voidReason || !String(voidReason).trim()) {
    const err = new Error("voidReason is required");
    err.statusCode = 400;
    throw err;
  }

  const existing = await findActiveVoidBySaleId(saleId);
  if (existing) {
    const err = new Error("An active void request already exists for this sale");
    err.statusCode = 409;
    throw err;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const sale = await getSaleByIdForUpdate(client, saleId);
    if (!sale) {
      const err = new Error("Sale not found");
      err.statusCode = 404;
      throw err;
    }

    const created = await insertVoidRequest(client, {
      saleId,
      requestedBy,
      voidReason: String(voidReason).trim(),
      goodsAvailableForResale,
    });

    await client.query("COMMIT");
    return created;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function reviewSaleVoid({
  voidId,
  approved,
  reviewedBy,
  rejectionReason = null,
}) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const voidRow = await getVoidByIdForUpdate(client, voidId);
    if (!voidRow) {
      const err = new Error("Void request not found");
      err.statusCode = 404;
      throw err;
    }

    if (String(voidRow.status).toUpperCase() !== "PENDING") {
      const err = new Error("Only PENDING void requests can be reviewed");
      err.statusCode = 400;
      throw err;
    }

    if (!approved) {
      const rejected = await updateVoidDecision(client, {
        voidId,
        status: "REJECTED",
        reviewedBy,
        rejectionReason: rejectionReason || "Rejected by manager",
        stockRestored: false,
      });
      await client.query("COMMIT");
      return rejected;
    }

    const sale = await getSaleByIdForUpdate(client, voidRow.sale_id);
    let stockRestored = false;

    if (voidRow.goods_available_for_resale && sale) {
      const saleItems = await getSaleItemsBySaleId(client, voidRow.sale_id);
      for (const item of saleItems) {
        await incrementStockBalance(client, {
          locationId: sale.location_id,
          itemId: item.item_id,
          quantity: item.quantity,
        });
      }
      stockRestored = true;
    }

    if (sale) {
      await markSaleVoided(client, sale.sale_id);
    }

    const updatedVoid = await updateVoidDecision(client, {
      voidId,
      status: "APPROVED",
      reviewedBy,
      rejectionReason: null,
      stockRestored,
    });

    await client.query("COMMIT");
    return updatedVoid;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
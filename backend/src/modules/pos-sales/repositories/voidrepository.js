import pool from "../../../config/db.js";

export async function listVoidRequests(status) {
  const params = [];
  let whereSql = "";

  if (status && status !== "ALL") {
    params.push(status.toUpperCase());
    whereSql = `WHERE UPPER(sv.status) = $1`;
  }

  const { rows } = await pool.query(
    `SELECT
       sv.void_id,
       sv.sale_id,
       sv.requested_by,
       sv.reviewed_by,
       sv.executed_by,
       sv.void_reason,
       sv.status,
       sv.rejection_reason,
       sv.goods_available_for_resale,
       sv.stock_restored,
       sv.payment_correction_status,
       sv.requested_at,
       sv.reviewed_at,
       sv.executed_at,
       s.receipt_number,
       s.location_id,
       s.total_amount,
       s.sale_status
     FROM sale_voids sv
     LEFT JOIN sales s ON s.sale_id = sv.sale_id
     ${whereSql}
     ORDER BY sv.void_id DESC`,
    params
  );

  return rows;
}

export async function findActiveVoidBySaleId(saleId) {
  const { rows } = await pool.query(
    `SELECT void_id, status
     FROM sale_voids
     WHERE sale_id = $1
       AND UPPER(status) <> 'REJECTED'
     LIMIT 1`,
    [saleId]
  );
  return rows[0] || null;
}

export async function insertVoidRequest(
  client,
  { saleId, requestedBy, voidReason, goodsAvailableForResale = false }
) {
  const { rows } = await client.query(
    `INSERT INTO sale_voids (
       sale_id,
       requested_by,
       void_reason,
       status,
       goods_available_for_resale,
       stock_restored,
       payment_correction_status,
       requested_at
     )
     VALUES ($1, $2, $3, 'PENDING', $4, FALSE, 'NOT_APPLICABLE', NOW())
     RETURNING *`,
    [saleId, requestedBy, voidReason, Boolean(goodsAvailableForResale)]
  );
  return rows[0];
}

export async function getVoidByIdForUpdate(client, voidId) {
  const { rows } = await client.query(
    `SELECT *
     FROM sale_voids
     WHERE void_id = $1
     FOR UPDATE`,
    [voidId]
  );
  return rows[0] || null;
}

export async function getSaleByIdForUpdate(client, saleId) {
  const { rows } = await client.query(
    `SELECT *
     FROM sales
     WHERE sale_id = $1
     FOR UPDATE`,
    [saleId]
  );
  return rows[0] || null;
}

export async function getSaleItemsBySaleId(client, saleId) {
  const { rows } = await client.query(
    `SELECT item_id, quantity
     FROM sale_items
     WHERE sale_id = $1`,
    [saleId]
  );
  return rows;
}

export async function incrementStockBalance(client, { locationId, itemId, quantity }) {
  await client.query(
    `UPDATE stock_balances
     SET quantity_on_hand = quantity_on_hand + $3,
         updated_at = NOW()
     WHERE location_id = $1
       AND item_id = $2`,
    [locationId, itemId, quantity]
  );
}

export async function markSaleVoided(client, saleId) {
  await client.query(
    `UPDATE sales
     SET sale_status = 'VOIDED'
     WHERE sale_id = $1`,
    [saleId]
  );
}

export async function updateVoidDecision(
  client,
  { voidId, status, reviewedBy, rejectionReason = null, stockRestored = false }
) {
  const { rows } = await client.query(
    `UPDATE sale_voids
     SET status = $2::varchar,
         reviewed_by = $3,
         rejection_reason = $4,
         stock_restored = $5,
         reviewed_at = NOW(),
         executed_by = CASE WHEN $2::varchar = 'APPROVED' THEN $3 ELSE executed_by END,
         executed_at = CASE WHEN $2::varchar = 'APPROVED' THEN NOW() ELSE executed_at END
     WHERE void_id = $1
     RETURNING *`,
    [voidId, status, reviewedBy, rejectionReason, stockRestored]
  );
  return rows[0];
}
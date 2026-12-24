import pool from "../../../config/db.js";

const header = `
  p.purchase_id, p.reference_no, to_char(p.purchase_date, 'YYYY-MM-DD') AS purchase_date, p.status, p.created_at,
  p.supplier_id, s.supplier_name, s.is_active AS supplier_is_active,
  p.warehouse_location_id, l.location_name AS warehouse_name,
  p.recorded_by, u.full_name AS recorded_by_name, p.xmin::text AS row_revision
`;

const related = `
  JOIN suppliers s ON s.supplier_id = p.supplier_id
  JOIN locations l ON l.location_id = p.warehouse_location_id
  JOIN users u ON u.user_id = p.recorded_by
`;

const dependencies = `
  EXISTS (SELECT 1 FROM goods_receipts gr WHERE gr.purchase_id = p.purchase_id)
  OR EXISTS (SELECT 1 FROM supplier_invoices si WHERE si.purchase_id = p.purchase_id)
  OR EXISTS (
    SELECT 1 FROM purchase_items pi JOIN goods_receipt_items ri USING (purchase_item_id)
    WHERE pi.purchase_id = p.purchase_id
  )
`;

// Keep purchasing usable before the receiving migration is deployed.
export async function receiptSchema(client = pool) {
  const { rows } = await client.query(`SELECT
    to_regclass('public.goods_receipt_rejections') IS NOT NULL AS rejections,
    to_regclass('public.goods_receipt_confirmations') IS NOT NULL AS confirmations`);
  return rows[0];
}

export const receiptHeaderIssue = (rejections) => `
  EXISTS (
    SELECT 1 FROM goods_receipts gr
    WHERE gr.purchase_id = p.purchase_id AND (
      gr.warehouse_location_id <> p.warehouse_location_id
      OR (gr.status = 'CONFIRMED' AND (
        gr.confirmed_at IS NULL OR gr.confirmed_by IS NULL
        OR (NOT EXISTS (SELECT 1 FROM goods_receipt_items ri WHERE ri.goods_receipt_id = gr.goods_receipt_id)
          ${rejections ? "AND NOT EXISTS (SELECT 1 FROM goods_receipt_rejections rr WHERE rr.goods_receipt_id = gr.goods_receipt_id)" : ""})
      ))
      OR (gr.status <> 'CONFIRMED' AND (gr.confirmed_at IS NOT NULL OR gr.confirmed_by IS NOT NULL))
    )
  )
`;

// Each line is measured in its own unit. The receipt guard counts every recorded line.
export const lineProgress = `
  FROM purchase_items pi
  CROSS JOIN LATERAL (
    SELECT
      COALESCE(SUM(ri.received_quantity) FILTER (WHERE r.status = 'CONFIRMED' AND r.purchase_id = p.purchase_id), 0) AS confirmed,
      COALESCE(SUM(ri.received_quantity) FILTER (WHERE r.status <> 'CONFIRMED' AND r.purchase_id = p.purchase_id), 0) AS unconfirmed,
      COALESCE(SUM(ri.received_quantity), 0) AS recorded,
      COALESCE(BOOL_OR(
        r.purchase_id <> p.purchase_id
        OR (r.status = 'CONFIRMED' AND (r.confirmed_at IS NULL OR r.confirmed_by IS NULL))
        OR (r.status <> 'CONFIRMED' AND (r.confirmed_at IS NOT NULL OR r.confirmed_by IS NOT NULL))
      ), false) AS inconsistent
    FROM goods_receipt_items ri JOIN goods_receipts r USING (goods_receipt_id)
    WHERE ri.purchase_item_id = pi.purchase_item_id
  ) receipt
`;

const summaryFields = (schema) => `
  COUNT(DISTINCT pi.item_id)::int AS total_items,
  COUNT(*)::int AS total_lines,
  COUNT(*) FILTER (WHERE receipt.confirmed >= pi.quantity)::int AS completed_lines,
  COALESCE(SUM(pi.line_total), 0)::text AS total_amount,
  COALESCE(BOOL_OR(receipt.confirmed > 0), false) AS has_confirmed,
  (COALESCE(BOOL_OR(receipt.recorded > pi.quantity OR receipt.inconsistent), false)
    OR ${receiptHeaderIssue(schema.rejections)}) AS receiving_issue
`;

export async function warehouse(client = pool, lock = false) {
  const { rows } = await client.query(`
    SELECT location_id, location_name, location_code FROM locations
    WHERE location_code = 'WH-01' AND location_type = 'WAREHOUSE' AND is_active
    ${lock ? "FOR SHARE" : ""}
  `);
  return rows.length === 1 ? rows[0] : null;
}

export async function list(warehouseId, filters) {
  const { search, supplierId, status, from, to, page, limit } = filters;
  const { rows } = await pool.query(`
    WITH filtered AS (
      SELECT p.purchase_id, p.created_at FROM purchases p JOIN suppliers s USING (supplier_id)
      WHERE p.warehouse_location_id = $1
        AND ($2 = '' OR strpos(lower(p.reference_no), lower($2)) > 0
                     OR strpos(lower(s.supplier_name), lower($2)) > 0)
        AND ($3::int IS NULL OR p.supplier_id = $3)
        AND ($4::text IS NULL OR p.status = $4)
        AND ($5::date IS NULL OR p.purchase_date >= $5)
        AND ($6::date IS NULL OR p.purchase_date <= $6)
    ), page AS (
      SELECT purchase_id FROM filtered ORDER BY created_at DESC, purchase_id DESC LIMIT $7 OFFSET $8
    ), results AS (
      SELECT ${header}, totals.*, (${dependencies}) AS has_dependencies
      FROM page JOIN purchases p USING (purchase_id)
      ${related}
      CROSS JOIN LATERAL (
        SELECT ${summaryFields(await receiptSchema())}
        ${lineProgress}
        WHERE pi.purchase_id = p.purchase_id
      ) totals
    )
    SELECT (SELECT COUNT(*)::int FROM filtered) AS total,
      COALESCE(jsonb_agg(results ORDER BY created_at DESC, purchase_id DESC), '[]'::jsonb) AS purchases
    FROM results
  `, [warehouseId, search, supplierId, status, from, to, limit, (page - 1) * limit]);
  return rows[0];
}

export async function stats(warehouseId) {
  const { rows } = await pool.query(`
    SELECT count(*)::int AS total_purchases,
      count(*) FILTER (WHERE status = 'ORDERED')::int AS pending_deliveries,
      count(*) FILTER (WHERE status = 'PARTIALLY_RECEIVED')::int AS partially_received,
      count(*) FILTER (WHERE status = 'RECEIVED')::int AS fully_received
    FROM purchases WHERE warehouse_location_id = $1
  `, [warehouseId]);
  return rows[0];
}

export async function detail(warehouseId, id, client = pool) {
  const { rows } = await client.query(`
    SELECT ${header}, lines.*, (${dependencies}) AS has_dependencies
    FROM purchases p ${related}
    CROSS JOIN LATERAL (
      SELECT ${summaryFields(await receiptSchema(client))},
        COALESCE(jsonb_agg(jsonb_build_object(
          'purchase_item_id', pi.purchase_item_id, 'item_id', pi.item_id, 'item_code', i.item_code,
          'item_name', i.item_name, 'item_type', i.item_type, 'unit', unit.abbreviation,
          'quantity', pi.quantity::text, 'pricing_quantity', pi.pricing_quantity::text,
           'unit_cost', pi.unit_cost::text, 'line_total', pi.line_total::text,
          'confirmed_received_quantity', receipt.confirmed::text,
          'unconfirmed_received_quantity', receipt.unconfirmed::text,
          'remaining_quantity', (pi.quantity - receipt.confirmed)::text,
          'receipt_capacity_remaining', (pi.quantity - receipt.recorded)::text,
          'fully_received', receipt.confirmed >= pi.quantity
        ) ORDER BY pi.purchase_item_id), '[]'::jsonb) AS items
      ${lineProgress}
      JOIN items i ON i.item_id = pi.item_id
      JOIN units unit ON unit.unit_id = i.unit_id
      WHERE pi.purchase_id = p.purchase_id
    ) lines
    WHERE p.purchase_id = $1 AND p.warehouse_location_id = $2
  `, [id, warehouseId]);
  return rows[0];
}

export async function lockPurchase(client, warehouseId, id) {
  const { rowCount } = await client.query(`
    SELECT purchase_id FROM purchases
    WHERE purchase_id = $1 AND warehouse_location_id = $2 FOR UPDATE
  `, [id, warehouseId]);
  return rowCount === 1;
}

export async function lockSupplier(client, id) {
  const { rows } = await client.query("SELECT is_active FROM suppliers WHERE supplier_id = $1 FOR SHARE", [id]);
  return rows[0];
}

export async function lockMappings(client, supplierId, itemIds) {
  const { rows } = await client.query(`
    SELECT item_id, is_active FROM supplier_items
    WHERE supplier_id = $1 AND item_id = ANY($2::int[])
    ORDER BY item_id FOR SHARE
  `, [supplierId, itemIds]);
  return rows;
}

export async function checkLineTotals(client, items) {
  const { rows } = await client.query(`
    SELECT line.item_id FROM jsonb_to_recordset($1::jsonb) AS line(item_id int, quantity numeric, unit_cost numeric, pricing_quantity numeric)
    WHERE public.purchase_line_total(line.quantity, line.unit_cost, line.pricing_quantity) >= 1000000000000
  `, [JSON.stringify(items)]);
  return rows.map(({ item_id }) => item_id);
}

export async function insert(client, warehouseId, userId, purchase) {
  const { rows } = await client.query(`
    WITH reserved AS (
      SELECT nextval(pg_get_serial_sequence('public.purchases', 'purchase_id'))::int AS id
    )
    INSERT INTO purchases (purchase_id, warehouse_location_id, recorded_by, supplier_id, purchase_date, status, reference_no)
    SELECT id, $1, $2, $3, $4, $5,
      'PO-' || to_char(now() AT TIME ZONE 'Asia/Colombo', 'YYYY') || '-' ||
      lpad(id::text, greatest(6, length(id::text)), '0')
    FROM reserved ON CONFLICT DO NOTHING RETURNING purchase_id
  `, [warehouseId, userId, purchase.supplier_id, purchase.purchase_date, purchase.status]);
  return rows[0]?.purchase_id;
}

export async function updateDraft(client, id, purchase, status) {
  await client.query(`
    UPDATE purchases SET supplier_id = $2, purchase_date = $3, status = $4 WHERE purchase_id = $1
  `, [id, purchase.supplier_id, purchase.purchase_date, status]);
  await client.query("DELETE FROM purchase_items WHERE purchase_id = $1", [id]);
  await insertLines(client, id, purchase.items);
}

export async function insertLines(client, id, items) {
  await client.query(`
    INSERT INTO purchase_items (purchase_id, item_id, quantity, unit_cost, pricing_quantity, line_total)
    SELECT $1, item_id, quantity, unit_cost, pricing_quantity, public.purchase_line_total(quantity, unit_cost, pricing_quantity)
    FROM jsonb_to_recordset($2::jsonb) AS line(item_id int, quantity numeric, unit_cost numeric, pricing_quantity numeric)
  `, [id, JSON.stringify(items)]);
}

export async function setStatus(client, id, status) {
  await client.query("UPDATE purchases SET status = $2 WHERE purchase_id = $1", [id, status]);
}

import pool from "../../../config/db.js";
import { lineProgress, receiptHeaderIssue } from "./purchaseRepository.js";

const eligible = `
  SELECT p.purchase_id,p.reference_no,p.purchase_date::text,p.status,s.supplier_name,l.location_name AS warehouse_name,
    count(*)::int AS total_lines, count(*) FILTER (WHERE pi.confirmed < pi.quantity)::int AS outstanding_lines
  FROM purchases p JOIN suppliers s USING (supplier_id) JOIN locations l ON l.location_id=p.warehouse_location_id
  CROSS JOIN LATERAL (SELECT pi.*,receipt.* ${lineProgress} WHERE pi.purchase_id=p.purchase_id) pi
  WHERE p.warehouse_location_id=$1 AND p.status IN ('ORDERED','PARTIALLY_RECEIVED')
    AND p.purchase_date <= (now() AT TIME ZONE 'Asia/Colombo')::date
    AND NOT ${receiptHeaderIssue(true)}
  GROUP BY p.purchase_id,s.supplier_name,l.location_name
  HAVING bool_and(pi.quantity > 0 AND pi.quantity <> 'NaN' AND pi.recorded <= pi.quantity
    AND pi.recorded = pi.confirmed AND NOT pi.inconsistent)
    AND bool_or(pi.confirmed < pi.quantity)
    AND (p.status='PARTIALLY_RECEIVED') = bool_or(pi.confirmed > 0)
`;

export async function orders(warehouse) {
  return (await pool.query(eligible + " ORDER BY p.purchase_date,p.purchase_id", [warehouse])).rows;
}

const rejection = "EXISTS (SELECT FROM goods_receipt_rejections x WHERE x.goods_receipt_id=r.goods_receipt_id)";
const scope = `FROM goods_receipts r JOIN purchases p USING (purchase_id)
  JOIN suppliers s USING (supplier_id) JOIN locations l ON l.location_id=r.warehouse_location_id
  JOIN users u ON u.user_id=r.received_by LEFT JOIN users c ON c.user_id=r.confirmed_by
  WHERE r.status='CONFIRMED' AND r.warehouse_location_id=$1 AND p.warehouse_location_id=$1`;
const header = `r.*, p.reference_no,p.status AS purchase_status,s.supplier_name,l.location_name AS warehouse_name,
  u.full_name AS received_by_name,c.full_name AS confirmed_by_name,${rejection} AS has_rejections`;

export async function stats(warehouse) {
  return (await pool.query(`WITH eligible AS (${eligible})
    SELECT count(*)::int AS confirmed,count(*) FILTER (WHERE ${rejection})::int AS rejected,
      (SELECT count(*)::int FROM eligible WHERE status='ORDERED') AS awaiting,
      (SELECT count(*)::int FROM eligible WHERE status='PARTIALLY_RECEIVED') AS partial
    ${scope}`, [warehouse])).rows[0];
}

export async function list(warehouse, { page, limit, search, supplierId, reference, from, to, rejected }) {
  const { rows } = await pool.query(`
    WITH filtered AS (
      SELECT ${header} ${scope}
        AND (strpos(lower(concat_ws(' ',r.receipt_reference,p.reference_no,s.supplier_name,u.full_name)),lower($2))>0)
        AND ($3::int IS NULL OR p.supplier_id=$3) AND strpos(lower(p.reference_no),lower($4))>0
        AND ($5::date IS NULL OR (r.received_at AT TIME ZONE 'Asia/Colombo')::date >= $5)
        AND ($6::date IS NULL OR (r.received_at AT TIME ZONE 'Asia/Colombo')::date <= $6)
        AND ($7::boolean IS NULL OR ${rejection}=$7)
    ), page AS (
      SELECT f.*,(SELECT count(*)::int FROM (
        SELECT purchase_item_id FROM goods_receipt_items WHERE goods_receipt_id=f.goods_receipt_id
        UNION SELECT purchase_item_id FROM goods_receipt_rejections WHERE goods_receipt_id=f.goods_receipt_id
      ) lines) AS item_count FROM filtered f ORDER BY received_at DESC,goods_receipt_id DESC LIMIT $8 OFFSET $9
    )
    SELECT (SELECT count(*)::int FROM filtered) AS total,
      coalesce(jsonb_agg(page ORDER BY received_at DESC,goods_receipt_id DESC),'[]') AS receipts FROM page
  `, [warehouse, search, supplierId, reference, from, to, rejected, limit, (page - 1) * limit]);
  return { ...rows[0], page, limit };
}

export async function details(warehouse, { id, purchase }, client = pool) {
  const { rows } = await client.query(`
    SELECT ${header}, (
      SELECT jsonb_build_object('total_lines',count(*),
        'completed_lines',count(*) FILTER (WHERE receipt.confirmed >= pi.quantity))
      ${lineProgress} WHERE pi.purchase_id=p.purchase_id
    ) AS purchase_progress, (
      SELECT jsonb_agg(jsonb_build_object(
        'purchase_item_id',pi.purchase_item_id,'item_id',i.item_id,'item_code',i.item_code,'item_name',i.item_name,
        'unit',unit.abbreviation,'accepted_quantity',coalesce(a.qty,0)::text,
        'rejected_quantity',coalesce(x.rejected_quantity,0)::text,
        'delivered_quantity',(coalesce(a.qty,0)+coalesce(x.rejected_quantity,0))::text,
        'rejection_reason',x.rejection_reason,'rejection_note',x.rejection_note
      ) ORDER BY pi.purchase_item_id)
      FROM purchase_items pi JOIN items i USING (item_id) JOIN units unit USING (unit_id)
      LEFT JOIN LATERAL (SELECT sum(received_quantity) qty FROM goods_receipt_items
        WHERE goods_receipt_id=r.goods_receipt_id AND purchase_item_id=pi.purchase_item_id) a ON true
      LEFT JOIN goods_receipt_rejections x ON x.goods_receipt_id=r.goods_receipt_id AND x.purchase_item_id=pi.purchase_item_id
      WHERE pi.purchase_id=r.purchase_id AND (a.qty IS NOT NULL OR x.rejected_quantity IS NOT NULL)
    ) AS items, ARRAY(SELECT movement_id::text FROM stock_movements WHERE location_id=$1
      AND reference_type='GOODS_RECEIPT' AND reference_id=r.goods_receipt_id ORDER BY movement_id) AS movements
    ${scope} AND ($2::int IS NULL OR r.goods_receipt_id=$2) AND ($3::int IS NULL OR p.purchase_id=$3)
    ORDER BY r.confirmed_at DESC,r.goods_receipt_id DESC`, [warehouse, id, purchase]);
  return rows;
}

export async function transactionTime(client = pool) {
  return (await client.query("SELECT now() AS instant")).rows[0].instant;
}

export async function lockLines(client, id) {
  await client.query("SELECT purchase_item_id FROM purchase_items WHERE purchase_id=$1 ORDER BY purchase_item_id FOR UPDATE", [id]);
}

export async function replay(client, key) {
  // Serialize even when the same key is concurrently submitted for two different orders.
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [key]);
  return (await client.query("SELECT request_hash,result FROM goods_receipt_confirmations WHERE confirmation_request_id=$1", [key])).rows[0];
}

export async function remember(client, key, hash, result) {
  await client.query(`INSERT INTO goods_receipt_confirmations (confirmation_request_id,goods_receipt_id,request_hash,result)
    VALUES ($1,$2,$3,$4)`, [key, result.goods_receipt_id, hash, result]);
}

export async function insert(client, warehouse, user, input) {
  const { rows } = await client.query(`
    WITH reserved AS (SELECT nextval(pg_get_serial_sequence('public.goods_receipts','goods_receipt_id'))::int AS id)
    INSERT INTO goods_receipts (goods_receipt_id,purchase_id,warehouse_location_id,received_by,confirmed_by,
      receipt_reference,received_at,confirmed_at,status)
    SELECT id,$1,$2,$3,$3,'GRN-' || to_char(now() AT TIME ZONE 'Asia/Colombo','YYYY') || '-' ||
      lpad(id::text,greatest(6,length(id::text)),'0'),$4,now(),'CONFIRMED' FROM reserved RETURNING goods_receipt_id
  `, [input.purchase_id, warehouse, user, input.received_at]);
  return rows[0].goods_receipt_id;
}

export async function post(client, id, warehouse, user, items) {
  const lines = `jsonb_to_recordset($2::jsonb) AS line(purchase_item_id int, accepted_quantity numeric,
    rejected_quantity numeric,rejection_reason text,rejection_note text)`;
  const args = [id, JSON.stringify(items)];
  await client.query(`INSERT INTO goods_receipt_items (goods_receipt_id,purchase_item_id,received_quantity)
    SELECT $1,purchase_item_id,accepted_quantity FROM ${lines} WHERE accepted_quantity>0`, args);
  await client.query(`INSERT INTO goods_receipt_rejections
    (goods_receipt_id,purchase_item_id,rejected_quantity,rejection_reason,rejection_note)
    SELECT $1,purchase_item_id,rejected_quantity,rejection_reason,rejection_note FROM ${lines} WHERE rejected_quantity>0`, args);
  if (!items.some((line) => line.accepted_quantity !== "0.00")) return;
  await client.query(`INSERT INTO stock_balances (location_id,item_id,quantity_on_hand,updated_at)
    SELECT $1,item_id,sum(accepted_quantity),now() FROM ${lines} JOIN purchase_items USING (purchase_item_id)
    WHERE accepted_quantity>0 GROUP BY item_id ORDER BY item_id
    ON CONFLICT (location_id,item_id) DO UPDATE SET
    quantity_on_hand=stock_balances.quantity_on_hand + EXCLUDED.quantity_on_hand,updated_at=now()`, [warehouse, args[1]]);
  await client.query(`INSERT INTO stock_movements
    (reference_id,location_id,performed_by,item_id,quantity_change,movement_type,reference_type,created_at)
    SELECT $1,$3,$4,item_id,accepted_quantity,'PURCHASE_RECEIPT','GOODS_RECEIPT',now()
    FROM ${lines} JOIN purchase_items USING (purchase_item_id) WHERE accepted_quantity>0 ORDER BY item_id`,
  [...args, warehouse, user]);
}

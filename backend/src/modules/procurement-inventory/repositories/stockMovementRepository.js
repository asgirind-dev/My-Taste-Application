import { warehouse, context, snapshot } from "./inventoryRepository.js";

const history = `${warehouse}, history AS (
  SELECT m.*, CASE
    WHEN quantity_change IS NULL OR quantity_change=0 OR abs(quantity_change)>='Infinity'::numeric THEN 'INVALID'
    WHEN quantity_change>0 THEN 'INCOMING' ELSE 'OUTGOING' END AS direction
  FROM warehouse w JOIN stock_movements m ON m.location_id=w.location_id WHERE w.authorized
)`;

export function readMovementSummary(location, user) {
  return snapshot(`${history}
    SELECT ${context}, to_jsonb(counts) AS summary,
      ARRAY(SELECT DISTINCT movement_type FROM history ORDER BY movement_type) AS movement_types,
      ARRAY(SELECT DISTINCT reference_type FROM history ORDER BY reference_type) AS reference_types
    FROM warehouse w CROSS JOIN (
      SELECT count(*)::int AS total, count(*) FILTER (WHERE direction='INCOMING')::int AS incoming,
        count(*) FILTER (WHERE direction='OUTGOING')::int AS outgoing,
        count(*) FILTER (WHERE direction='INVALID')::int AS invalid_count FROM history
    ) counts`, [location, user]);
}

// Enrich only the selected page. A receipt reference is valid for an accepted line
// of this item on the same warehouse purchase. Restricted readers get no GRN number.
const resolved = `resolved AS (
  SELECT m.*, g.receipt_reference, EXISTS (
    SELECT FROM permissions WHERE admin OR (location_id=m.location_id AND procurement)
  ) AS can_read_grn,
  CASE WHEN reference_type IS NULL THEN 'NO_TYPE'
    WHEN reference_type='OPENING_BALANCE' THEN 'OPENING_BALANCE'
    WHEN reference_type<>'GOODS_RECEIPT' THEN 'UNSUPPORTED'
    WHEN reference_id IS NULL THEN 'NO_ID'
    WHEN g.goods_receipt_id IS NULL OR lines.matches IS NULL THEN 'UNRESOLVED'
    WHEN NOT lines.matches OR direction<>'INCOMING' THEN 'QUANTITY_MISMATCH'
    ELSE 'RESOLVED' END AS reference_state
  FROM selected m
  LEFT JOIN goods_receipts g ON m.movement_type='PURCHASE_RECEIPT' AND m.reference_type='GOODS_RECEIPT'
    AND g.goods_receipt_id=m.reference_id AND g.warehouse_location_id=m.location_id AND g.status='CONFIRMED'
  LEFT JOIN LATERAL (
    SELECT bool_or(ri.received_quantity=m.quantity_change) AS matches
    FROM goods_receipt_items ri JOIN purchase_items pi USING (purchase_item_id)
    JOIN purchases p ON p.purchase_id=pi.purchase_id
    WHERE ri.goods_receipt_id=g.goods_receipt_id AND p.purchase_id=g.purchase_id
      AND p.warehouse_location_id=m.location_id AND pi.item_id=m.item_id AND ri.received_quantity>0
  ) lines ON true
), records AS (
  SELECT m.movement_id::text AS movement_id, m.item_id, i.item_code, i.item_name, i.item_type,
    i.is_active AS item_is_active, c.category_name, u.unit_name, u.abbreviation AS unit_abbreviation,
    m.movement_type, m.quantity_change::text AS quantity_change, m.direction, m.created_at,
    m.performed_by, actor.full_name AS performed_by_name, m.reference_type, m.reference_id, m.reference_state,
    CASE WHEN m.reference_state='RESOLVED' AND m.can_read_grn THEN m.receipt_reference END AS receipt_reference,
    m.reference_state='RESOLVED' AND m.can_read_grn AS can_view_receipt
  FROM resolved m JOIN items i USING (item_id) JOIN units u USING (unit_id)
  JOIN item_categories c USING (category_id) JOIN users actor ON actor.user_id=m.performed_by
)`;

export function readMovements(location, user, filters) {
  const { item_id, search, direction, movement_type, reference_type, missing_reference_type,
    from_date, to_date, page, limit, sort } = filters;
  const order = sort === "oldest" ? "ASC" : "DESC";
  return snapshot(`${history}, matching AS (
    SELECT m.* FROM history m JOIN items i USING (item_id)
    WHERE ($3::int IS NULL OR m.item_id=$3)
      AND (strpos(lower(i.item_name),lower($4))>0 OR strpos(lower(i.item_code),lower($4))>0)
      AND ($5='ALL' OR m.direction=$5)
      AND ($6::text IS NULL OR m.movement_type=$6)
      AND ($7::text IS NULL OR m.reference_type=$7)
      AND (NOT $8::boolean OR m.reference_type IS NULL)
      AND ($9::date IS NULL OR m.created_at >= $9::date::timestamp AT TIME ZONE 'Asia/Colombo')
      AND ($10::date IS NULL OR m.created_at < ($10::date+1)::timestamp AT TIME ZONE 'Asia/Colombo')
  ), selected AS (
    SELECT * FROM matching ORDER BY created_at ${order}, movement_id ${order} LIMIT $11 OFFSET $12
  ), ${resolved}
  SELECT ${context}, (SELECT count(*)::int FROM matching) AS total,
    ARRAY(SELECT to_jsonb(r) FROM records r ORDER BY created_at ${order}, movement_id::bigint ${order}) AS movements
  FROM warehouse w`, [location, user, item_id, search, direction, movement_type, reference_type,
    missing_reference_type === "true", from_date, to_date, limit, (page - 1) * limit]);
}

export function readMovement(location, user, id) {
  return snapshot(`${history}, selected AS (
    SELECT * FROM history WHERE movement_id=$3::bigint
  ), ${resolved}
  SELECT ${context}, (SELECT to_jsonb(r) FROM records r) AS movement FROM warehouse w`, [location, user, id]);
}

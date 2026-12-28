import pool from "../../../config/db.js";
import { THRESHOLD_EXCLUDED_ITEM_TYPES } from "../../../../../shared/itemThresholds.mjs";

// All reads recheck the role/feature pair in the snapshot that supplies the data.
export const warehouse = `WITH permissions AS (
      SELECT a.location_id, r.role_name='SYSTEM_ADMIN' AS admin,
        r.role_name='PROCUREMENT_OFFICER' AND f.feature_code='PROCUREMENT_GRN' AS procurement,
        r.role_name='INVENTORY_CONTROLLER' AND f.feature_code IN ('STOCK_TRANSFERS','STOCK_ADJUSTMENTS') AS inventory
      FROM users u
      JOIN user_assignments a ON a.user_id=u.user_id AND a.is_active
      JOIN roles r ON r.role_id=a.role_id
      LEFT JOIN location_features lf ON lf.location_id=a.location_id AND lf.is_enabled
      LEFT JOIN features f ON f.feature_id=lf.feature_id
      WHERE u.user_id=$2 AND u.account_status='ACTIVE'
    ), warehouse AS (
      SELECT l.location_id, l.location_code, l.location_name, EXISTS (
        SELECT FROM permissions WHERE admin OR (location_id=l.location_id AND (procurement OR inventory))
      ) AS authorized
      FROM locations l WHERE l.location_id=$1 AND l.location_code='WH-01'
        AND l.location_type='WAREHOUSE' AND l.is_active
    )`;
const inventory = `${warehouse}, catalog AS (
      SELECT i.item_id, i.item_code, i.item_name, i.item_type, i.is_active,
        i.category_id, c.category_name, i.unit_id, u.unit_name, b.updated_at, u.abbreviation AS unit, b.quantity_on_hand AS qty, t.minimum_quantity AS minimum,
        CASE WHEN i.item_type=ANY($3::text[]) THEN 'NOT_APPLICABLE'
             WHEN t.item_id IS NULL THEN 'NOT_CONFIGURED' ELSE 'CONFIGURED' END AS threshold_state,
        b.item_id IS NULL AS missing
      FROM warehouse w CROSS JOIN items i
      JOIN item_categories c ON c.category_id=i.category_id
      JOIN units u ON u.unit_id=i.unit_id
      LEFT JOIN stock_balances b ON b.location_id=w.location_id AND b.item_id=i.item_id
      LEFT JOIN stock_thresholds t ON t.location_id=w.location_id AND t.item_id=i.item_id
        AND i.item_type<>ALL($3::text[])
      WHERE w.authorized AND ($4::int IS NULL OR i.item_id=$4)
    ), inventory AS (
      SELECT *, CASE
        WHEN (NOT missing AND (qty IS NULL OR qty < 0 OR qty >= 'Infinity'::numeric)) OR
          (threshold_state='CONFIGURED' AND (minimum IS NULL OR minimum < 0 OR minimum >= 'Infinity'::numeric))
          THEN 'INVALID'
        WHEN missing THEN 'NO_BALANCE_RECORDED'
        WHEN qty=0 THEN 'OUT_OF_STOCK'
        WHEN qty<=minimum THEN 'LOW_STOCK'
        ELSE 'IN_STOCK' END AS stock_status
      FROM catalog
    )`;
const population = "(is_active OR (NOT missing AND qty IS DISTINCT FROM 0))";

export async function snapshot(statement, params) {
  const { rows } = await pool.query(statement, params);
  return rows[0];
}

export function readOverview(locationId, userId) {
  return snapshot(`${inventory}, classified AS (
      SELECT * FROM inventory WHERE ${population}
    ), recorded AS (
      SELECT item_id, item_code, item_name, item_type, category_name, unit, is_active,
        qty::text AS quantity_on_hand, minimum::text AS minimum_quantity, threshold_state, stock_status,
        CASE WHEN stock_status='LOW_STOCK' THEN (minimum-qty)::text END AS shortfall
      FROM classified WHERE NOT missing
    ), counts AS (
      SELECT count(*) FILTER (WHERE NOT missing)::int AS inventory_items,
        count(*) FILTER (WHERE missing)::int AS missing_records,
        count(*) FILTER (WHERE stock_status='IN_STOCK')::int AS in_stock,
        count(*) FILTER (WHERE stock_status='LOW_STOCK')::int AS low_stock,
        count(*) FILTER (WHERE stock_status='OUT_OF_STOCK')::int AS out_of_stock,
        count(*) FILTER (WHERE NOT missing AND threshold_state='NOT_CONFIGURED')::int AS threshold_warnings
      FROM classified
    )
    SELECT w.authorized, to_jsonb(w)-'authorized' AS warehouse, statement_timestamp() AS retrieved_at,
      EXISTS (SELECT FROM classified WHERE stock_status='INVALID') AS invalid,
      to_jsonb(counts) || jsonb_build_object('stock_alerts', low_stock+out_of_stock) AS stats,
      ARRAY(SELECT to_jsonb(r) FROM recorded r ORDER BY item_name,item_id LIMIT 8) AS items,
      ARRAY(SELECT to_jsonb(r) FROM recorded r WHERE stock_status IN ('LOW_STOCK','OUT_OF_STOCK')
        ORDER BY (stock_status='OUT_OF_STOCK') DESC,item_name,item_id LIMIT 5) AS alerts,
      ARRAY(SELECT to_jsonb(r) FROM recorded r WHERE threshold_state='NOT_CONFIGURED'
        ORDER BY item_name,item_id LIMIT 3) AS warnings
    FROM warehouse w CROSS JOIN counts
  `, [locationId, userId, THRESHOLD_EXCLUDED_ITEM_TYPES, null]);
}

const order = {
  item_name_asc: "item_name",
  item_name_desc: "item_name DESC",
  item_code_asc: "item_code, item_name",
  item_code_desc: "item_code DESC, item_name",
  updated_asc: "updated_at NULLS LAST, item_name",
  updated_desc: "updated_at DESC NULLS LAST, item_name",
  stock_priority: `CASE stock_status WHEN 'OUT_OF_STOCK' THEN 1 WHEN 'LOW_STOCK' THEN 2
    WHEN 'NO_BALANCE_RECORDED' THEN 3 ELSE 4 END, item_name`,
};

const fields = `item_id, item_code, item_name, item_type, category_id, category_name,
  unit_id, unit_name, unit AS unit_abbreviation, is_active, NOT missing AS has_stock_balance,
  qty::text AS quantity_on_hand, minimum::text AS minimum_quantity, threshold_state, stock_status, updated_at`;
export const context = "w.authorized, to_jsonb(w)-'authorized' AS warehouse, statement_timestamp() AS retrieved_at";

export function readItems(locationId, userId, filters) {
  const { search, category_id, item_type, activation, stock_status, threshold_state, sort, page, limit } = filters;
  // strpos treats %, _ and backslashes literally. Only fixed ordering expressions enter SQL.
  return snapshot(`${inventory}, eligible AS (
    SELECT * FROM inventory
    WHERE CASE $5 WHEN 'DEFAULT' THEN ${population} WHEN 'ALL' THEN true ELSE is_active=($5='ACTIVE') END
      AND ($6::int IS NULL OR category_id=$6)
      AND ($7::text IS NULL OR item_type=$7)
      AND ($8='ALL' OR threshold_state=$8)
      AND (strpos(lower(item_name),lower($9))>0 OR strpos(lower(item_code),lower($9))>0)
  ), matching AS (
    SELECT * FROM eligible WHERE $10='ALL' OR ($10='RECORDED' AND NOT missing) OR stock_status=$10
  )
  SELECT ${context}, EXISTS (SELECT FROM eligible WHERE stock_status='INVALID') AS invalid,
    (SELECT count(*)::int FROM matching) AS total,
    ARRAY(SELECT to_jsonb(r) FROM (
      SELECT ${fields} FROM matching ORDER BY ${order[sort]}, item_id LIMIT $11 OFFSET $12
    ) r) AS items
  FROM warehouse w`, [locationId, userId, THRESHOLD_EXCLUDED_ITEM_TYPES, null, activation,
    category_id, item_type, threshold_state, search, stock_status, limit, (page - 1) * limit]);
}

export function readItem(locationId, userId, id) {
  return snapshot(`${inventory}
    SELECT ${context}, r.stock_status='INVALID' AS invalid, to_jsonb(r) AS item
    FROM warehouse w LEFT JOIN (
      SELECT ${fields}, (qty-minimum)::text AS difference_from_minimum FROM inventory
    ) r ON true`, [locationId, userId, THRESHOLD_EXCLUDED_ITEM_TYPES, id]);
}

export function readOptions(locationId, userId) {
  return snapshot(`${warehouse}
    SELECT ${context}, ARRAY(SELECT jsonb_build_object('category_id',category_id,'category_name',category_name)
      FROM item_categories WHERE w.authorized ORDER BY category_name, category_id) AS categories
    FROM warehouse w`, [locationId, userId]);
}

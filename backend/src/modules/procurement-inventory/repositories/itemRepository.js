import pool from "../../../config/db.js";
import { THRESHOLD_EXCLUDED_ITEM_TYPES } from "../../../../../shared/itemThresholds.mjs";

export async function findAllUnits() {
  const { rows } = await pool.query("SELECT unit_id, unit_name, abbreviation FROM units ORDER BY unit_name");
  return rows;
}

export async function findAllCategories() {
  const { rows } = await pool.query("SELECT category_id, category_name FROM item_categories ORDER BY category_name");
  return rows;
}

export async function findCategories(client, category) {
  const { rows } = typeof category === "number"
    ? await client.query("SELECT category_id FROM item_categories WHERE category_id = $1 FOR KEY SHARE", [category])
    : await client.query("SELECT category_id FROM item_categories WHERE lower(category_name) = lower($1) FOR KEY SHARE", [category]);
  return rows;
}

export async function findUnits(client, unit) {
  const { rows } = typeof unit === "number"
    ? await client.query("SELECT unit_id FROM units WHERE unit_id = $1 FOR KEY SHARE", [unit])
    : await client.query("SELECT unit_id FROM units WHERE lower(abbreviation) = lower($1) FOR KEY SHARE", [unit]);
  return rows;
}

export async function findWarehouse(client, code) {
  const { rows } = await client.query(
    "SELECT location_id FROM locations WHERE location_code = $1 AND is_active",
    [code],
  );
  return rows;
}

export async function findLocation(client, locationId) {
  const { rows } = await client.query(
    "SELECT location_id FROM locations WHERE location_id = $1 FOR KEY SHARE",
    [locationId],
  );
  return rows[0];
}

const itemDetails = `
  SELECT i.item_id, i.item_code, i.item_name, i.item_type, i.is_active,
         i.category_id, i.unit_id, c.category_name AS category, u.abbreviation AS unit,
         t.minimum_quantity AS threshold, t.minimum_quantity, $1::integer AS warehouse_location_id
  FROM items i
  LEFT JOIN item_categories c ON c.category_id = i.category_id
  LEFT JOIN units u ON u.unit_id = i.unit_id
  LEFT JOIN stock_thresholds t ON t.item_id = i.item_id AND t.location_id = $1
    AND i.item_type <> ALL($3::text[])
`;

export async function findAllItems(warehouseId, activeOnly) {
  const { rows } = await pool.query(
    `${itemDetails} WHERE (NOT $2::boolean OR i.is_active) ORDER BY i.item_id`,
    [warehouseId, activeOnly, THRESHOLD_EXCLUDED_ITEM_TYPES],
  );
  return rows;
}

export async function findItemById(client, itemId, warehouseId) {
  const { rows } = await client.query(`${itemDetails} WHERE i.item_id = $2`, [warehouseId, itemId, THRESHOLD_EXCLUDED_ITEM_TYPES]);
  return rows[0];
}

export async function lockItem(client, itemId) {
  const { rows } = await client.query(
    "SELECT unit_id, item_type FROM items WHERE item_id = $1 FOR UPDATE",
    [itemId],
  );
  return rows[0];
}

export async function hasOperationalHistory(client, itemId) {
  const { rows } = await client.query(`
    SELECT EXISTS (
      SELECT 1 FROM purchase_items WHERE item_id = $1
      UNION ALL SELECT 1 FROM sale_items WHERE item_id = $1
      UNION ALL SELECT 1 FROM stock_movements WHERE item_id = $1
      UNION ALL SELECT 1 FROM stock_balances WHERE item_id = $1
      UNION ALL SELECT 1 FROM stock_adjustments WHERE item_id = $1
      UNION ALL SELECT 1 FROM stock_request_items WHERE item_id = $1
      UNION ALL SELECT 1 FROM stock_transfer_items WHERE item_id = $1
      UNION ALL SELECT 1 FROM bakery_production_items WHERE item_id = $1
      UNION ALL SELECT 1 FROM bakery_production_plan_items WHERE item_id = $1
      UNION ALL SELECT 1 FROM bakery_wastage WHERE item_id = $1
    ) AS has_history
  `, [itemId]);
  return rows[0].has_history;
}

export async function createItem(client, { item_code, item_name, category_id, item_type, unit_id }) {
  const { rows } = await client.query(`
    INSERT INTO items (item_code, item_name, category_id, item_type, unit_id)
    VALUES ($1, $2, $3, $4, $5)
    RETURNING item_id
  `, [item_code, item_name, category_id, item_type, unit_id]);
  return rows[0];
}

export async function updateItem(client, itemId, { item_code, item_name, category_id, item_type, unit_id }) {
  await client.query(`
    UPDATE items
    SET item_code = $1, item_name = $2, category_id = $3, item_type = $4, unit_id = $5
    WHERE item_id = $6
  `, [item_code, item_name, category_id, item_type, unit_id, itemId]);
}

export async function updateItemStatus(itemId, isActive) {
  const { rows } = await pool.query(
    "UPDATE items SET is_active = $2 WHERE item_id = $1 RETURNING *",
    [itemId, isActive],
  );
  return rows[0];
}

export async function findItemThresholds(itemId) {
  const { rows } = await pool.query(`
    SELECT t.threshold_id, t.location_id, t.item_id, t.minimum_quantity,
           l.location_code, l.location_name
    FROM items i
    LEFT JOIN stock_thresholds t ON t.item_id = i.item_id AND i.item_type <> ALL($2::text[])
    LEFT JOIN locations l ON l.location_id = t.location_id
    WHERE i.item_id = $1
    ORDER BY l.location_name, t.location_id
  `, [itemId, THRESHOLD_EXCLUDED_ITEM_TYPES]);
  return rows.length ? rows.filter((row) => row.threshold_id !== null) : null;
}

export async function hasThresholdsOutsideLocation(client, itemId, locationId) {
  const { rows } = await client.query(`
    SELECT EXISTS (
      SELECT 1 FROM stock_thresholds WHERE item_id = $1 AND location_id <> $2
    ) AS has_thresholds
  `, [itemId, locationId]);
  return rows[0].has_thresholds;
}

export async function upsertStockThreshold(client, itemId, locationId, minimumQuantity) {
  const { rows } = await client.query(`
    INSERT INTO stock_thresholds (location_id, item_id, minimum_quantity)
    VALUES ($1, $2, $3)
    ON CONFLICT (location_id, item_id)
    DO UPDATE SET minimum_quantity = EXCLUDED.minimum_quantity
    RETURNING threshold_id, location_id, item_id, minimum_quantity
  `, [locationId, itemId, minimumQuantity]);
  return rows[0];
}

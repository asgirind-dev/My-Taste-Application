import pool from "../../../config/db.js";
import { PURCHASABLE_ITEM_TYPES } from "../../../../../shared/supplierItems.mjs";

export async function lockSupplier(client, supplierId) {
  const { rowCount } = await client.query(
    "SELECT supplier_id FROM public.suppliers WHERE supplier_id = $1 FOR NO KEY UPDATE",
    [supplierId],
  );
  return rowCount > 0;
}

export async function findSupplierItems(supplierId, client = pool) {
  const { rows } = await client.query(`
    SELECT s.supplier_id, s.supplier_name, s.contact_number, s.email, s.address, s.is_active,
           COALESCE(jsonb_agg(jsonb_build_object(
             'supplier_item_id', si.supplier_item_id,
             'item_id', si.item_id, 'item_code', i.item_code, 'item_name', i.item_name,
             'item_type', i.item_type, 'unit', u.abbreviation,
             'item_description', si.item_description, 'unit_cost', si.unit_cost::text,
             'pricing_quantity', si.pricing_quantity::text, 'is_active', si.is_active,
             'item_is_active', i.is_active, 'item_is_eligible', i.item_type = ANY($2::text[]),
             'created_at', si.created_at, 'updated_at', si.updated_at
           ) ORDER BY si.item_id) FILTER (WHERE si.item_id IS NOT NULL), '[]'::jsonb) AS items
    FROM public.suppliers s
    LEFT JOIN public.supplier_items si ON si.supplier_id = s.supplier_id
    LEFT JOIN public.items i ON i.item_id = si.item_id
    LEFT JOIN public.units u ON u.unit_id = i.unit_id
    WHERE s.supplier_id = $1
    GROUP BY s.supplier_id
  `, [supplierId, PURCHASABLE_ITEM_TYPES]);
  return rows[0];
}

export async function lockAssignmentItems(client, itemIds) {
  const { rows } = await client.query(`
    SELECT item_id, is_active, item_type
    FROM public.items
    WHERE item_id = ANY($1::integer[])
    ORDER BY item_id
    FOR SHARE
  `, [itemIds]);
  return rows;
}

export async function replaceActiveItems(client, supplierId, items) {
  await client.query(`
    UPDATE public.supplier_items
    SET is_active = FALSE, updated_at = clock_timestamp()
    WHERE supplier_id = $1 AND is_active AND item_id <> ALL($2::integer[])
  `, [supplierId, items.map(({ item_id }) => item_id)]);
  if (items.length) {
    await client.query(`
      INSERT INTO public.supplier_items AS si (supplier_id, item_id, item_description, unit_cost, pricing_quantity)
      SELECT $1, assignment.item_id, assignment.item_description, assignment.unit_cost, assignment.pricing_quantity
      FROM jsonb_to_recordset($2::jsonb) AS assignment(item_id integer, item_description text, unit_cost numeric, pricing_quantity numeric)
      ON CONFLICT (supplier_id, item_id) DO UPDATE
      SET item_description = EXCLUDED.item_description, unit_cost = EXCLUDED.unit_cost,
          pricing_quantity = EXCLUDED.pricing_quantity, is_active = TRUE, updated_at = clock_timestamp()
      WHERE NOT si.is_active OR si.item_description IS DISTINCT FROM EXCLUDED.item_description
         OR si.unit_cost IS DISTINCT FROM EXCLUDED.unit_cost
         OR si.pricing_quantity IS DISTINCT FROM EXCLUDED.pricing_quantity
    `, [supplierId, JSON.stringify(items)]);
  }
}

export async function findPurchasingSuppliers(itemId) {
  const { rows } = await pool.query(`
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'supplier_id', s.supplier_id, 'supplier_name', s.supplier_name,
             'supplier_item_id', si.supplier_item_id, 'item_description', si.item_description, 'unit_cost', si.unit_cost::text,
             'pricing_quantity', si.pricing_quantity::text
           ) ORDER BY s.supplier_name, s.supplier_id) FILTER (WHERE s.supplier_id IS NOT NULL), '[]'::jsonb) AS suppliers
    FROM public.items i
    LEFT JOIN public.supplier_items si ON si.item_id = i.item_id AND si.is_active
      AND i.is_active AND i.item_type = ANY($2::text[])
    LEFT JOIN public.suppliers s ON s.supplier_id = si.supplier_id AND s.is_active
    WHERE i.item_id = $1
    GROUP BY i.item_id
  `, [itemId, PURCHASABLE_ITEM_TYPES]);
  return rows[0]?.suppliers;
}

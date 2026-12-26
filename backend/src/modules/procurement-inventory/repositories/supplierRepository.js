import pool from "../../../config/db.js";
import { PURCHASABLE_ITEM_TYPES } from "../../../../../shared/supplierItems.mjs";

// Get all suppliers
export const findAllSuppliers = async () => {
  const query = `
    SELECT
      supplier_id,
      supplier_name,
      contact_number,
      email,
      address,
      is_active
    FROM suppliers
    ORDER BY supplier_id ASC;
  `;

  const result = await pool.query(query);

  return result.rows;
};

export async function findSuppliersWithItemSummaries() {
  const { rows } = await pool.query(`
    WITH summaries AS (
      SELECT si.supplier_id, count(*)::integer AS active_count,
             count(*) FILTER (WHERE i.is_active AND i.item_type = ANY($1::text[]))::integer AS available_count,
             array_agg(DISTINCT i.item_type ORDER BY i.item_type)
               FILTER (WHERE i.is_active AND i.item_type = ANY($1::text[])) AS item_types
      FROM public.supplier_items si
      JOIN public.items i ON i.item_id = si.item_id
      WHERE si.is_active
      GROUP BY si.supplier_id
    )
    SELECT s.supplier_id, s.supplier_name, s.contact_number, s.email, s.address, s.is_active,
           jsonb_build_object(
             'active_count', COALESCE(summary.active_count, 0),
             'available_count', COALESCE(summary.available_count, 0),
             'item_types', COALESCE(summary.item_types, ARRAY[]::varchar[])
           ) AS supplied_items_summary
    FROM public.suppliers s
    LEFT JOIN summaries summary ON summary.supplier_id = s.supplier_id
    ORDER BY s.supplier_id
  `, [PURCHASABLE_ITEM_TYPES]);
  return rows;
}

// Get supplier by ID
export const findSupplierById = async (supplierId, client = pool) => {
  const query = `
    SELECT
      supplier_id,
      supplier_name,
      contact_number,
      email,
      address,
      is_active
    FROM suppliers
    WHERE supplier_id = $1;
  `;

  const result = await client.query(query, [supplierId]);

  return result.rows[0] || null;
};

export async function lockSupplierName(client, name) {
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
    [`procurement:supplier:${name}`],
  );
}

export async function findDuplicateCandidates(client, excludedId) {
  const { rows } = await client.query(`
    SELECT supplier_name, contact_number, email, is_active
    FROM suppliers
    WHERE supplier_id IS DISTINCT FROM $1::integer
      AND (contact_number IS NOT NULL OR email IS NOT NULL)
    ORDER BY is_active, supplier_id;
  `, [excludedId]);
  return rows;
}

// Create supplier
export const createSupplier = async ({
  supplier_name,
  contact_number,
  email,
  address,
}, client) => {
  const query = `
    INSERT INTO suppliers (
      supplier_name,
      contact_number,
      email,
      address
    )
    VALUES ($1, $2, $3, $4)
    RETURNING
      supplier_id,
      supplier_name,
      contact_number,
      email,
      address,
      is_active;
  `;

  const values = [
    supplier_name,
    contact_number,
    email,
    address,
  ];

  const result = await client.query(query, values);

  return result.rows[0];
};

// Update supplier details
export const updateSupplier = async (
  supplierId,
  {
    supplier_name,
    contact_number,
    email,
    address,
  },
  client,
) => {
  const query = `
    UPDATE suppliers
    SET
      supplier_name = $1,
      contact_number = $2,
      email = $3,
      address = $4
    WHERE supplier_id = $5
    RETURNING
      supplier_id,
      supplier_name,
      contact_number,
      email,
      address,
      is_active;
  `;

  const values = [
    supplier_name,
    contact_number,
    email,
    address,
    supplierId,
  ];

  const result = await client.query(query, values);

  return result.rows[0] || null;
};

// Activate / Deactivate supplier
export const updateSupplierStatus = async (
  supplierId,
  isActive
) => {
  const query = `
    UPDATE suppliers
    SET is_active = $1
    WHERE supplier_id = $2
    RETURNING
      supplier_id,
      supplier_name,
      contact_number,
      email,
      address,
      is_active;
  `;

  const result = await pool.query(query, [
    isActive,
    supplierId,
  ]);

  return result.rows[0] || null;
};

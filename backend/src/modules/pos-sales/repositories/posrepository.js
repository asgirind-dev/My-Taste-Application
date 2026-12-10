import pool from "../../../config/db.js";

export async function findProductsByLocation(locationId) {
  const { rows } = await pool.query(
    `
    SELECT
      i.item_id,
      i.item_code,
      i.item_name,
      COALESCE(ic.category_name, 'General') AS category_name,
      COALESCE(lp.selling_price, 0)::numeric AS selling_price,
      COALESCE(sb.quantity_on_hand, 0)::int AS available_stock
    FROM items i
    LEFT JOIN item_categories ic ON i.category_id = ic.category_id
    LEFT JOIN location_prices lp
      ON i.item_id = lp.item_id
      AND lp.location_id = $1
      AND lp.is_active = TRUE
    LEFT JOIN stock_balances sb
      ON i.item_id = sb.item_id
      AND sb.location_id = $1
    WHERE i.is_active = TRUE
      AND i.item_code NOT LIKE 'RAW-%'
      AND i.item_code NOT LIKE 'PKG-%'
      AND i.item_code NOT LIKE 'VEG-%'
      AND i.item_code NOT LIKE 'DAI-%'
      AND i.item_code NOT LIKE 'OIL-%'
      AND i.item_code NOT LIKE 'CLN-%'
      AND i.item_code NOT LIKE 'MEA-%'
      AND i.item_code NOT LIKE 'GRN-%'
      AND i.item_code NOT LIKE 'SPC-%'
    ORDER BY category_name, i.item_name
    `,
    [locationId]
  );

  return rows;
}

export async function insertSale(client, {
  locationId,
  cashierId,
  receiptNumber,
  subtotal,
  totalAmount,
}) {
  const { rows } = await client.query(
    `
    INSERT INTO sales (
      location_id,
      cashier_id,
      receipt_number,
      subtotal,
      total_amount,
      sale_status
    )
    VALUES ($1, $2, $3, $4, $5, 'COMPLETED')
    RETURNING sale_id, location_id, cashier_id, receipt_number, subtotal, total_amount, sale_status
    `,
    [locationId, cashierId, receiptNumber, subtotal, totalAmount]
  );

  return rows[0];
}

export async function insertSaleItem(client, {
  saleId,
  itemId,
  quantity,
  unitPrice,
  lineTotal,
}) {
  await client.query(
    `
    INSERT INTO sale_items (sale_id, item_id, quantity, unit_price, line_total)
    VALUES ($1, $2, $3, $4, $5)
    `,
    [saleId, itemId, quantity, unitPrice, lineTotal]
  );
}

export async function decrementStockBalance(client, {
  locationId,
  itemId,
  quantity,
}) {
  const result = await client.query(
    `
    UPDATE stock_balances
    SET quantity_on_hand = quantity_on_hand - $1,
        updated_at = NOW()
    WHERE location_id = $2
      AND item_id = $3
      AND quantity_on_hand >= $1
    RETURNING quantity_on_hand
    `,
    [quantity, locationId, itemId]
  );

  return result.rowCount;
}

export async function insertSalePayment(client, {
  saleId,
  paymentMethod,
  amount,
}) {
  await client.query(
    `
    INSERT INTO sale_payments (sale_id, payment_method, amount)
    VALUES ($1, $2, $3)
    `,
    [saleId, paymentMethod, amount]
  );
}
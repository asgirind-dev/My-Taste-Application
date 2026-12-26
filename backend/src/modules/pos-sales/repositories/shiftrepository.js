import pool from "../../../config/db.js";

export async function findDayPaymentsByLocation({ locationId, date }) {
  const { rows } = await pool.query(
    `
    SELECT
      s.sale_id,
      s.location_id,
      s.cashier_id,
      s.receipt_number,
      s.total_amount::numeric AS total_amount,
      s.sale_status,
      s.sale_time,
      COALESCE(sp.payment_method, 'CASH') AS payment_method,
      COALESCE(sp.amount, s.total_amount)::numeric AS payment_amount
    FROM sales s
    LEFT JOIN sale_payments sp ON s.sale_id = sp.sale_id
    WHERE s.location_id = $1
      AND UPPER(COALESCE(s.sale_status, 'COMPLETED')) NOT IN ('VOIDED', 'CANCELLED')
      AND (s.sale_time AT TIME ZONE 'Asia/Colombo')::date = COALESCE($2::date, (NOW() AT TIME ZONE 'Asia/Colombo')::date)
    ORDER BY s.sale_time DESC, s.sale_id DESC
    `,
    [locationId, date || null]
  );

  return rows;
}
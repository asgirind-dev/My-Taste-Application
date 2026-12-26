import pool from "../../../config/db.js";

export async function findOverviewStatsByLocation({ locationId, date }) {
  const { rows: summaryRows } = await pool.query(
    `
    SELECT
      COUNT(DISTINCT s.sale_id)::int AS my_sales_today,
      COALESCE(SUM(s.total_amount), 0)::numeric AS sales_value,
      COUNT(
        DISTINCT CASE
          WHEN UPPER(COALESCE(sp.payment_method, '')) LIKE '%CREDIT%' THEN s.sale_id
        END
      )::int AS credit_sales
    FROM sales s
    LEFT JOIN sale_payments sp ON s.sale_id = sp.sale_id
    WHERE s.location_id = $1
      AND UPPER(COALESCE(s.sale_status, 'COMPLETED')) NOT IN ('VOIDED', 'CANCELLED')
      AND (s.sale_time AT TIME ZONE 'Asia/Colombo')::date = COALESCE($2::date, (NOW() AT TIME ZONE 'Asia/Colombo')::date)
    `,
    [locationId, date || null]
  );

  const { rows: voidRows } = await pool.query(
    `
    SELECT COUNT(*)::int AS pending_void_requests
    FROM sale_voids sv
    JOIN sales s ON sv.sale_id = s.sale_id
    WHERE s.location_id = $1
      AND UPPER(COALESCE(sv.void_status, sv.status, 'PENDING')) = 'PENDING'
    `,
    [locationId]
  ).catch(() => ({ rows: [{ pending_void_requests: 0 }] }));

  const { rows: receiptRows } = await pool.query(
    `
    SELECT
      s.sale_id,
      s.receipt_number,
      s.sale_time,
      s.total_amount::numeric AS total_amount,
      s.sale_status,
      l.location_name,
      COALESCE(
        STRING_AGG(DISTINCT sp.payment_method, ', '),
        'CASH'
      ) AS payment_method
    FROM sales s
    LEFT JOIN locations l ON s.location_id = l.location_id
    LEFT JOIN sale_payments sp ON s.sale_id = sp.sale_id
    WHERE s.location_id = $1
    GROUP BY s.sale_id, s.receipt_number, s.sale_time, s.total_amount, s.sale_status, l.location_name
    ORDER BY s.sale_time DESC, s.sale_id DESC
    LIMIT 15
    `,
    [locationId]
  );

  return {
    summary: summaryRows[0] || {
      my_sales_today: 0,
      sales_value: 0,
      credit_sales: 0,
    },
    pendingVoidRequests: voidRows[0]?.pending_void_requests ?? 0,
    receipts: receiptRows,
  };
}
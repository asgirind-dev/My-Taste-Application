import { findDayPaymentsByLocation } from "../repositories/shift.repository.js";

export async function getShiftDaySummary({ locationId = 1, date = null }) {
  const rows = await findDayPaymentsByLocation({ locationId, date });

  let cashTotal = 0;
  let cardTotal = 0;
  let creditTotal = 0;
  const uniqueSaleIds = new Set();

  for (const row of rows) {
    if (row.sale_id != null) uniqueSaleIds.add(row.sale_id);

    const method = String(row.payment_method || "CASH").toUpperCase();
    const amt = Number(row.payment_amount ?? row.total_amount ?? 0);

    if (method.includes("CASH")) cashTotal += amt;
    else if (method.includes("CARD")) cardTotal += amt;
    else if (method.includes("CREDIT")) creditTotal += amt;
  }

  const combinedTotal = Number((cashTotal + cardTotal + creditTotal).toFixed(2));

  return {
    locationId,
    date: date || new Date().toISOString().slice(0, 10),
    txCount: uniqueSaleIds.size,
    cashTotal: Number(cashTotal.toFixed(2)),
    cardTotal: Number(cardTotal.toFixed(2)),
    creditTotal: Number(creditTotal.toFixed(2)),
    combinedTotal,
    rows,
  };
}
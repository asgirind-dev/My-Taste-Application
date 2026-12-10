import { findOverviewStatsByLocation } from "../repositories/overview.repository.js";

function formatPaymentLabel(rawMethod) {
  const upper = String(rawMethod || "CASH").toUpperCase();
  if (upper.includes("EMPLOYEE_CREDIT") || upper.includes("CREDIT")) {
    return "Employee Credit";
  }
  if (upper.includes("CARD")) {
    return "External Card";
  }
  return "Cash";
}

function formatStatusLabel(rawStatus) {
  const upper = String(rawStatus || "COMPLETED").toUpperCase();
  if (upper === "VOIDED") return "Voided";
  if (upper === "CANCELLED") return "Cancelled";
  return "Completed";
}

export async function getPosOverview({ locationId = 1, date = null }) {
  const { summary, pendingVoidRequests, receipts } =
    await findOverviewStatsByLocation({ locationId, date });

  return {
    locationId,
    mySalesToday: Number(summary.my_sales_today ?? 0),
    salesValue: Number(summary.sales_value ?? 0),
    creditSales: Number(summary.credit_sales ?? 0),
    voidRequests: Number(pendingVoidRequests ?? 0),
    receipts: receipts.map((r) => ({
      id: r.receipt_number || `SAL-${r.sale_id}`,
      saleId: r.sale_id,
      date: r.sale_time,
      location: r.location_name || "",
      payment: formatPaymentLabel(r.payment_method),
      total: Number(r.total_amount ?? 0),
      status: formatStatusLabel(r.sale_status),
    })),
  };
}
import { apiRequest } from "../../../services/api";

export async function receiptRequest(path, signal, body) {
  const token = localStorage.getItem("token");
  const response = await apiRequest("/procurement-inventory/goods-receipts" + path, {
    signal, headers: token ? { Authorization: "Bearer " + token } : {},
    ...(body && { method: "POST", body: JSON.stringify(body) }),
  });
  if (!response.data) throw new Error("Missing receipt response.");
  return response.data;
}

export const getOrders = (signal) => receiptRequest("/purchases", signal);
export const getStats = (signal) => receiptRequest("/stats", signal);
export const confirmReceipt = (body) => receiptRequest("/confirm", AbortSignal.timeout(30000), body);

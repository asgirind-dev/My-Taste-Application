import { apiRequest } from "../../../services/api";

const base = "/procurement-inventory/purchases";

async function request(path, { method, body, signal } = {}) {
  const token = localStorage.getItem("token");
  try {
    const response = await apiRequest(base + path, {
      method, signal,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: JSON.stringify(body),
    });
    return response.data;
  } catch (error) {
    if (error.status === 401) error.message = "Your session has expired. Sign in again to continue.";
    throw error;
  }
}

export const getPurchaseOptions = (signal) => request("/options", { signal });
export const getPurchaseStats = (signal) => request("/stats", { signal });
export const getPurchases = (query, signal) => request(`?${query}`, { signal });
export const getPurchase = (id, signal) => request(`/${id}`, { signal });
export const getEligibleItems = (id, signal) => request(`/suppliers/${id}/items`, { signal });
export const createPurchase = (body) => request("", { method: "POST", body });
export const updatePurchase = (id, body) => request(`/${id}`, { method: "PUT", body });
export const orderPurchase = (id, body) => request(`/${id}/order`, { method: "PATCH", body });
export const cancelPurchase = (id) => request(`/${id}/cancel`, { method: "PATCH" });

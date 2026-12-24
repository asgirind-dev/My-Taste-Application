import { apiRequest } from "../../../services/api";

export function supplierWriteOptions(method, payload) {
  const token = localStorage.getItem("token");
  return { method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: JSON.stringify(payload) };
}

const path = (supplierId) => `/procurement-inventory/suppliers/${supplierId}/items`;

export async function getSupplierItems(supplierId) {
  const response = await apiRequest(path(supplierId));
  return response.data;
}

export async function updateSupplierItems(supplierId, payload) {
  const response = await apiRequest(path(supplierId), supplierWriteOptions("PUT", payload));
  return response.data;
}

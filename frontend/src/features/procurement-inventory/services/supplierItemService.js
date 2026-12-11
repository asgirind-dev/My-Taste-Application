import { apiRequest } from "../../../services/api";

const path = (supplierId) => `/procurement-inventory/suppliers/${supplierId}/items`;

export async function getSupplierItems(supplierId) {
  const response = await apiRequest(path(supplierId));
  return response.data;
}

export async function updateSupplierItems(supplierId, payload) {
  const response = await apiRequest(path(supplierId), {
    method: "PUT",
    body: JSON.stringify(payload),
  });
  return response.data;
}

import { apiRequest } from "../../../services/api";

const SUPPLIERS_PATH = "/procurement-inventory/suppliers";

// Get all suppliers
export async function getSuppliers() {
  const response = await apiRequest(`${SUPPLIERS_PATH}?include=supplied_items`);
  return response.data ?? [];
}

// Create supplier
export async function createSupplier(payload) {
  const response = await apiRequest(SUPPLIERS_PATH, {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return response.data;
}

// Update supplier
export async function updateSupplier(supplierId, payload) {
  const response = await apiRequest(`${SUPPLIERS_PATH}/${supplierId}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
  return response.data;
}

// Activate / Deactivate supplier
export async function setSupplierStatus(supplierId, isActive) {
  const action = isActive ? "activate" : "deactivate";
  const response = await apiRequest(
    `${SUPPLIERS_PATH}/${supplierId}/${action}`,
    { method: "PATCH" }
  );
  return response.data;
}

export async function getSupplierById(supplierId) {
  const response = await apiRequest(`${SUPPLIERS_PATH}/${supplierId}`);
  return response.data;
}

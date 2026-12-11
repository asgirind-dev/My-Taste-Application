import { apiRequest } from "../../../services/api";

const BASE_PATH = "/procurement-inventory";
const ITEMS_PATH = `${BASE_PATH}/items`;

export async function getItems({ activeOnly = false } = {}) {
  const response = await apiRequest(activeOnly ? `${ITEMS_PATH}?active_only=true` : ITEMS_PATH);
  return response.data ?? [];
}

export async function getItemById(itemId) {
  const response = await apiRequest(`${ITEMS_PATH}/${itemId}`);
  return response.data;
}

export async function createItem(payload) {
  const response = await apiRequest(ITEMS_PATH, { method: "POST", body: JSON.stringify(payload) });
  return response.data;
}

export async function updateItem(itemId, payload) {
  const response = await apiRequest(`${ITEMS_PATH}/${itemId}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
  return response.data;
}

export async function setItemStatus(itemId, isActive) {
  const action = isActive ? "activate" : "deactivate";
  const response = await apiRequest(`${ITEMS_PATH}/${itemId}/${action}`, { method: "PATCH" });
  return response.data;
}

export async function getCategories() {
  const response = await apiRequest(`${BASE_PATH}/categories`);
  return response.data ?? [];
}

export async function getUnits() {
  const response = await apiRequest(`${BASE_PATH}/units`);
  return response.data ?? [];
}

export async function getItemThresholds(itemId) {
  const response = await apiRequest(`${ITEMS_PATH}/${itemId}/thresholds`);
  return response.data ?? [];
}

export async function updateItemThreshold(itemId, locationId, payload) {
  const response = await apiRequest(`${ITEMS_PATH}/${itemId}/thresholds/${locationId}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
  return response.data;
}

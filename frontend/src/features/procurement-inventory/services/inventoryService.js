import { apiRequest } from "../../../services/api";

export async function readInventory(path, signal) {
  const token = localStorage.getItem("token");
  const { data } = await apiRequest("/procurement-inventory/inventory/" + path, {
    signal, cache: "no-store", headers: token ? { Authorization: "Bearer " + token } : {},
  });
  if (data?.warehouse?.location_code !== "WH-01" || !Number.isFinite(Date.parse(data.retrieved_at))) {
    throw new Error("Invalid inventory response");
  }
  if ((path.startsWith("items?") && (!Array.isArray(data.items) || !Number.isInteger(data.pagination?.total_pages)))
      || (path.startsWith("items/") && String(data.item?.item_id) !== path.slice(6))
      || (path === "options" && !Array.isArray(data.categories))) {
    throw new Error("Invalid inventory response");
  }
  if (path.startsWith("movements")) {
    const valid = path === "movements/summary"
      ? data.summary && Array.isArray(data.movement_types) && Array.isArray(data.reference_types)
      : path.startsWith("movements?")
        ? Array.isArray(data.movements) && data.movements.every((m) => typeof m.movement_id === "string")
          && Number.isInteger(data.pagination?.total_pages)
        : data.movement?.movement_id === path.slice("movements/".length);
    if (!valid) throw new Error("Invalid movement response");
  }
  return data;
}

export async function getInventoryOverview(signal) {
  const data = await readInventory("overview", signal);
  if (!data.stats
      || ![data.items, data.alerts, data.warnings].every(Array.isArray)) {
    throw new Error("Invalid inventory response");
  }
  return data;
}

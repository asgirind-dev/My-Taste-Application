import { useEffect, useState } from "react";
import { readInventory } from "../services/inventoryService";

export function useInventoryRead(path, revision) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState({});
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]);
    queueMicrotask(async () => {
      if (controller.signal.aborted) return;
      try {
        const data = await readInventory(path, signal);
        if (!controller.signal.aborted) setResult({ path, revision, attempt, data });
      } catch (error) {
        if (controller.signal.aborted) return;
        setResult((old) => ({
          path, revision, attempt, error,
          data: old.path === path && ![401, 403, 404].includes(error.status) ? old.data : undefined,
        }));
      }
    });
    return () => controller.abort();
  }, [path, revision, attempt]);

  const loading = path !== result.path || revision !== result.revision || attempt !== result.attempt;
  return {
    loading, data: path === result.path ? result.data : undefined,
    error: loading ? null : result.error, retry: () => setAttempt((n) => n + 1),
  };
}

const defaults = {
  category_id: "", item_type: "", stock_status: "RECORDED", activation: "DEFAULT",
  threshold_state: "ALL", sort: "item_name_asc", page: 1, limit: 10,
};

export function useInventoryList(revision) {
  const list = useInventoryPage("items", defaults, revision);
  const count = ["category_id", "item_type", "stock_status", "activation", "threshold_state"]
    .filter((key) => list.filters[key] !== defaults[key]).length;
  return { ...list, count, reset: (stock_status = "RECORDED") => list.reset({ stock_status }) };
}

export function useInventoryPage(resource, initial, revision) {
  const [filters, setFilters] = useState(initial);
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const pending = input.trim() !== search;
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setSearch(input.trim()), 300);
    return () => clearTimeout(timer);
  }, [input, pending]);

  const params = new URLSearchParams(Object.entries({ ...filters, search }).filter(([, value]) => value !== ""));
  const invalidRange = Boolean(filters.from_date && filters.to_date && filters.from_date > filters.to_date);
  const list = useInventoryRead(pending || invalidRange ? null : resource + "?" + params, revision);
  const last = Math.max(1, list.data?.pagination.total_pages ?? 1);
  const beyond = list.data && filters.page > last;
  useEffect(() => {
    if (!beyond) return;
    const timer = setTimeout(() => setFilters((old) => ({ ...old, page: last })), 0);
    return () => clearTimeout(timer);
  }, [beyond, last]);

  function change(key, value) {
    if (key === "search") setInput(value);
    setFilters((old) => ({ ...old, page: 1, ...(key !== "search" && { [key]: value }) }));
  }
  function reset(overrides) {
    setInput("");
    setSearch("");
    setFilters({ ...initial, ...overrides });
  }
  return { ...list, data: beyond ? undefined : list.data, loading: list.loading || beyond,
    filters, invalidRange, input, change, reset, pending };
}

import { useEffect, useState } from "react";
import { getItems } from "../services/itemService.js";

export function useItemList() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    getItems().then(
      (records) => { if (current) setItems(records); },
      (failure) => { if (current) setError(failure.message); },
    ).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, []);

  async function refresh() {
    setLoading(true);
    setError("");
    try {
      setItems(await getItems());
    } catch (failure) {
      setError(failure.message || "Unable to load items.");
    } finally {
      setLoading(false);
    }
  }

  function showSavedItem(savedItem) {
    setItems((current) => {
      if (!current.some(({ item_id }) => item_id === savedItem.item_id)) {
        return [...current, savedItem];
      }
      return current.map((item) => item.item_id === savedItem.item_id ? { ...item, ...savedItem } : item);
    });
  }

  return { items, loading, error, refresh, showSavedItem };
}

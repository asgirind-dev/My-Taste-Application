import { useEffect, useState } from "react";
import { getSupplierItems } from "../services/supplierItemService.js";

const initial = { data: null, error: "", loading: true };

export function useSupplierItems(supplierId) {
  const [result, setResult] = useState(initial);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!supplierId) return;
    let current = true;
    getSupplierItems(supplierId).then(
      (data) => { if (current) setResult({ data, loading: false, error: "" }); },
      (error) => { if (current) setResult({ data: null, loading: false, error: error.message }); },
    );
    return () => { current = false; };
  }, [supplierId, attempt]);

  function retry() {
    setResult(initial);
    setAttempt((value) => value + 1);
  }

  return { ...result, loading: Boolean(supplierId) && result.loading, retry };
}

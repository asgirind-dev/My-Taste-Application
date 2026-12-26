import { useEffect, useState } from "react";

export function usePurchaseResource(load, revision = 0) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!load) return;
    const controller = new AbortController();
    load(controller.signal).then(
      (data) => { if (!controller.signal.aborted) setResult({ load, revision, data }); },
      (error) => { if (!controller.signal.aborted) setResult({ load, revision, error }); },
    );
    return () => controller.abort();
  }, [load, revision]);
  return result?.load === load && result.revision === revision ? result : { loading: Boolean(load) };
}

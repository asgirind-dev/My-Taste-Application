import { useEffect, useState } from "react";
import { getInventoryOverview } from "../services/inventoryService";
import { getPurchaseStats } from "../services/purchaseService";

export function useInventoryOverview(canPurchase) {
  const [revision, setRevision] = useState(0);
  const [inventory, setInventory] = useState({});
  const [purchases, setPurchases] = useState({});

  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]);
    function load(request, update) {
      request(signal).then(
        (data) => { if (!signal.aborted) update({ revision, data }); },
        (error) => {
          if (controller.signal.aborted) return;
          const restricted = error.status === 401 || error.status === 403;
          update((previous) => ({ revision, error, data: restricted ? undefined : previous.data }));
        },
      );
    }
    // A discarded Strict Mode mount should not issue a second pair of reads.
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      load(getInventoryOverview, setInventory);
      if (canPurchase) load(getPurchaseStats, setPurchases);
    });
    return () => controller.abort();
  }, [revision, canPurchase]);

  const loading = inventory.revision !== revision;
  return {
    revision, data: inventory.data, error: loading ? null : inventory.error, loading,
    purchases: canPurchase ? purchases : {},
    purchaseLoading: canPurchase && purchases.revision !== revision,
    refresh: () => setRevision(revision + 1),
  };
}

import { useCallback, useState } from "react";
import { createPortal } from "react-dom";
import { Button, Modal } from "../../../components/common";
import { useInventoryRead } from "../hooks/useInventoryList";
import { usePurchaseResource } from "../hooks/usePurchaseResource";
import { receiptRequest } from "../services/goodsReceiptService";
import { timeFormat } from "../utils/inventory";
import { itemTypeLabel } from "../utils/supplierItemForm";
import { movementError, referenceLabel, signedChange, typeLabel } from "../utils/stockMovements";
import { GoodsReceiptDetails } from "./GoodsReceiptDetails";

export function StockMovementDetails({ id, revision, close }) {
  const { data, loading, error, retry } = useInventoryRead("movements/" + id, revision);
  const row = data?.movement;
  const [open, setOpen] = useState(0);
  const receiptId = row?.can_view_receipt && !error ? row.reference_id : null;
  const load = useCallback(signal => receiptRequest("/" + receiptId,
    AbortSignal.any([signal, AbortSignal.timeout(20000)])), [receiptId]);
  const receipt = usePurchaseResource(open && receiptId ? load : null, revision + "-" + open);
  if (open && receiptId && receipt.data) {
    return createPortal(<GoodsReceiptDetails receipt={receipt.data} close={() => setOpen(0)} />, document.body);
  }
  return <Modal title="Movement details" focusOnOpen onClose={close}>
    {loading && <p role="status">Loading movement…</p>}
    {error && <div role="alert">{movementError(error)} {data && "Details may be outdated."}
      <Button variant="secondary" onClick={event => {
        event.currentTarget.closest('[role="dialog"]').querySelector('[aria-label="Close"]').focus();
        retry();
      }}>Retry movement</Button></div>}
    {row && <div className="inventory-details">
      <h3>{row.item_name} · {signedChange(row)}</h3>
      <dl>
        <dt>Movement ID</dt><dd>{row.movement_id}</dd>
        <dt>Movement type</dt><dd>{typeLabel(row.movement_type)}</dd>
        <dt>Direction</dt><dd>{typeLabel(row.direction)}</dd>
        <dt>Recorded</dt><dd>{timeFormat.format(new Date(row.created_at))} · Colombo</dd>
        <dt>Item code</dt><dd>{row.item_code}</dd>
        <dt>Item type</dt><dd>{itemTypeLabel(row.item_type)}</dd>
        <dt>Category</dt><dd>{row.category_name}</dd>
        <dt>Inventory unit</dt><dd>{row.unit_name} ({row.unit_abbreviation})</dd>
        <dt>Current status</dt><dd>{row.item_is_active ? "Active" : "Inactive"}</dd>
        <dt>Warehouse</dt><dd>{data.warehouse.location_name} ({data.warehouse.location_code})</dd>
        <dt>Performed by</dt><dd>{row.performed_by_name} <small>(current name)</small></dd>
        <dt>Reference type</dt><dd>{row.reference_type ?? "None"}</dd>
        <dt>Reference ID</dt><dd>{row.reference_id ?? "—"}</dd>
        <dt>Reference</dt><dd>{referenceLabel(row)}</dd>
        <dt>Availability</dt><dd>{receiptId ? "Available" : row.reference_state === "RESOLVED" ? "Restricted" : "No linked receipt"}</dd>
      </dl>
      {receipt.error && <p role="alert">{receipt.error.message}</p>}
      {receiptId && <Button variant="secondary" aria-disabled={receipt.loading}
        onClick={() => { if (!receipt.loading) setOpen(n => n + 1); }}>{receipt.loading ? "Loading receipt…" : "View Goods Receipt"}</Button>}
    </div>}
  </Modal>;
}

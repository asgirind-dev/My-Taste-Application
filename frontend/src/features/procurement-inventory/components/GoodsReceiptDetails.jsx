import { useCallback } from "react";
import { Badge, Button, Modal } from "../../../components/common";
import { usePurchaseResource } from "../hooks/usePurchaseResource.js";
import { receiptRequest } from "../services/goodsReceiptService.js";
import { purchaseTimestamp } from "../utils/purchaseForm.js";
import { formatQuantity } from "../utils/quantityFormatter.js";
import { reasons } from "../../../../../shared/goodsReceiving.mjs";

function Receipt({ receipt }) {
  return <>
    <div className="form-grid mb-4">
      <p>Received by {receipt.received_by_name}<br />{purchaseTimestamp.format(new Date(receipt.received_at))}</p>
      <p>Confirmed by {receipt.confirmed_by_name}<br />{purchaseTimestamp.format(new Date(receipt.confirmed_at))}</p>
    </div>
    <div className="table-wrap"><table>
      <thead><tr><th>Item</th><th>Delivered</th><th>Accepted</th><th>Rejected</th><th>Reason and note</th></tr></thead>
      <tbody>{receipt.items?.map((line) => <tr key={line.purchase_item_id}>
        <td><b>{line.item_name}</b><small>{line.item_code} · {line.unit}</small></td>
        <td>{formatQuantity(line.delivered_quantity)}</td>
        <td>{formatQuantity(line.accepted_quantity)}</td>
        <td>{formatQuantity(line.rejected_quantity)}</td>
        <td className="max-w-xs break-words">{reasons[line.rejection_reason] ?? "—"}<small>{line.rejection_note}</small></td>
      </tr>)}</tbody>
    </table></div>
    <p className="my-3 text-sm">{receipt.movements.length ? "Stock movements #" + receipt.movements.join(", #") : "No stock movements"}</p>
  </>;
}

export function ReceiptHistory({ purchaseId }) {
  const load = useCallback((signal) => receiptRequest("/purchases/" + purchaseId + "/history", signal), [purchaseId]);
  const history = usePurchaseResource(load);
  return <section className="mt-4">
    <h3>Receiving history</h3>
    {history.loading && <p>Loading receipts…</p>}
    {history.error && <p role="alert">{history.error.message}</p>}
    {history.data?.length === 0 && <p>No confirmed receipts yet.</p>}
    {history.data?.map((receipt) => <details className="my-2 rounded-lg border border-gray-200 p-3" key={receipt.goods_receipt_id}>
      <summary className="cursor-pointer">{receipt.receipt_reference} · {purchaseTimestamp.format(new Date(receipt.received_at))}
        {receipt.has_rejections && " · Rejections"}</summary>
      <Receipt receipt={receipt} />
    </details>)}
  </section>;
}

export function GoodsReceiptDetails({ receipt, close, purchase }) {
  return <Modal title={receipt.receipt_reference} description={receipt.supplier_name + " · " + receipt.warehouse_name} wide focusOnOpen onClose={close}>
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <Badge tone="green">{receipt.status}</Badge>
      {purchase && <Button variant="secondary" onClick={purchase}>View purchase {receipt.reference_no}</Button>}
    </div>
    <Receipt receipt={receipt} />
  </Modal>;
}

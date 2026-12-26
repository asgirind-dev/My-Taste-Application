import { ReceiptHistory } from "./GoodsReceiptDetails.jsx";
import { Badge, Button, Modal } from "../../../components/common";
import { quotation, formatLkr, purchaseStatuses, purchaseTimestamp } from "../utils/purchaseForm.js";
import { formatQuantity } from "../utils/quantityFormatter.js";

export function PurchaseDetails({ purchase, close, edit, order, cancel, busy, error }) {
  const [status, tone] = purchaseStatuses[purchase.status] ?? [purchase.status, "gray"];
  const progress = purchase.delivery_progress;
  return (
    <Modal title={purchase.reference_no} description={purchase.supplier_name} onClose={close} wide focusOnOpen>
      <dl className="form-grid mb-4">
        <div><dt>Purchase date</dt><dd>{purchase.purchase_date}</dd></div>
        <div><dt>Warehouse</dt><dd>{purchase.warehouse_name}</dd></div>
        <div><dt>Recorded by</dt><dd>{purchase.recorded_by_name}</dd></div>
        <div><dt>Created</dt><dd>{purchaseTimestamp.format(new Date(purchase.created_at))}</dd></div>
        <div><dt>Status</dt><dd><Badge tone={tone}>{status}</Badge></dd></div>
        <div><dt>Delivery progress</dt><dd>{formatQuantity(progress.completed_lines)} of {formatQuantity(progress.total_lines)} lines fully received</dd></div>
      </dl>
      {progress.inconsistent && <p role="status" className="mb-4 text-amber-800">
        {progress.total_lines === 0 ? "This historical purchase has no recorded item lines." : "The purchase status or receipt records disagree with the recorded delivery quantities."}
      </p>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Item</th><th>Type</th><th>Unit</th><th>Ordered</th><th>Confirmed</th><th>Remaining</th><th>Actual Purchase Price</th><th>Line total</th></tr>
          </thead>
          <tbody>
            {purchase.items.map((line) => (
              <tr key={line.purchase_item_id}>
                <td><b>{line.item_name}</b><small>{line.item_code}</small></td>
                <td>{line.item_type.replaceAll("_", " ").toLowerCase()}</td><td>{line.unit}</td>
                <td>{formatQuantity(line.quantity)}</td>
                <td>{formatQuantity(line.confirmed_received_quantity)}
                  {Number(line.unconfirmed_received_quantity) > 0 && <small>{formatQuantity(line.unconfirmed_received_quantity)} unconfirmed</small>}
                </td>
                <td>{formatQuantity(line.remaining_quantity)}</td>
                <td className="whitespace-nowrap">{quotation(line)}</td>
                <td className="whitespace-nowrap">{formatLkr(line.line_total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="total-bar"><span>{formatQuantity(purchase.total_items)} distinct items</span><b>{formatLkr(purchase.total_amount)}</b></div>
      {["ORDERED", "PARTIALLY_RECEIVED", "RECEIVED"].includes(purchase.status) &&
        <ReceiptHistory purchaseId={purchase.purchase_id} />}
      {error && <p role="alert" className="mt-3 text-red-700">{error}</p>}
      <div className="modal-actions">
        {purchase.capabilities.cancel && <Button variant="secondary" onClick={cancel} disabled={busy}>Cancel purchase</Button>}
        {purchase.capabilities.edit && <Button variant="secondary" onClick={edit} disabled={busy || !edit}>Edit draft</Button>}
        {purchase.capabilities.order && <Button onClick={order} disabled={busy}>Place order</Button>}
        <Button variant="secondary" onClick={close} disabled={busy}>Close details</Button>
      </div>
    </Modal>
  );
}

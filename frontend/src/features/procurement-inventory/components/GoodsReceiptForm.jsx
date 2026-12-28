import { useEffect, useRef, useState } from "react";
import { useBlocker } from "react-router-dom";
import { Button, Field, Modal } from "../../../components/common";
import { reasons, hundredths } from "../../../../../shared/goodsReceiving.mjs";
import { display, receiveAll, summarize } from "../utils/goodsReceiptForm.js";
import { formatQuantity } from "../utils/quantityFormatter.js";
import { purchaseStatuses, purchaseTimestamp } from "../utils/purchaseForm.js";
import { confirmReceipt } from "../services/goodsReceiptService.js";

function InspectionLine({ line, review, update }) {
  const { item, entry, input, accepted, rejected, remaining, error } = line;
  const field = (key, label, fallback) => <Field label={label}>
    <input inputMode="decimal" aria-label={label + " " + item.item_name} maxLength={15}
      value={entry[key] ?? fallback} onChange={(event) => update(key, event.target.value)} />
  </Field>;
  return <section className="my-3 rounded-xl border border-gray-200 p-4">
    <h3>{item.item_name} ({item.unit}) · {item.item_code}</h3>
    <p className="mb-3 text-sm text-gray-600">Ordered {formatQuantity(item.quantity)} · Previously accepted {formatQuantity(item.confirmed_received_quantity)} · Outstanding {formatQuantity(item.remaining_quantity)}
      {item.fully_received && " · Complete"}</p>
    <div className="grid grid-cols-2 items-center gap-3 sm:grid-cols-4">
      {review ? <>
        <p>Delivered <b>{formatQuantity(input.delivered_quantity)}</b></p><p>Rejected <b>{formatQuantity(input.rejected_quantity)}</b></p>
      </> : <>{field("delivered_quantity","Delivered","")}{field("rejected_quantity","Rejected","0")}</>}
      <p className="text-emerald-800">Accepted <b>{display(accepted)}</b></p>
      <p>Remaining <b>{display(remaining)}</b></p>
    </div>
    {rejected > 0 && (review ? <p className="mt-3 break-words text-amber-900">{reasons[input.rejection_reason]} {input.rejection_note}</p>
      : <div className="form-grid mt-3">
        <Field label="Rejection reason" required>
          <select value={entry.rejection_reason ?? ""} onChange={(event) => update("rejection_reason", event.target.value)}>
            <option value="">Choose reason</option>
            {Object.entries(reasons).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </Field>
        <Field label="Rejection note" required={entry.rejection_reason === "OTHER"}>
          <input maxLength={500} value={entry.rejection_note ?? ""} onChange={(event) => update("rejection_note",event.target.value)} />
        </Field>
      </div>)}
    {error && <p role="alert" className="mt-2 text-red-700">{error}</p>}
  </section>;
}

export function GoodsReceiptForm({ initial, user, close, saved }) {
  const [order, setOrder] = useState(initial);
  const [entries, setEntries] = useState({});
  const [review, setReview] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const submitting = useRef(false);
  const leaving = useRef(false);
  const [received] = useState(() => new Date(initial.server_time ?? Date.now()));
  const summary = summarize(order, entries);
  const dirty = Object.keys(entries).length > 0;
  const warning = uncertain ? "Confirmation may have succeeded. Leave without verifying? Check history before starting another receipt."
    : "Discard unsaved receiving changes?";
  const blocker = useBlocker(() => dirty && !leaving.current);
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    if (submitting.current || !window.confirm(warning)) blocker.reset();
    else blocker.proceed();
  }, [blocker, warning]);
  useEffect(() => {
    if (!dirty) return;
    function unload(event) { event.preventDefault(); event.returnValue = ""; }
    function signOut(event) {
      if (!event.target.closest?.(".sidebar-bottom button:last-child")) return;
      if (submitting.current || !window.confirm(warning)) {
        event.preventDefault();
        event.stopPropagation();
      } else leaving.current = true;
    }
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", signOut, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", signOut, true);
    };
  }, [dirty, warning]);

  function cancel() {
    if (!submitting.current && (!dirty || window.confirm(warning))) close();
  }

  function update(id, key, value) {
    const entry = { ...entries[id], [key]: value };
    if (key === "rejected_quantity" && !(hundredths(value) > 0)) {
      delete entry.rejection_note;
      delete entry.rejection_reason;
    }
    setEntries({ ...entries, [id]: entry });
    setError("");
  }

  function preview() {
    setError("");
    setReview({ purchase_id: order.purchase_id, revision: order.revision,
      received_at: received.toISOString(), confirmation_request_id: crypto.randomUUID(),
      items: summary.lines.map(({ input }) => input) });
  }

  async function submit() {
    if (submitting.current || (!uncertain && !window.confirm("Confirm goods receipt? It will become read-only and accepted stock will be added."))) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await confirmReceipt(review);
      saved(result);
    } catch (failure) {
      if (failure.code === "GRN_SCHEMA_REQUIRED") {
        setUnavailable(true);
        setError(failure.message);
      } else if (!failure.status || failure.status >= 500 || failure.status === 408) {
        setUncertain(true);
        setError("Confirmation outcome unknown. Retry this same request to verify it safely.");
      } else {
        setUncertain(false);
        if (failure.code === "GRN_CHANGED") {
          setOrder(failure.errors.current);
          setReview(null);
        }
        if (["GRN_KEY_CONFLICT","GRN_UNAVAILABLE"].includes(failure.code)) {
          setUnavailable(true);
          if (failure.errors?.current) setOrder(failure.errors.current);
        }
        setError(failure.message);
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <Modal key={Boolean(review)} title={review ? "Review goods receipt" : "Inspect delivery"}
    description={order.reference_no + " · " + order.supplier_name} wide focusOnOpen onClose={cancel}>
    <div className="form-grid mb-4">
      <p>{order.warehouse_name}<br />{order.purchase_date} · {purchaseStatuses[order.status][0]}</p>
      <p>Received by {user?.full_name ?? user?.username}<br />{purchaseTimestamp.format(received)} · Colombo</p>
    </div>
    {unavailable ? <p role="status">Confirmation unavailable. Close and check purchase history.</p>
      : review ? <div className="rounded-lg bg-amber-50 p-3" role="status">
      <p>{summary.stock ? "Only accepted quantities will be added to Central Warehouse inventory."
        : "This delivery will be recorded, but no stock will be added to inventory."}</p>
      <b>Expected order status · {purchaseStatuses[summary.status][0]}</b>
    </div> : <Button variant="secondary" onClick={() => {
      if (!dirty || window.confirm("Replace all inspection entries with outstanding quantities?")) {
        setEntries(receiveAll(order));
        setError("");
      }
    }}>Receive All Outstanding</Button>}
    {summary.lines.map((line) => <InspectionLine key={line.item.purchase_item_id} review={review} line={line}
      update={(key,value) => update(line.item.purchase_item_id,key,value)} />)}
    {!summary.valid && <p role="status">Enter a positive delivery and resolve any errors to review.</p>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
    <div className="modal-actions flex-wrap">
      <Button variant="secondary" disabled={busy} onClick={cancel}>Cancel</Button>
      {review ? <>
        <Button variant="secondary" disabled={busy || uncertain || unavailable} onClick={() => setReview(null)}>Back to Edit</Button>
        <Button disabled={busy || unavailable} onClick={submit}>{busy ? "Confirming…" : uncertain ? "Retry confirmation" : "Confirm Goods Receipt"}</Button>
      </> : <Button disabled={!summary.valid} onClick={preview}>Review Goods Receipt</Button>}
    </div>
  </Modal>;
}

import { useCallback, useDeferredValue, useRef, useState } from "react";
import { Badge, Button, Card, Field, Icon, Modal, PageHeader } from "../../../components/common";
import { useDemo } from "../../../contexts/DemoStateContext";
import { formatQuantity } from "../utils/quantityFormatter.js";
import { PurchaseForm } from "../components/PurchaseForm.jsx";
import { PurchaseDetails } from "../components/PurchaseDetails.jsx";
import { usePurchaseResource } from "../hooks/usePurchaseResource.js";
import { cancelPurchase, getPurchase, getPurchaseOptions, getPurchases, getPurchaseStats, orderPurchase } from "../services/purchaseService.js";
import { formatLkr, purchaseStatuses } from "../utils/purchaseForm.js";

const initialFilters = { search: "", supplier_id: "", status: "", date_from: "", date_to: "" };
const statsCards = {
  total_purchases: "Total purchases",
  pending_deliveries: "Pending deliveries",
  partially_received: "Partially received",
  fully_received: "Fully received",
};

function RequestError({ error, retry }) {
  return error && (
    <div role="alert" className="m-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
      <p>{error.message}</p>
      <button type="button" className="table-action mt-2" onClick={retry}>Try again</button>
    </div>
  );
}

function StatusBadge({ value }) {
  const [label, tone] = purchaseStatuses[value] ?? [value, "gray"];
  return <Badge tone={tone}>{label}</Badge>;
}

export function PurchasesPage() {
  const { notify, user } = useDemo();
  const [filters, setFilters] = useState(initialFilters);
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [dialog, setDialog] = useState(null);
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const returnFocus = useRef(null);
  const search = useDeferredValue(filters.search);
  const query = new URLSearchParams(Object.entries({ ...filters, search, page }).filter(([, value]) => value !== "")).toString();
  const invalidRange = filters.date_from && filters.date_to && filters.date_from > filters.date_to;
  const loadList = useCallback((signal) => getPurchases(query, signal), [query]);
  const id = dialog?.id;
  const loadDetail = useCallback((signal) => getPurchase(id, signal), [id]);
  const options = usePurchaseResource(getPurchaseOptions, refresh);
  const list = usePurchaseResource(invalidRange ? null : loadList, refresh);
  const stats = usePurchaseResource(getPurchaseStats, refresh);
  const details = usePurchaseResource(id ? loadDetail : null, refresh);
  const purchase = details.data;
  const filtered = Object.values(filters).some(Boolean);
  const lastPage = Math.max(1, Math.ceil((list.data?.total ?? 0) / (list.data?.limit ?? 20)));

  function reload() {
    setRefresh((current) => current + 1);
  }

  function changeFilter(name, value) {
    setPage(1);
    setFilters((current) => ({ ...current, [name]: value }));
  }

  function open(next, trigger) {
    returnFocus.current = trigger;
    setActionError("");
    setDialog(next);
  }

  function close() {
    if (inFlight.current) return;
    setDialog(null);
    requestAnimationFrame(() => returnFocus.current?.focus());
  }

  function saved(result) {
    const messages = { ORDERED: "Purchase order placed.", CANCELLED: "Purchase cancelled.", DRAFT: "Purchase draft saved." };
    notify(messages[result.status]);
    setActionError("");
    setDialog({ id: result.purchase_id, mode: "detail" });
    reload();
  }

  async function mutate(action) {
    if (inFlight.current) return;
    const cancelling = action === "cancel";
    const message = cancelling
      ? `Cancel ${purchase.reference_no}? The purchase will remain in your history.`
      : "Place this order? Ordered purchases cannot be edited. This records the order in My Taste.";
    if (!window.confirm(message)) return;
    inFlight.current = true;
    setBusy(true);
    setActionError("");
    try {
      const result = cancelling
        ? await cancelPurchase(purchase.purchase_id)
        : await orderPurchase(purchase.purchase_id, { revision: purchase.revision });
      saved(result);
    } catch (error) {
      setActionError(error.message);
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  }

  return (
    <>
      <PageHeader eyebrow="PROCUREMENT & INVENTORY" title="Stock Purchasing Management"
        description="Manage supplier orders and track delivery progress at the Central Warehouse."
        actions={<Button disabled={!options.data?.capabilities.create} onClick={(event) => open({ mode: "new" }, event.currentTarget)}>
          <Icon name="plus" /> New purchase
        </Button>}
      />
      <RequestError error={options.error || stats.error} retry={reload} />
      <div className="mb-5 grid grid-cols-2 gap-3 xl:grid-cols-4">
        {Object.entries(statsCards).map(([key, label]) => (
          <Card key={key}><div className="p-4">
            <p className="text-sm text-gray-600">{label}</p>
            <strong className="text-2xl">{formatQuantity(stats.data?.[key])}</strong>
          </div></Card>
        ))}
      </div>
      <Card title="Purchase orders">
        <div className="form-grid p-4">
          <Field label="Search purchases">
            <input type="search" placeholder="Reference or supplier" maxLength={255} value={filters.search} onChange={(event) => changeFilter("search", event.target.value)} />
          </Field>
          <Field label="Supplier">
            <select value={filters.supplier_id} onChange={(event) => changeFilter("supplier_id", event.target.value)}>
              <option value="">All suppliers</option>
              {options.data?.suppliers.map((supplier) => <option key={supplier.supplier_id} value={supplier.supplier_id}>{supplier.supplier_name}</option>)}
            </select>
          </Field>
          <Field label="Status">
            <select value={filters.status} onChange={(event) => changeFilter("status", event.target.value)}>
              <option value="">All statuses</option>
              {Object.entries(purchaseStatuses).map(([value, [label]]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </Field>
          <Field label="Purchase date from">
            <input type="date" min="0001-01-01" max="9999-12-31" value={filters.date_from} onChange={(event) => changeFilter("date_from", event.target.value)} />
          </Field>
          <Field label="Purchase date to" error={invalidRange ? "End date must be on or after the start date." : undefined}>
            <input type="date" min="0001-01-01" max="9999-12-31" value={filters.date_to} onChange={(event) => changeFilter("date_to", event.target.value)} />
          </Field>
          <div className="flex items-end gap-2">
            <Button variant="secondary" disabled={!filtered} onClick={() => { setFilters(initialFilters); setPage(1); }}>Clear filters</Button>
            <Button variant="secondary" onClick={reload}>Refresh</Button>
          </div>
        </div>
        <RequestError error={list.error && list.error.message !== (options.error || stats.error)?.message ? list.error : null} retry={reload} />
        <div className="table-wrap" aria-busy={list.loading}>
          <table>
            <thead><tr>
              <th>Reference</th><th>Purchase date</th><th>Supplier</th><th>Items</th>
              <th>Total (LKR)</th><th>Delivery progress</th><th>Status</th><th>Recorded by</th><th>Actions</th>
            </tr></thead>
            <tbody>
              {list.data?.purchases.map((record) => (
                <tr key={record.purchase_id}>
                  <td><b>{record.reference_no}</b></td><td className="whitespace-nowrap">{record.purchase_date}</td>
                  <td>{record.supplier_name}</td><td>{formatQuantity(record.total_items)}</td>
                  <td className="whitespace-nowrap">{formatLkr(record.total_amount)}</td>
                  <td>{formatQuantity(record.delivery_progress.completed_lines)} of {formatQuantity(record.delivery_progress.total_lines)} lines
                    {record.delivery_progress.inconsistent && <small>Check receipt records</small>}
                  </td>
                  <td><StatusBadge value={record.status} /></td><td>{record.recorded_by_name}</td>
                  <td><button type="button" className="table-action" onClick={(event) => open({ mode: "detail", id: record.purchase_id }, event.currentTarget)}>
                    View details
                  </button></td>
                </tr>
              ))}
              {(list.loading || (list.data && !list.data.purchases.length)) && <tr>
                <td colSpan={9} className="text-center">
                  {list.loading ? "Loading purchases…" : page > lastPage ? "This page is empty." : filtered ? "No purchases match your filters." : "No purchases yet."}
                </td>
              </tr>}
            </tbody>
          </table>
        </div>
        {list.data && (lastPage > 1 || page > 1) && (
          <div className="flex flex-wrap items-center justify-end gap-3 p-4">
            <span>Page {page} of {lastPage} · {formatQuantity(list.data.total)} purchases</span>
            <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(Math.min(page - 1, lastPage))}>Previous</Button>
            <Button variant="secondary" disabled={page >= lastPage} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        )}
      </Card>

      {dialog && id && !purchase && <Modal title="Purchase details" onClose={close} focusOnOpen>
        {details.loading && <p role="status">Loading purchase…</p>}
        <RequestError error={details.error} retry={reload} />
      </Modal>}
      {dialog?.mode === "detail" && purchase && <PurchaseDetails purchase={purchase} close={close}
        edit={options.data ? () => setDialog({ mode: "edit", id }) : undefined}
        order={() => mutate("order")} cancel={() => mutate("cancel")} busy={busy} error={actionError} />}
      {options.data && (dialog?.mode === "new" || (dialog?.mode === "edit" && purchase)) &&
        <PurchaseForm draft={dialog.mode === "edit" ? purchase : undefined} options={options.data}
          user={user} onSaved={saved} onClose={dialog.mode === "edit" ? () => setDialog({ mode: "detail", id }) : close} />}
    </>
  );
}

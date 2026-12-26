import { useCallback, useState } from "react";
import { Badge, Button, Card, Field, Modal, PageHeader } from "../../../components/common";
import { useDemo } from "../../../contexts/DemoStateContext";
import { formatQuantity } from "../utils/quantityFormatter.js";
import { GoodsReceiptForm } from "../components/GoodsReceiptForm.jsx";
import { GoodsReceiptDetails } from "../components/GoodsReceiptDetails.jsx";
import { PurchaseDetails } from "../components/PurchaseDetails.jsx";
import { usePurchaseResource } from "../hooks/usePurchaseResource.js";
import { getPurchaseOptions, getPurchase } from "../services/purchaseService.js";
import { getOrders, getStats, receiptRequest } from "../services/goodsReceiptService.js";
import { purchaseTimestamp, purchaseStatuses } from "../utils/purchaseForm.js";

const cards = { confirmed: "Confirmed GRNs", awaiting: "Orders awaiting receipt", partial: "Partially received orders", rejected: "GRNs with rejections" };

function OrderPicker({ select, close }) {
  const [search, setSearch] = useState("");
  const orders = usePurchaseResource(getOrders);
  const matches = orders.data?.filter((p) => (p.reference_no + " " + p.supplier_name).toLowerCase().includes(search.toLowerCase().trim()));
  return <Modal title="Select purchase order" wide onClose={close} focusOnOpen>
    <Field label="Search reference or supplier"><input type="search" value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
    {orders.loading && <p role="status">Loading orders…</p>}
    {orders.error && <p role="alert">{orders.error.message}</p>}
    {matches?.length === 0 && <p>No eligible orders found.</p>}
    {matches?.map((p) => <div className="my-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 p-4" key={p.purchase_id}>
      <div><b>{p.reference_no} · {p.supplier_name}</b><p>{p.purchase_date} · {p.warehouse_name}</p>
        <small>{purchaseStatuses[p.status][0]} · {formatQuantity(p.outstanding_lines)} of {formatQuantity(p.total_lines)} lines outstanding</small></div>
      <Button onClick={() => select(p.purchase_id)}>Inspect delivery</Button>
    </div>)}
  </Modal>;
}

export function GoodsReceivingPage() {
  const { notify, user } = useDemo();
  const [dialog, setDialog] = useState(null);
  const [filters, setFilters] = useState({});
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const query = new URLSearchParams(Object.entries({ ...filters, page }).filter(([,v]) => v)).toString();
  const load = useCallback((signal) => receiptRequest("?" + query, signal), [query]);
  const stats = usePurchaseResource(getStats, refresh);
  const options = usePurchaseResource(getPurchaseOptions, refresh);
  const list = usePurchaseResource(load, refresh);
  const last = Math.max(1, Math.ceil((list.data?.total ?? 0) / (list.data?.limit ?? 20)));
  const { mode, id } = dialog ?? {};
  const loadDialog = useCallback((signal) => mode === "purchase" ? getPurchase(id, signal)
    : receiptRequest((mode === "form" ? "/purchases/" : "/") + id, signal), [mode, id]);
  const detail = usePurchaseResource(id ? loadDialog : null, refresh);
  const close = () => setDialog(null);
  const reload = () => setRefresh((n) => n + 1);
  function saved(receipt) {
    notify("Confirmed " + receipt.receipt_reference);
    setDialog({ mode: "detail", id: receipt.goods_receipt_id });
    reload();
  }
  function filter(name) {
    return { value: filters[name] ?? "", onChange: (e) => {
      setFilters({ ...filters, [name]: e.target.value });
      setPage(1);
    } };
  }
  const errors = [stats.error, list.error, options.error];
  const migrationRequired = errors.some((error) => error?.code === "GRN_SCHEMA_REQUIRED");
  const denied = errors.find((error) => error?.status === 401 || error?.status === 403);
  const error = stats.error || list.error || options.error;
  const header = <PageHeader eyebrow="PROCUREMENT & INVENTORY" title="Goods Receiving"
    description="Inspect supplier deliveries and confirm Central Warehouse stock."
    actions={!denied && <Button disabled={!stats.data || migrationRequired} onClick={() => setDialog({ mode: "pick" })}>New Goods Receipt</Button>} />;
  if (migrationRequired || denied) {
    return <>
      {header}
      <Card title={denied ? "Access unavailable" : "Database migration required"}>
        <div className="p-4">
          <p role="alert" className="mb-4 text-red-700">
            {denied ? denied.message : "Goods receiving requires the M01 database migration. Ask your database administrator to apply it before recording deliveries."}
          </p>
          <Button variant="secondary" onClick={reload}>Try again</Button>
        </div>
      </Card>
    </>;
  }
  return <>
    {header}
    <div className="mb-5 grid grid-cols-2 gap-3 xl:grid-cols-4">
      {Object.entries(cards).map(([key,label]) => <Card key={key}><div className="p-4">
        <p className="text-sm text-gray-600">{label}</p><strong className="text-2xl">{formatQuantity(stats.data?.[key])}</strong>
      </div></Card>)}
    </div>
    <Card title="Confirmed receipts">
      <div className="form-grid p-4">
        <Field label="Search receipts"><input type="search" placeholder="GRN, supplier or officer" maxLength={255} {...filter("search")} /></Field>
        <Field label="Purchase reference"><input type="search" maxLength={255} {...filter("reference")} /></Field>
        <Field label="Supplier"><select {...filter("supplier_id")}><option value="">All suppliers</option>
          {options.data?.suppliers.map((s) => <option value={s.supplier_id} key={s.supplier_id}>{s.supplier_name}</option>)}
        </select></Field>
        <Field label="Rejections"><select {...filter("rejected")}><option value="">All receipts</option>
          <option value="true">With rejections</option><option value="false">Without rejections</option></select></Field>
        <Field label="Received from"><input type="date" {...filter("date_from")} /></Field>
        <Field label="Received through"><input type="date" {...filter("date_to")} /></Field>
      </div>
      <div className="flex flex-wrap justify-end gap-3 px-4 pb-4">
        <Button variant="secondary" onClick={() => { setFilters({}); setPage(1); }}>Clear filters</Button>
        <Button variant="secondary" onClick={reload}>Refresh</Button>
      </div>
      {error && <p role="alert" className="p-4 text-red-700">{error.message}</p>}
      {list.loading && <p role="status" className="p-4">Loading receipts…</p>}
      {list.data && <>
        <div className="table-wrap"><table>
          <thead><tr><th>GRN</th><th>Purchase</th><th>Supplier</th><th>Received</th><th>Officer</th><th>Items</th><th>Rejections</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>{list.data.receipts.map((r) => <tr key={r.goods_receipt_id}>
            <td><b>{r.receipt_reference}</b></td><td>{r.reference_no}</td><td>{r.supplier_name}</td>
            <td>{purchaseTimestamp.format(new Date(r.received_at))}</td><td>{r.received_by_name}</td><td>{formatQuantity(r.item_count)}</td>
            <td>{r.has_rejections ? <Badge tone="orange">Yes</Badge> : "None"}</td><td><Badge tone="green">Confirmed</Badge></td>
            <td><button className="table-action" onClick={() => setDialog({ mode: "detail", id: r.goods_receipt_id })}>View receipt</button></td>
          </tr>)}</tbody>
        </table></div>
        {!list.data.receipts.length && <p className="p-4 text-center">No receipts found.</p>}
        {(page > 1 || last > 1) && <div className="flex flex-wrap items-center justify-end gap-3 p-4">
          Page {page} of {last} · {formatQuantity(list.data.total)} receipts
          <Button variant="secondary" disabled={page === 1} onClick={() => setPage(page-1)}>Previous</Button>
          <Button variant="secondary" disabled={page >= last} onClick={() => setPage(page+1)}>Next</Button>
        </div>}
      </>}
    </Card>
    {mode === "pick" && <OrderPicker close={close} select={(id) => setDialog({ mode: "form", id })} />}
    {id && !detail.data && <Modal title="Goods receiving" onClose={close} focusOnOpen>
      {detail.loading ? <p role="status">Loading details…</p> : <p role="alert">{detail.error.message}</p>}
    </Modal>}
    {detail.data && mode === "form" && <GoodsReceiptForm initial={detail.data} user={user} close={close} saved={saved} />}
    {detail.data && mode === "detail" && <GoodsReceiptDetails receipt={detail.data} close={close}
      purchase={() => setDialog({ mode: "purchase", id: detail.data.purchase_id })} />}
    {detail.data && mode === "purchase" && <PurchaseDetails purchase={{ ...detail.data, capabilities: {} }} close={close} />}
  </>;
}

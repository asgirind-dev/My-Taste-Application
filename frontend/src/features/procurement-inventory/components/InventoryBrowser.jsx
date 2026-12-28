import { useRef, useState } from "react";
import { Button, Empty } from "../../../components/common";
import { useInventoryList, useInventoryRead } from "../hooks/useInventoryList";
import { formatQuantity } from "../utils/quantityFormatter";
import { errorText, timeFormat } from "../utils/inventory";
import { CentralInventoryTable } from "./CentralInventoryTable";
import { InventoryFilters } from "./InventoryFilters";
import { InventoryItemDetails } from "./InventoryItemDetails";

function Pagination({ pagination, change }) {
  const { page, limit, total, has_previous, has_next } = pagination;
  return <nav className="inventory-pages" aria-label="Inventory pages">
    <span role="status">Showing {formatQuantity((page - 1) * limit + 1)}–{formatQuantity(Math.min(page * limit, total))}
      {" of "}{formatQuantity(total)} items</span>
    <label>Rows <select name="limit" value={limit} onChange={(e) => change("limit", Number(e.target.value))}>
      {[10, 25, 50].map((size) => <option key={size}>{size}</option>)}
    </select></label>
    <Button variant="secondary" disabled={!has_previous} onClick={() => change("page", page - 1)}>Previous</Button>
    <Button variant="secondary" disabled={!has_next} onClick={() => change("page", page + 1)}>Next</Button>
  </nav>;
}

export function InventoryBrowser({ revision, missing }) {
  const list = useInventoryList(revision);
  const options = useInventoryRead("options", revision);
  const { data, loading, error, filters, change } = list;
  const [selected, setSelected] = useState(null);
  const top = useRef(null);
  function paginate(key, value) {
    change(key, value);
    top.current.focus({ preventScroll: true });
    top.current.scrollIntoView({ block: "start" });
  }
  function showMissing() {
    list.reset("NO_BALANCE_RECORDED");
    top.current.querySelector('[name="stock_status"]').focus();
    top.current.scrollIntoView({ block: "nearest" });
  }
  const progress = data ? "Refreshing list…" : list.pending || list.input ? "Searching inventory…"
    : filters.page > 1 ? "Loading page " + filters.page + "…" : list.count ? "Applying filters…" : "Loading inventory…";
  return <>
    <div ref={top} className="inventory-start" tabIndex={-1} role="group" aria-label="Inventory browsing"><InventoryFilters list={list} options={options} /></div>
    {missing > 0 && <div className="inventory-note">
      <button className="inventory-link" onClick={showMissing}>
        {formatQuantity(missing)} registered {missing === 1 ? "item has" : "items have"} no warehouse stock record.
      </button>
      <p>Quantity is unknown. Only a recorded zero counts as out of stock.</p>
    </div>}
    {loading && <div className={data ? "inventory-note" : "inventory-placeholder"} role="status">{progress}</div>}
    {error && <div role="alert" className="inventory-note">
      {errorText(error)} {data && "List may be outdated."}
      <Button variant="secondary" onClick={list.retry}>Retry list</Button>
    </div>}
    {data && <>
      {data.items.length ? <>
        <CentralInventoryTable items={data.items} onView={(id, trigger) => setSelected({ id, trigger })} />
        <Pagination pagination={data.pagination} change={paginate} />
      </> : list.count || list.input ? <Empty title="No matching items" detail="Try another search or reset filters." />
        : <Empty title="No recorded inventory" detail="There are no balances to display for this warehouse." />}
      <div className="inventory-note">List updated {timeFormat.format(new Date(data.retrieved_at))} · Colombo time</div>
    </>}
    {selected && <InventoryItemDetails key={selected.id} id={selected.id} revision={revision}
      onClose={() => { setSelected(null); selected.trigger.focus(); }} />}
  </>;
}

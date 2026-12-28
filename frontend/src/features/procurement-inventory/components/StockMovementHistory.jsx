import { useRef, useState } from "react";
import { Badge, Button, Card, Empty } from "../../../components/common";
import { useInventoryPage, useInventoryRead } from "../hooks/useInventoryList";
import { formatQuantity } from "../utils/quantityFormatter";
import { timeFormat } from "../utils/inventory";
import { movementError, referenceLabel, signedChange, typeLabel } from "../utils/stockMovements";
import { Pagination } from "./InventoryPagination";
import { StockMovementDetails } from "./StockMovementDetails";
import { StockMovementFilters } from "./StockMovementFilters";

const defaults = {
  direction: "ALL", movement_type: "", reference_type: "", missing_reference_type: "",
  from_date: "", to_date: "", page: 1, limit: 10, sort: "newest",
};

function Feedback({ result, description }) {
  if (result.loading) return <div className="inventory-note" role="status">
    {result.data ? "Refreshing " + description : result.pending ? "Searching movements" : "Loading " + description}…
  </div>;
  if (!result.error) return null;
  return <div className="inventory-note" role="alert">{movementError(result.error)}
    {result.data && " This information may be outdated."}
    <Button variant="secondary" onClick={result.retry}>Retry {description}</Button>
  </div>;
}

function MovementTable({ rows, onView }) {
  return <div className="table-wrap" tabIndex={0} role="region" aria-label="Recorded movements">
    <table>
      <thead><tr><th>Recorded · Colombo</th><th>Item</th><th>Movement type</th>
        <th>Change</th><th>Reference</th><th>Performed by</th><th>Details</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.movement_id}>
        <td><time dateTime={row.created_at}>{timeFormat.format(new Date(row.created_at))}</time></td>
        <td><b>{row.item_name}</b> {!row.item_is_active && <Badge tone="gray">Inactive</Badge>}
          <small>{row.item_code}</small></td>
        <td>{typeLabel(row.movement_type)}</td>
        <td><b>{signedChange(row)}</b><small>
          <Badge tone={row.direction === "INCOMING" ? "green" : row.direction === "OUTGOING" ? "red" : "orange"}>
            {typeLabel(row.direction)}
          </Badge>
        </small></td>
        <td>{referenceLabel(row)}</td>
        <td>{row.performed_by_name}</td>
        <td><button className="inventory-link" aria-label={"View movement " + row.movement_id + " for " + row.item_name}
          onClick={e => onView(row.movement_id, e.currentTarget)}>View</button></td>
      </tr>)}</tbody>
    </table>
  </div>;
}

function Results({ list, onView }) {
  const { data, filters, invalidRange, change } = list;
  const top = useRef(null);
  function paginate(key, value) {
    change(key, value);
    top.current.focus({ preventScroll: true });
    top.current.scrollIntoView({ block: "start" });
  }
  const empty = filters.item_id ? "No recorded movements for this item"
    : filters.direction === "OUTGOING" ? "No outgoing movements"
      : list.input || Object.keys(defaults).some(k => !["page","limit","sort"].includes(k) && filters[k] !== defaults[k])
        ? "No matching movements" : "No recorded movements";
  if (invalidRange) return <div className="inventory-note" role="alert">From date must be on or before To date.</div>;
  return <div className="inventory-start" ref={top} role="group" aria-label="Movement results" tabIndex={-1}>
    <Feedback result={list} description="movements" />
    {data && <>
      {!data.movements.length ? <Empty title={empty} detail={onView ? "Check the selected filters and dates." : "Recorded entries will appear here."} />
        : <>
          {onView ? <MovementTable rows={data.movements} onView={onView} />
            : data.movements.map(row => <div className="movement-entry" key={row.movement_id}>
              <b>{typeLabel(row.movement_type)} · {signedChange(row)}</b>
              <p>{timeFormat.format(new Date(row.created_at))} · Colombo</p>
              <p>{referenceLabel(row)} · {row.performed_by_name}</p>
            </div>)}
          <Pagination pagination={data.pagination} change={paginate} noun="movements" label="Movement pages" />
        </>}
      <div className="inventory-note">History updated {timeFormat.format(new Date(data.retrieved_at))} · Colombo time</div>
    </>}
  </div>;
}

export function ItemMovementHistory({ id, revision }) {
  const list = useInventoryPage("movements", { item_id: id, page: 1, limit: 10, sort: "newest" }, revision);
  return <Results list={list} />;
}

export function StockMovementHistory({ active, revision }) {
  const meta = useInventoryRead("movements/summary", revision);
  const list = useInventoryPage("movements", defaults, revision);
  const [selected, setSelected] = useState(null);
  if (!active && selected) setSelected(null);
  const counts = meta.data?.summary;
  return <Card className="movement-history" title="Stock Movement History"
    subtitle="Central Warehouse · WH-01 · Recorded movements only. Some stock changes may be absent.">
    <Feedback result={meta} description="summary" />
    {counts && <div className="movement-summary">
      <span>Total recorded <b>{formatQuantity(counts.total)}</b></span>
      <span>Incoming <b>{formatQuantity(counts.incoming)}</b></span>
      <span>Outgoing <b>{formatQuantity(counts.outgoing)}</b></span>
      {counts.invalid_count > 0 && <Badge tone="orange">Invalid quantity · {formatQuantity(counts.invalid_count)}</Badge>}
      <small>Warehouse totals · {timeFormat.format(new Date(meta.data.retrieved_at))} Colombo</small>
    </div>}
    <StockMovementFilters list={list} meta={meta.data} />
    <Results list={list} onView={(id, trigger) => setSelected({ id, trigger })} />
    {selected && <StockMovementDetails id={selected.id} revision={revision} key={selected.id}
      close={() => { setSelected(null); selected.trigger.focus(); }} />}
  </Card>;
}

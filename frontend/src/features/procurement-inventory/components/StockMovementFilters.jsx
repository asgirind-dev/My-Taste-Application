import { typeLabel } from "../utils/stockMovements";

export function StockMovementFilters({ list, meta }) {
  const { filters, input, change, reset } = list;
  const count = ["direction", "movement_type", "reference_type", "missing_reference_type", "from_date", "to_date"]
    .filter(key => filters[key] && (key !== "direction" || filters[key] !== "ALL")).length;
  const reference = filters.missing_reference_type ? "missing" : filters.reference_type ? "type:" + filters.reference_type : "";
  function setReference(value) {
    change("missing_reference_type", value === "missing" ? "true" : "");
    change("reference_type", value.startsWith("type:") ? value.slice(5) : "");
  }
  return <div className="inventory-tools">
    <div className="inventory-fields">
      <label>Search movements
        <input type="search" maxLength={255} placeholder="Name or code" value={input}
          onChange={e => change("search", e.target.value)} />
      </label>
      <label>Direction
        <select name="direction" value={filters.direction} onChange={e => change("direction", e.target.value)}>
          <option value="ALL">All movements</option>
          <option value="INCOMING">Incoming</option>
          <option value="OUTGOING">Outgoing</option>
        </select>
      </label>
      <label>Sort movements
        <select name="movement_sort" value={filters.sort} onChange={e => change("sort", e.target.value)}>
          <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
        </select>
      </label>
    </div>
    <details>
      <summary>Movement filters{count > 0 && " (" + count + " active)"}</summary>
      <div className="inventory-fields advanced">
        <label>Movement type
          <select name="movement_type" value={filters.movement_type} onChange={e => change("movement_type", e.target.value)}>
            <option value="">All movement types</option>
            {meta?.movement_types.map(type => <option value={type} key={type}>{typeLabel(type)}</option>)}
          </select>
        </label>
        <label>Reference type
          <select name="reference_type" value={reference} onChange={e => setReference(e.target.value)}>
            <option value="">All reference types</option>
            {meta?.reference_types.map(type => type === null
              ? <option key="missing" value="missing">No reference type</option>
              : <option value={"type:" + type} key={"type:" + type}>{typeLabel(type)}</option>)}
          </select>
        </label>
        <label>From date
          <input type="date" name="from_date" value={filters.from_date} onChange={e => change("from_date", e.target.value)} />
        </label>
        <label>To date
          <input type="date" name="to_date" value={filters.to_date} onChange={e => change("to_date", e.target.value)} />
        </label>
      </div>
    </details>
    <button className="inventory-link" onClick={() => reset()}>Reset filters</button>
  </div>;
}

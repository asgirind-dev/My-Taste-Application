import { Button } from "../../../components/common";
import { ITEM_TYPE_LABELS } from "../../../../../shared/itemTypes.mjs";
import { errorText } from "../utils/inventory";

const statuses = {
  RECORDED: "Recorded inventory", ALL: "All stock statuses", IN_STOCK: "In stock",
  LOW_STOCK: "Low stock", OUT_OF_STOCK: "Out of stock", NO_BALANCE_RECORDED: "No Stock Record",
};
const sorting = {
  item_name_asc: "Item name A–Z", item_name_desc: "Item name Z–A",
  item_code_asc: "Item code A–Z", item_code_desc: "Item code Z–A",
  stock_priority: "Stock priority", updated_desc: "Updated newest first", updated_asc: "Updated oldest first",
};

export function InventoryFilters({ list, options }) {
  const { input, filters, change, reset, count } = list;
  function select(key, label, choices) {
    return <label>{label}
      <select name={key} value={filters[key]} onChange={(e) => change(key, e.target.value)}>
        {Object.entries(choices).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    </label>;
  }
  return <div className="inventory-tools">
    <div className="inventory-fields">
      <label>Search inventory
        <input type="search" placeholder="Name or code" maxLength={255} value={input}
          onChange={(e) => change("search", e.target.value)} />
      </label>
      {select("stock_status", "Stock status", statuses)}
      {select("sort", "Sort by", sorting)}
    </div>
    <details>
      <summary>Filters{count > 0 && " (" + count + " active)"}</summary>
      <div className="inventory-fields advanced">
        <label>Category
          <select name="category_id" value={filters.category_id} onChange={(e) => change("category_id", e.target.value)}>
            <option value="">All categories</option>
            {options.data?.categories.map((c) => <option value={c.category_id} key={c.category_id}>{c.category_name}</option>)}
          </select>
        </label>
        {select("item_type", "Item type", { "": "All types", ...ITEM_TYPE_LABELS })}
        {select("activation", "Activation", { DEFAULT: "Default inventory population", ACTIVE: "Active items",
          INACTIVE: "Inactive items", ALL: "All items" })}
        {select("threshold_state", "Minimum threshold", { ALL: "All threshold states", CONFIGURED: "Configured",
          NOT_CONFIGURED: "Not Configured", NOT_APPLICABLE: "Not applicable" })}
      </div>
      {options.loading && <p role="status">Loading categories…</p>}
      {options.error && <div role="alert">{errorText(options.error)}
        <Button variant="secondary" onClick={options.retry}>Retry categories</Button></div>}
    </details>
    <button className="inventory-link" onClick={() => reset()}>Reset filters</button>
  </div>;
}

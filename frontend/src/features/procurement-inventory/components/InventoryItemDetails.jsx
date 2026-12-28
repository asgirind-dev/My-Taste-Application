import { useState } from "react";
import { ItemMovementHistory } from "./StockMovementHistory";
import { Button, Modal } from "../../../components/common";
import { useInventoryRead } from "../hooks/useInventoryList";
import { formatQuantity, formatThreshold } from "../utils/quantityFormatter";
import { errorText, stockLevel, timeFormat } from "../utils/inventory";
import { itemTypeLabel } from "../utils/supplierItemForm";
import { StockBadge } from "./CentralInventoryTable";

export function InventoryItemDetails({ id, revision, onClose }) {
  const { data, error, loading, retry } = useInventoryRead("items/" + id, revision);
  const [history, setHistory] = useState(false);
  const item = data?.item;
  const unit = item?.unit_abbreviation;
  return <Modal title="Inventory item details" onClose={onClose} focusOnOpen>
    {loading && <p role="status">Loading item details…</p>}
    {error && <div role="alert">{errorText(error)} {data && "Details may be outdated."}
      <Button variant="secondary" onClick={(event) => {
        event.currentTarget.closest('[role="dialog"]').querySelector('[aria-label="Close"]').focus();
        retry();
      }}>Retry details</Button></div>}
    {item && <>
      <div className="movement-tabs" role="tablist" aria-label="Item information">
        {["Overview", "Movement History"].map((label, index) => <button key={label} role="tab"
          id={"item-tab-" + index} aria-selected={history === Boolean(index)} aria-controls={"item-panel-" + index}
          tabIndex={history === Boolean(index) ? 0 : -1} onClick={() => setHistory(Boolean(index))}
          onKeyDown={event => {
            if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === "Home" ? false : event.key === "End" ? true : !history;
            setHistory(next);
            event.currentTarget.parentElement.children[Number(next)].focus();
          }}>{label}</button>)}
      </div>
      <div role="tabpanel" tabIndex={history ? 0 : -1} id="item-panel-1" aria-labelledby="item-tab-1" hidden={!history}>
        {history && <><h3>{item.item_name}</h3><ItemMovementHistory id={id} revision={revision} /></>}
      </div>
      <div className="inventory-details" role="tabpanel" tabIndex={history ? -1 : 0} id="item-panel-0" aria-labelledby="item-tab-0" hidden={history}>
        <h3>{item.item_name}</h3>
        <dl>
          <dt>Item code</dt><dd>{item.item_code}</dd>
          <dt>Category</dt><dd>{item.category_name}</dd>
          <dt>Item type</dt><dd>{itemTypeLabel(item.item_type)}</dd>
          <dt>Inventory unit</dt><dd>{item.unit_name} ({unit})</dd>
          <dt>Activation</dt><dd>{item.is_active ? "Active" : "Inactive"}</dd>
          <dt>Warehouse</dt><dd>{data.warehouse.location_name} ({data.warehouse.location_code})</dd>
          <dt>On hand</dt><dd>{formatQuantity(item.quantity_on_hand, unit)}</dd>
          <dt>Minimum</dt><dd>{formatThreshold(item.minimum_quantity, item.threshold_state, unit)}</dd>
          <dt>Threshold</dt><dd>{{ CONFIGURED: "Configured", NOT_CONFIGURED: "Not Configured",
            NOT_APPLICABLE: "Not applicable" }[item.threshold_state]}</dd>
          <dt>Stock status</dt><dd><StockBadge status={item.stock_status} /></dd>
          <dt>Stock level</dt><dd>{stockLevel(item)}</dd>
          <dt>Balance updated</dt><dd>{item.updated_at ? timeFormat.format(new Date(item.updated_at)) : "—"}</dd>
        </dl>
        <small>Retrieved {timeFormat.format(new Date(data.retrieved_at))} · Colombo time</small>
      </div>
    </>}
  </Modal>;
}

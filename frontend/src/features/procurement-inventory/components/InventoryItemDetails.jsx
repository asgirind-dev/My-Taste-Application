import { Button, Modal } from "../../../components/common";
import { useInventoryRead } from "../hooks/useInventoryList";
import { formatQuantity, formatThreshold } from "../utils/quantityFormatter";
import { errorText, stockLevel, timeFormat } from "../utils/inventory";
import { itemTypeLabel } from "../utils/supplierItemForm";
import { StockBadge } from "./CentralInventoryTable";

export function InventoryItemDetails({ id, revision, onClose }) {
  const { data, error, loading, retry } = useInventoryRead("items/" + id, revision);
  const item = data?.item;
  const unit = item?.unit_abbreviation;
  return <Modal title="Inventory item details" onClose={onClose} focusOnOpen>
    {loading && <p role="status">Loading item details…</p>}
    {error && <div role="alert">{errorText(error)} {data && "Details may be outdated."}
      <Button variant="secondary" onClick={(event) => {
        event.currentTarget.closest('[role="dialog"]').querySelector('[aria-label="Close"]').focus();
        retry();
      }}>Retry details</Button></div>}
    {item && <div className="inventory-details">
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
    </div>}
  </Modal>;
}

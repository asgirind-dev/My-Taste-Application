import { Badge, Empty } from "../../../components/common";
import { formatQuantity, formatThreshold } from "../utils/quantityFormatter.js";

function AlertRow({ item, warning = false }) {
  const out = item.stock_status === "OUT_OF_STOCK";
  const minimum = formatThreshold(item.minimum_quantity, item.threshold_state, item.unit);
  const shortfall = formatQuantity(item.shortfall);
  return (
    <div className="alert-row">
      <span className="product-symbol" aria-hidden="true">{item.item_name[0]}</span>
      <div>
        <b>{item.item_name} {!item.is_active && <Badge tone="gray">Inactive</Badge>}</b>
        <small>{formatQuantity(item.quantity_on_hand, item.unit)} on hand · Minimum {minimum}</small>
        {!out && !warning && shortfall !== "—" && <small>{shortfall === "0" ? "At minimum stock level"
          : shortfall + " " + item.unit + " below minimum"}</small>}
      </div>
      <Badge tone={out && !warning ? "red" : "orange"}>{warning ? "No minimum" : out ? "Out of stock" : "Low stock"}</Badge>
    </div>
  );
}

export function InventoryAlerts({ data }) {
  return (
    <>
      {data.alerts.length ? data.alerts.map((item) => <AlertRow key={item.item_id} item={item} />)
        : <Empty title="No low-stock or out-of-stock alerts." detail="Based on recorded inventory and applicable thresholds." />}
      {data.stats.threshold_warnings > 0 && <>
        <div className="inventory-note">
          <b>Missing minimums · {formatQuantity(data.stats.threshold_warnings)}</b>
          <p>Stock sufficiency cannot be checked for these items. Showing {data.warnings.length}.</p>
        </div>
        {data.warnings.map((item) => <AlertRow key={item.item_id} item={item} warning />)}
      </>}
    </>
  );
}

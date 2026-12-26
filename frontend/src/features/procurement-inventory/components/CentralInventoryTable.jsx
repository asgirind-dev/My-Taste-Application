import { Badge } from "../../../components/common";
import { formatQuantity, formatThreshold } from "../utils/quantityFormatter.js";

const labels = {
  NO_BALANCE_RECORDED: ["No Stock Record", "gray"],
  IN_STOCK: ["In stock", "green"],
  LOW_STOCK: ["Low stock", "orange"],
  OUT_OF_STOCK: ["Out of stock", "red"],
};

export function StockBadge({ status }) {
  const [label, tone] = labels[status];
  return <Badge tone={tone}>{label}</Badge>;
}

export function CentralInventoryTable({ items, onView }) {
  return (
    <div className="table-wrap" role="region" aria-label="Warehouse inventory" tabIndex={0}>
      <table>
        <thead><tr><th>Item</th><th>On hand</th><th>Minimum</th><th>Status</th></tr></thead>
        <tbody>
          {items.map((item) => {
            const quantity = formatQuantity(item.quantity_on_hand);
            const minimum = formatThreshold(item.minimum_quantity, item.threshold_state, item.unit_abbreviation);
            return (
              <tr key={item.item_id}>
                <td><button className="inventory-link" onClick={(event) => onView(item.item_id, event.currentTarget)}
                  aria-label={"View details for " + item.item_name + " " + item.item_code}>{item.item_name}</button> {!item.is_active && <Badge tone="gray">Inactive</Badge>}
                  <small>{item.item_code}</small></td>
                <td><b>{quantity}</b>{quantity !== "—" && ` ${item.unit_abbreviation}`}</td>
                <td>{item.threshold_state === "NOT_CONFIGURED" ? <Badge tone="orange">{minimum}</Badge> : minimum}</td>
                <td><StockBadge status={item.stock_status} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

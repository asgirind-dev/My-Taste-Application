import { Button, Modal } from "../../../components/common";
import { useSupplierItems } from "../hooks/useSupplierItems.js";
import { pricingBasis, quotation } from "../utils/purchaseForm.js";
import { formatQuantity } from "../utils/quantityFormatter.js";
import { assignmentStatus, itemTypeLabel } from "../utils/supplierItemForm.js";

export function SupplierItemsSummary({ supplier, onOpen }) {
  const summary = supplier.supplied_items_summary ?? { active_count: 0, available_count: 0, item_types: [] };
  const { active_count, available_count, item_types } = summary;
  const label = available_count
    ? `${formatQuantity(available_count)} ${available_count === 1 ? "item" : "items"}`
    : active_count ? "Unavailable" : "Not assigned";
  return (
    <>
      <button type="button" className="table-action"
        aria-label={`${label}. View supplied items for ${supplier.supplier_name}`}
        onClick={onOpen}>{label}</button>
      {item_types.length > 0 && <small>{item_types.map(itemTypeLabel).sort().join(", ")}</small>}
      {available_count > 0 && active_count > available_count && <small>{formatQuantity(active_count - available_count)} unavailable</small>}
    </>
  );
}

export function SupplierItemsDetails({ supplier, onClose }) {
  const { data, error, loading, retry } = useSupplierItems(supplier.supplier_id);
  return (
    <Modal title="Supplied item details" description={supplier.supplier_name} onClose={onClose} wide focusOnOpen>
      {loading && <p role="status">Loading supplied items…</p>}
      {error && (
        <>
          <p className="inline-error" role="alert">{error}</p>
          <Button type="button" variant="secondary" onClick={retry}>Try again</Button>
        </>
      )}
      {data && (data.items.length ? (
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Saved mappings">
          <table aria-label="Saved supplier item mappings">
            <thead><tr><th>Item Code</th><th>Item Name</th><th>Item Type</th><th>Unit</th><th>Price for Quantity (LKR)</th><th>Description</th><th>Availability</th></tr></thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.supplier_item_id}>
                  <td>{item.item_code}</td><td>{item.item_name}</td><td>{itemTypeLabel(item.item_type)}</td>
                  <td>{item.unit || "—"}</td>
                  <td>{quotation(item)}{item.unit_cost == null && <small>Pricing quantity {pricingBasis(item)}</small>}</td>
                  <td className="whitespace-pre-wrap wrap-anywhere">{item.item_description || "—"}</td>
                  <td>{assignmentStatus(item, data.supplier.is_active)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p>No supplied item mappings.</p>)}
    </Modal>
  );
}

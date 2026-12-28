import { Button } from "../../../components/common";
import { formatQuantity } from "../utils/quantityFormatter";

export function Pagination({ pagination, change, noun = "items", label = "Inventory pages" }) {
  const { page, limit, total, has_previous, has_next } = pagination;
  return <nav className="inventory-pages" aria-label={label}>
    <span role="status">Showing {formatQuantity((page - 1) * limit + 1)}–{formatQuantity(Math.min(page * limit, total))}
      {" of "}{formatQuantity(total)} {noun}</span>
    <label>Rows <select tabIndex={0} name="limit" value={limit} onChange={(e) => change("limit", Number(e.target.value))}>
      {[10, 25, 50].map((size) => <option key={size}>{size}</option>)}
    </select></label>
    <Button variant="secondary" disabled={!has_previous} onClick={() => change("page", page - 1)}>Previous</Button>
    <Button variant="secondary" disabled={!has_next} onClick={() => change("page", page + 1)}>Next</Button>
  </nav>;
}

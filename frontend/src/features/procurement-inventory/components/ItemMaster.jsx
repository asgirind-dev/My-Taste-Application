import { useEffect, useId, useRef, useState } from "react";
import { Badge, Button, Card, Field, Icon, Modal, Search } from "../../../components/common";
import {
  createItem, getCategories, getItemById, getUnits, setItemStatus, updateItem,
} from "../services/itemService.js";
import { defaultCategoryId, generateItemCode, ITEM_TYPES } from "../utils/itemForm.js";
import { supportsMinimumStockThreshold } from "../../../../../shared/itemThresholds.mjs";
import { formatQuantity, formatThreshold } from "../utils/quantityFormatter.js";

const DEFAULT_TYPE = "RAW_MATERIAL";

export function ItemMaster({ itemList, dialog, setDialog, search, setSearch, filters, setFilters, notify }) {
  const { items, loading, error, refresh, showSavedItem } = itemList;
  const { type, status } = filters;
  const query = search.trim().toLowerCase();
  const filtered = items.filter((item) =>
    `${item.item_code} ${item.item_name}`.toLowerCase().includes(query) &&
    (type === "all" || item.item_type === type) &&
    (status === "all" || item.is_active === (status === "active")),
  );

  async function afterSave(message, savedItem) {
    if (savedItem) showSavedItem(savedItem);
    setDialog(null);
    notify(message);
    await refresh();
  }

  return (
    <>
      <Card>
        <div className="table-tools">
          <Search value={search} onChange={setSearch} placeholder="Search items…" />
          <select value={type} onChange={(event) => setFilters({ ...filters, type: event.target.value })} aria-label="Filter items by type">
            <option value="all">All Types</option>
            {Object.entries(ITEM_TYPES).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <select value={status} onChange={(event) => setFilters({ ...filters, status: event.target.value })} aria-label="Filter items by status">
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
          <Button variant="secondary" onClick={refresh} disabled={loading}>
            <Icon name="refresh-cw" /> Refresh
          </Button>
          <span className="text-sm text-gray-500">{formatQuantity(filtered.length)} items</span>
        </div>
        {error && <ErrorMessage message={error} />}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Item</th><th>Category</th><th>Type</th><th>Unit</th>
                <th>Threshold</th><th>Status</th><th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading || !filtered.length ? (
                <tr><td colSpan="7" className="py-10 text-center text-gray-500">
                  {loading ? "Loading items…" : error ? "Items unavailable." : "No items found."}
                </td></tr>
              ) : filtered.map((item) => (
                <tr key={item.item_id}>
                  <td><b>{item.item_name}</b><small>{item.item_code}</small></td>
                  <td>{item.category}</td>
                  <td>{item.item_type?.replaceAll("_", " ")}</td>
                  <td>{item.unit}</td>
                  <td>
                    {supportsMinimumStockThreshold(item.item_type) ? formatThreshold(item.threshold) : (
                      <ThresholdNotApplicable itemType={item.item_type} />
                    )}
                  </td>
                  <td><Badge>{item.is_active ? "Active" : "Inactive"}</Badge></td>
                  <td>
                    <div className="flex flex-wrap items-center gap-2">
                      <button className="table-action" onClick={() => setDialog({ mode: "edit", item })}>Edit</button>
                      <button className="table-action" onClick={() => setDialog({ mode: "status", item })}>
                        {item.is_active ? "Deactivate" : "Activate"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {dialog && (
        <ItemDialog
          key={`${dialog.mode}-${dialog.item?.item_id ?? "new"}`}
          dialog={dialog}
          items={items}
          onClose={() => setDialog(null)}
          afterSave={afterSave}
        />
      )}
    </>
  );
}

function ThresholdNotApplicable({ itemType }) {
  const id = useId();
  const trigger = useRef(null);
  const tooltip = useRef(null);
  const itemTypeLabel = itemType.toUpperCase().replaceAll(" ", "_") === "BAKERY_PRODUCT"
    ? "Bakery Products" : "Prepared Meals";

  function showTooltip() {
    tooltip.current.showPopover({ source: trigger.current });
  }

  function hideTooltip() {
    tooltip.current.hidePopover();
  }

  return (
    <span
      className="inline-flex items-center gap-1 text-(--muted)"
      style={{ "--threshold-anchor": `--threshold-${id.replaceAll(":", "")}` }}
      onPointerLeave={() => { if (document.activeElement !== trigger.current) hideTooltip(); }}
    >
      <span>N/A</span>
      <button
        ref={trigger}
        type="button"
        className="threshold-info inline-grid size-6 place-items-center rounded-full focus-visible:outline-(--blue)"
        aria-label="About this threshold"
        aria-describedby={id}
        onPointerEnter={(event) => { if (event.pointerType === "mouse") showTooltip(); }}
        onFocus={showTooltip}
        onBlur={hideTooltip}
        onClick={showTooltip}
      >
        <Icon name="info" size={13} />
      </button>
      <span ref={tooltip} id={id} role="tooltip" popover="auto" className="threshold-tooltip">
        Minimum stock thresholds are not applicable to {itemTypeLabel}.
      </span>
    </span>
  );
}

function ErrorMessage({ message }) {
  return <p role="alert" className="m-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{message}</p>;
}

function ItemDialog({ dialog, items, onClose, afterSave }) {
  const { mode, item } = dialog;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isStatus = mode === "status";
  const action = item?.is_active ? "Deactivate" : "Activate";
  const title = isStatus ? `${action} item` : mode === "edit" ? "Edit item" : "Add item";
  const close = () => { if (!busy) onClose(); };

  async function save(operation, message) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const saved = await operation();
      await afterSave(message, saved);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={title} onClose={close} wide={mode === "create" || mode === "edit"}>
      {error && <ErrorMessage message={error} />}
      {isStatus ? (
        <>
          <p>{action} {item.item_name} ({item.item_code})?</p>
          <DialogActions close={close} label={action} busy={busy} submit={() => save(
            () => setItemStatus(item.item_id, !item.is_active),
            `Item ${item.is_active ? "deactivated" : "activated"} successfully.`,
          )} />
        </>
      ) : (
        <ItemDetailsForm item={item} items={items} close={close} busy={busy} save={save} clearError={setError} />
      )}
    </Modal>
  );
}

function DialogActions({ close, label, submit, busy, disabled = false }) {
  return (
    <div className="modal-actions">
      <Button type="button" variant="secondary" onClick={close} disabled={busy}>Cancel</Button>
      <Button type={submit ? "button" : "submit"} onClick={submit} disabled={busy || disabled}>
        {busy ? "Saving…" : label}
      </Button>
    </div>
  );
}

function ItemDetailsForm({ item, items, close, busy, save, clearError }) {
  const itemId = item?.item_id;
  const [result, setResult] = useState(null);

  useItemDialogData(itemId, loadItemForm, setResult);

  if (!result) return <p role="status">Loading item details…</p>;
  if (result.error) return <ErrorMessage message={result.error} />;

  return <ItemFields {...result} editing={Boolean(item)} items={items} close={close} busy={busy} save={save} clearError={clearError} />;
}

async function loadItemForm(itemId) {
  const [categories, units, item] = await Promise.all([
    getCategories(), getUnits(), itemId ? getItemById(itemId) : null,
  ]);
  return { categories, units, item };
}

function ItemFields({ item, categories, units, editing, items, close, busy, save, clearError }) {
  const [subCode, setSubCode] = useState("");
  const originalThresholdApplicable = supportsMinimumStockThreshold(item?.item_type);
  const savedThreshold = originalThresholdApplicable ? item?.minimum_quantity ?? "" : "";
  const [form, setForm] = useState(() => ({
    item_type: item?.item_type ?? DEFAULT_TYPE,
    item_code: item?.item_code ?? "",
    item_name: item?.item_name ?? "",
    category_id: item ? String(item.category_id) : defaultCategoryId(categories, DEFAULT_TYPE),
    unit_id: item ? String(item.unit_id) : "",
    minimum_quantity: savedThreshold,
  }));
  const thresholdApplicable = supportsMinimumStockThreshold(form.item_type);
  const requiresThreshold = editing && (!originalThresholdApplicable || item.minimum_quantity !== null);
  const code = editing ? form.item_code : generateItemCode(items, form.item_type, subCode);
  const update = (field) => (event) => {
    const value = event.target.value;
    setForm((current) => ({ ...current, [field]: value }));
  };

  function changeType(event) {
    const itemType = event.target.value;
    clearError("");
    setForm((current) => ({
      ...current,
      item_type: itemType,
      category_id: editing ? current.category_id : defaultCategoryId(categories, itemType),
      minimum_quantity: !supportsMinimumStockThreshold(itemType) ? "" :
        supportsMinimumStockThreshold(current.item_type) ? current.minimum_quantity : savedThreshold,
    }));
  }

  function submit(event) {
    event.preventDefault();
    save(() => {
      const itemCode = code.trim();
      const itemName = form.item_name.trim();
      if (!itemCode || !itemName) throw new Error("Item code and name are required.");
      if (itemCode.length > 255) throw new Error("Item code must contain at most 255 characters.");
      if (itemCode !== item?.item_code &&
          items.some((entry) => entry.item_id !== item?.item_id && entry.item_code.toLowerCase() === itemCode.toLowerCase())) {
        throw new Error("That item code already exists.");
      }
      const payload = {
        ...form,
        item_code: itemCode,
        item_name: itemName,
        category_id: Number(form.category_id),
        unit_id: Number(form.unit_id),
      };
      if (!thresholdApplicable || payload.minimum_quantity === "" ||
          (originalThresholdApplicable && payload.minimum_quantity === item?.minimum_quantity)) {
        delete payload.minimum_quantity;
      }
      return editing ? updateItem(item.item_id, payload) : createItem(payload);
    }, editing ? "Item updated successfully." : "Item created successfully.");
  }

  return (
    <form onSubmit={submit}>
      <fieldset className="form-grid" disabled={busy}>
        <Field label="Item type">
          <select value={form.item_type} onChange={changeType}>
            {Object.entries(ITEM_TYPES).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </Field>
        {!editing && (
          <Field label="Sub-category code">
            <input value={subCode} onChange={(event) => setSubCode(event.target.value.replace(/[^a-z]/gi, "").toUpperCase())}
              placeholder="e.g. FLR, FLOUR, BRD" required />
          </Field>
        )}
        <Field label={editing ? "Item code" : "Item code (auto-generated)"}>
          <input value={code} onChange={update("item_code")} readOnly={!editing} required maxLength={255}
            className={editing ? "" : "bg-gray-100 cursor-not-allowed"} />
        </Field>
        <Field label="Category">
          <select value={form.category_id} onChange={update("category_id")} required>
            <option value="" disabled>{categories.length ? "Select a category" : "No categories available"}</option>
            {categories.map((category) => <option key={category.category_id} value={category.category_id}>{category.category_name}</option>)}
          </select>
        </Field>
        <Field label="Item name">
          <input value={form.item_name} onChange={update("item_name")} required maxLength={255} />
        </Field>
        <Field label="Unit">
          <select value={form.unit_id} onChange={update("unit_id")} required>
            <option value="" disabled>{units.length ? "Select a unit" : "No units available"}</option>
            {units.map((unit) => <option key={unit.unit_id} value={unit.unit_id}>{unit.unit_name} ({unit.abbreviation})</option>)}
          </select>
        </Field>
        {thresholdApplicable && (
          <Field label="Minimum threshold (Central Warehouse)">
            <input type="number" min="0" max="999999999999.99" step="0.01" value={form.minimum_quantity}
              required={requiresThreshold} onChange={update("minimum_quantity")} />
          </Field>
        )}
      </fieldset>
      <DialogActions close={close} label={editing ? "Save changes" : "Create item"} busy={busy}
        disabled={!categories.length || !units.length} />
    </form>
  );
}

function useItemDialogData(itemId, load, setResult) {
  useEffect(() => {
    let current = true;
    load(itemId).then(
      (data) => { if (current) setResult(data); },
      (failure) => { if (current) setResult({ error: failure.message }); },
    );
    return () => { current = false; };
  }, [itemId, load, setResult]);
}

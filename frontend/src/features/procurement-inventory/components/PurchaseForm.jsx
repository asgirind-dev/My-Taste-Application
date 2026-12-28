import { useCallback, useEffect, useRef, useState } from "react";
import { useBlocker } from "react-router-dom";
import { formatQuantity } from "../utils/quantityFormatter.js";
import { Button, Field, Icon, Modal } from "../../../components/common";
import { createPurchase, getEligibleItems, orderPurchase, updatePurchase } from "../services/purchaseService.js";
import { usePurchaseResource } from "../hooks/usePurchaseResource.js";
import {
  businessDate, calculateLine, compareQuotations, formatDifference, formatLkr, pricingBasis, quotation, quotationFields,
} from "../utils/purchaseForm.js";

const typeLabel = (type) => type.replaceAll("_", " ").toLowerCase();

export function PurchaseForm({ draft, options, user, onClose, onSaved }) {
  const [supplierId, setSupplierId] = useState(String(draft?.supplier_id ?? ""));
  const [supplierSearch, setSupplierSearch] = useState("");
  const [date, setDate] = useState(draft?.purchase_date ?? businessDate);
  const [lines, setLines] = useState(() => draft?.items ?? []);
  const [itemType, setItemType] = useState("");
  const [itemSearch, setItemSearch] = useState("");
  const [itemId, setItemId] = useState("");
  const [error, setError] = useState(null);
  const [attempted, setAttempted] = useState(false);
  const [hasChanges, setHasChanges] = useState(false);
  const [quotationEdits, setQuotationEdits] = useState({});
  const editing = Object.keys(quotationEdits).length > 0;
  const dirty = hasChanges || editing;
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  const inFlight = useRef(false);
  const allowNavigation = useRef(false);
  const load = useCallback((signal) => getEligibleItems(supplierId, signal), [supplierId]);
  const catalog = usePurchaseResource(supplierId ? load : null, retry);
  const available = catalog.data ?? [];
  const activeSupplier = options.suppliers.find((supplier) =>
    String(supplier.supplier_id) === supplierId && supplier.is_active);
  const supplierChoices = options.suppliers.filter((supplier) =>
    supplier.is_active && (supplier === activeSupplier || supplier.supplier_name.toLowerCase().includes(supplierSearch.trim().toLowerCase())));
  const usedIds = new Set(lines.map((line) => line.item_id));
  const types = [...new Set(available.map((item) => item.item_type))].sort();
  const itemChoices = available.filter((item) =>
    !usedIds.has(item.item_id) && (!itemType || item.item_type === itemType)
    && `${item.item_code} ${item.item_name} ${item.item_description ?? ""}`.toLowerCase().includes(itemSearch.trim().toLowerCase()));
  const selected = itemChoices.find((entry) => String(entry.item_id) === itemId);
  // Only applied quotations contribute to the purchase total and submission.
  const preview = lines.map((line) => calculateLine(line.quantity, line.unit_cost, line.pricing_quantity));
  const total = preview.reduce((sum, line) => sum + (line.total ?? 0n), 0n);
  const hasInvalidAmount = preview.some((line) => line.total === null);
  const hasUnavailable = lines.some((line) => !available.some((item) => item.item_id === line.item_id));
  const fieldError = (field) => Object.hasOwn(error?.errors ?? {}, field) ? error.errors[field] : undefined;

  const shouldBlock = useCallback(({ currentLocation, nextLocation }) =>
    !allowNavigation.current && (dirty || inFlight.current)
      && currentLocation.pathname !== nextLocation.pathname, [dirty]);
  const blocker = useBlocker(shouldBlock);

  useEffect(() => {
    if (blocker.state !== "blocked") return;
    if (inFlight.current || !window.confirm("Discard unsaved purchase changes?")) blocker.reset();
    else blocker.proceed();
  }, [blocker]);

  useEffect(() => {
    if (!dirty && !saving) return;
    const warnUnload = (event) => { event.preventDefault(); event.returnValue = ""; };
    // Sign-out clears session state before it navigates, so confirm before its click handler runs.
    const warnSignOut = (event) => {
      if (!event.target.closest?.(".sidebar-bottom button:last-child")) return;
      if (inFlight.current || !window.confirm("Discard unsaved purchase changes?")) {
        event.preventDefault();
        event.stopPropagation();
      } else {
        allowNavigation.current = true;
      }
    };
    window.addEventListener("beforeunload", warnUnload);
    document.addEventListener("click", warnSignOut, true);
    return () => {
      window.removeEventListener("beforeunload", warnUnload);
      document.removeEventListener("click", warnSignOut, true);
    };
  }, [dirty, saving]);

  function close() {
    if (!inFlight.current && (!dirty || window.confirm("Discard unsaved purchase changes?"))) onClose();
  }

  function changed() {
    setHasChanges(true);
    setError(null);
  }

  function changeSupplier(next) {
    if (lines.length && !window.confirm("Changing the supplier clears the selected purchase items. Continue?")) return;
    setSupplierId(next);
    setLines([]);
    setQuotationEdits({});
    setItemType("");
    setItemSearch("");
    setItemId("");
    changed();
  }

  function addItem() {
    if (!selected) return;
    const line = { ...selected, quantity: "1", ...quotationFields(selected) };
    setLines((current) => [...current, line]);
    if (selected.unit_cost == null) editQuotation(line);
    setItemId("");
    changed();
  }

  function changeLine(id, fields) {
    setLines((current) => current.map((line) => line.item_id === id ? { ...line, ...fields } : line));
    changed();
  }

  function editQuotation(line, fields = quotationFields(line)) {
    setQuotationEdits((current) => ({ ...current, [line.item_id]: fields }));
  }

  function cancelQuotation(id) {
    setQuotationEdits((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  }

  function applyQuotation(line, fields) {
    if (calculateLine(line.quantity, fields.unit_cost, fields.pricing_quantity).total === null) return;
    changeLine(line.item_id, quotationFields(fields));
    cancelQuotation(line.item_id);
  }

  async function save(status) {
    if (inFlight.current || editing) return;
    setAttempted(true);
    if (!activeSupplier || !date || !lines.length || hasUnavailable || hasInvalidAmount) return;
    if (status === "ORDERED" && !window.confirm("Place this order? Ordered purchases cannot be edited. This records the order in My Taste.")) return;
    inFlight.current = true;
    setSaving(true);
    setError(null);
    const body = {
      supplier_id: Number(supplierId),
      purchase_date: date,
      items: lines.map(({ item_id, quantity, pricing_quantity, unit_cost }) => ({ item_id, quantity, pricing_quantity, unit_cost })),
    };
    try {
      let saved;
      if (!draft) saved = await createPurchase({ ...body, status });
      else if (status === "DRAFT") saved = await updatePurchase(draft.purchase_id, { ...body, revision: draft.revision });
      else saved = await orderPurchase(draft.purchase_id, dirty ? { ...body, revision: draft.revision } : { revision: draft.revision });
      onSaved(saved);
    } catch (failure) {
      setError(failure);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  const submissionBlocked = saving || editing || catalog.loading || Boolean(catalog.error);
  const chosenUnavailable = supplierId && !activeSupplier;

  return (
    <Modal title={draft ? "Edit purchase draft" : "New purchase"} onClose={close} wide focusOnOpen>
      <form onSubmit={(event) => { event.preventDefault(); save("DRAFT"); }}>
        <fieldset className="form-grid" disabled={saving}>
          <Field label="Search suppliers">
            <input value={supplierSearch} onChange={(event) => setSupplierSearch(event.target.value)} />
          </Field>
          <Field label="Supplier" required error={fieldError("supplier_id") || ((chosenUnavailable || (attempted && !supplierId)) ? "Select an active supplier." : undefined)}>
            <select required value={supplierId} onChange={(event) => changeSupplier(event.target.value)}>
              <option value="">Select supplier</option>
              {chosenUnavailable && <option value={supplierId} disabled>{draft?.supplier_name} (inactive)</option>}
              {supplierChoices.map((supplier) => <option key={supplier.supplier_id} value={supplier.supplier_id}>{supplier.supplier_name}</option>)}
            </select>
          </Field>
          <Field label="Purchase date" required error={fieldError("purchase_date") || (attempted && !date ? "Enter a purchase date." : undefined)}>
            <input type="date" min="0001-01-01" max="9999-12-31" required value={date}
              onChange={(event) => { setDate(event.target.value); changed(); }} />
          </Field>
          <Field label="Warehouse"><input value={options.warehouse.location_name} readOnly /></Field>
          <Field label="Purchase reference"><input value={draft?.reference_no ?? "Assigned when saved"} readOnly /></Field>
          <Field label="Recorded by"><input value={draft?.recorded_by_name ?? user?.full_name ?? user?.username ?? "Signed-in user"} readOnly /></Field>
        </fieldset>

        <fieldset disabled={saving} className="mt-5">
          <legend className="mb-3 font-semibold">Purchase items</legend>
          {catalog.loading && <p role="status">Loading supplier items…</p>}
          {catalog.error && activeSupplier && <div role="alert" className="mb-3 text-red-700">
            {catalog.error.message} <button type="button" className="table-action" onClick={() => setRetry((value) => value + 1)}>Retry</button>
          </div>}
          {catalog.data && !available.length && <p className="mb-3 text-sm text-gray-600">This supplier has no eligible items. Assign supplied items in Supplier Management.</p>}
          {activeSupplier && !catalog.loading && !catalog.error && <button type="button" className="table-action mb-3" onClick={() => setRetry((value) => value + 1)}>Refresh available items</button>}
          {!supplierId && <p className="mb-3 text-sm text-gray-600">Select a supplier to load its items.</p>}
          {available.length > 0 && <>
            <div className="form-grid">
              <Field label="Item type">
                <select value={itemType} onChange={(event) => { setItemType(event.target.value); setItemId(""); }}>
                  <option value="">All item types</option>
                  {types.map((type) => <option key={type} value={type}>{typeLabel(type)}</option>)}
                </select>
              </Field>
              <Field label="Search items"><input value={itemSearch} onChange={(event) => { setItemSearch(event.target.value); setItemId(""); }} /></Field>
              <Field label="Specific item">
                <select value={itemId} onChange={(event) => setItemId(event.target.value)}>
                  <option value="">{itemChoices.length ? "Select item" : "No available matches"}</option>
                  {itemChoices.map((item) => <option key={item.item_id} value={item.item_id}>{item.item_code} · {item.item_name} ({item.unit})</option>)}
                </select>
              </Field>
            </div>
            {selected && <p className="mb-2 text-sm" role="status">
              Registered Supplier Quotation {quotation(selected)} {selected.item_description}
            </p>}
            <Button type="button" variant="secondary" className="mb-3" disabled={!selected} onClick={addItem}>Add item</Button>
          </>}
          {!lines.length && <p className={attempted ? "text-sm text-red-700" : "text-sm text-gray-600"}>{fieldError("items") ?? "Add at least one purchase item."}</p>}
          {lines.map((line, index) => {
            const item = available.find(({ item_id }) => item_id === line.item_id);
            const edit = quotationEdits[line.item_id];
            const fields = edit ?? line;
            const amount = edit ? calculateLine(line.quantity, edit.unit_cost, edit.pricing_quantity) : preview[index];
            const comparison = compareQuotations(line, item, preview[index].total);
            const basisError = edit ? amount.errors.pricing_quantity
              : fieldError(`items.${index}.pricing_quantity`) || amount.errors.pricing_quantity;
            const priceError = edit ? amount.errors.unit_cost
              : fieldError(`items.${index}.unit_cost`) || ((attempted || line.unit_cost) && amount.errors.unit_cost);
            const priceLabel = amount.errors.pricing_quantity ? "Actual Purchase Price (LKR)"
              : `Actual Purchase Price (LKR) for ${pricingBasis({ pricing_quantity: fields.pricing_quantity, unit: line.unit })}`;
            const unavailable = Boolean(catalog.data || chosenUnavailable) && !item;
            const itemError = fieldError(`items.${index}.item_id`) || (unavailable ? "This item is unavailable for this supplier. Remove it to continue." : "");
            return (
              <section key={line.item_id} className="my-3 rounded-lg border border-gray-200 p-3" aria-label={line.item_name}>
                <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <b>{line.item_code} · {line.item_name}</b>
                    <p className="text-sm text-gray-600">{typeLabel(line.item_type)} · {line.unit}</p>
                    {item?.item_description && <p className="text-sm text-gray-600">{item.item_description}</p>}
                    {itemError && <p className="text-sm text-red-700">{itemError}</p>}
                  </div>
                  <button className="table-action" type="button" aria-label={`Remove ${line.item_name}`} onClick={() => {
                    cancelQuotation(line.item_id);
                    setLines((current) => current.filter(({ item_id }) => item_id !== line.item_id));
                    changed();
                  }}>Remove item</button>
                </div>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md bg-gray-50 p-3">
                  {item && <div>
                    <p className="text-xs text-gray-600">Registered Supplier Quotation</p>
                    <strong className="text-sm tabular-nums">{quotation(item)}</strong>
                    {item.unit_cost == null && <p className="text-xs text-gray-600">
                      Pricing quantity {pricingBasis(item)}. {line.unit_cost === "" && "Enter and apply the actual purchase quotation."}
                    </p>}
                  </div>}
                  {edit ? <span className="inline-flex items-center gap-1 text-sm font-semibold text-blue-800" role="status">
                    <Icon name="info" size={15} /> Editing quotation
                  </span> : <Button type="button" variant="secondary"
                    onClick={() => editQuotation(line)}>
                    {line.unit_cost === "" ? "Enter Quotation" : "Override Quotation"}
                  </Button>}
                </div>
                <div className="form-grid">
                  <Field label={`Order Quantity (${line.unit})`} error={fieldError(`items.${index}.quantity`) || preview[index].errors.quantity}>
                    <input inputMode="decimal" value={line.quantity} onChange={(event) => changeLine(line.item_id, { quantity: event.target.value })} />
                  </Field>
                  <Field label={`Pricing Quantity (${line.unit})`}
                    error={basisError && <span role="alert">{basisError}</span>}>
                    <input key={edit ? "editing" : "locked"} autoFocus={Boolean(edit)} inputMode="decimal"
                      className="read-only:bg-gray-100" readOnly={!edit} aria-invalid={Boolean(basisError)}
                      value={edit ? fields.pricing_quantity : formatQuantity(fields.pricing_quantity)}
                      onChange={(event) => edit && editQuotation(line, { ...edit, pricing_quantity: event.target.value })} />
                  </Field>
                  <Field label={priceLabel} error={priceError && <span role="alert">{priceError}</span>}>
                    <input inputMode="decimal" className="read-only:bg-gray-100" readOnly={!edit}
                      aria-invalid={Boolean(priceError)} value={fields.unit_cost} placeholder="Quotation required"
                      onChange={(event) => edit && editQuotation(line, { ...edit, unit_cost: event.target.value })} />
                  </Field>
                  <Field label={edit ? "Line Total (Preview)" : "Line Total"}>
                    <input className="bg-gray-100 font-semibold tabular-nums" readOnly
                      value={amount.total === null ? "\u2014" : formatLkr(amount.total)} />
                  </Field>
                </div>
                {edit && <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button type="button" variant="secondary" onClick={() => cancelQuotation(line.item_id)}>Cancel</Button>
                  <Button type="button" disabled={amount.total === null} onClick={() => applyQuotation(line, edit)}>
                    <Icon name="check" size={15} /> Apply Quotation
                  </Button>
                </div>}
                {comparison && <div className="mt-2 rounded-md bg-amber-50 p-3 text-xs text-amber-950">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p role="status">Actual quotation differs from the registered supplier quotation.</p>
                    <button className="table-action" type="button"
                      onClick={() => applyQuotation(line, item)}>Use Registered Price</button>
                  </div>
                  <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 tabular-nums">
                    <div><dt>Registered quotation total</dt><dd>{formatLkr(comparison.registered)}</dd></div>
                    <div><dt>Actual line total</dt><dd>{formatLkr(comparison.actual)}</dd></div>
                    <div><dt>Price difference</dt><dd className="font-semibold">{formatDifference(comparison.difference)}</dd></div>
                  </dl>
                </div>}
              </section>
            );
          })}
        </fieldset>

        <div className="total-bar"><span>{formatQuantity(lines.length)} distinct items</span><b>{hasInvalidAmount ? "—" : formatLkr(total)}</b></div>
        {editing && <p role="status" className="mt-3 text-sm text-blue-800">
          Apply or cancel all quotation changes before continuing. The purchase total uses applied quotations.
        </p>}
        {error && <p role="alert" className="mt-3 text-red-700">{error.message}</p>}
        <div className="modal-actions">
          <Button type="button" variant="secondary" onClick={close} disabled={saving}>Cancel</Button>
          <Button type="submit" variant="secondary" disabled={submissionBlocked}>Save draft</Button>
          <Button type="button" disabled={submissionBlocked} onClick={() => save("ORDERED")}>Place order</Button>
        </div>
        {saving && <p role="status" className="mt-2 text-sm">Saving purchase…</p>}
      </form>
    </Modal>
  );
}

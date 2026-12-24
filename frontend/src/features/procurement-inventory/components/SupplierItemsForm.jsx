import { useEffect, useState } from "react";
import { Button, Field } from "../../../components/common";
import { pricingBasis, quotation } from "../utils/purchaseForm.js";
import { costError, isPricingQuantity, pricingQuantityError, isValidAmount, ITEM_DESCRIPTION_LIMIT, validateItemDescription } from "../../../../../shared/supplierItems.mjs";
import { getItems } from "../services/itemService.js";
import { assignmentStatus, emptySupplierItemDraft, itemChoices, itemTypeLabel } from "../utils/supplierItemForm.js";

export function SupplierItemsForm({
  assigned, history, supplierActive, draft, setDraft, setAssigned, errors, clearErrors, disabled,
}) {
  const [catalog, setCatalog] = useState({ items: [], loading: true, error: "" });
  const [attempt, setAttempt] = useState(0);
  const [draftError, setDraftError] = useState(null);

  useEffect(() => {
    let current = true;
    getItems({ activeOnly: true }).then(
      (items) => { if (current) setCatalog({ items, loading: false, error: "" }); },
      (error) => { if (current) setCatalog({ items: [], loading: false, error: error.message }); },
    );
    return () => { current = false; };
  }, [attempt]);

  const { types, items } = itemChoices(catalog.items, assigned, draft.type);
  const selected = items.find((item) => String(item.item_id) === draft.itemId);
  const inactive = history.filter((item) => !item.is_active && !assigned.some((active) => active.item_id === item.item_id));
  const typePrompt = catalog.loading ? "Loading item types…"
    : catalog.error ? "Item types unavailable"
    : types.length ? "Select an item type" : "No eligible item types";

  function updateDraft(next) {
    setDraft(next);
    setDraftError(null);
    clearErrors();
  }

  function selectItem(itemId) {
    const saved = history.find((item) => String(item.item_id) === itemId);
    updateDraft({
      ...draft, itemId, pricingQuantity: saved?.pricing_quantity ?? "1",
      description: saved?.item_description ?? "", cost: saved?.unit_cost ?? "",
    });
  }

  function add(item) {
    setAssigned((current) => current.some((entry) => entry.item_id === item.item_id)
      ? current
      : [...current, item]);
    clearErrors();
  }

  function addDraft() {
    if (!selected) return;
    const description = validateItemDescription(draft.description);
    if (description.error) {
      setDraftError({ description: description.error });
      return;
    }
    if (!isPricingQuantity(draft.pricingQuantity)) {
      setDraftError({ quantity: pricingQuantityError });
      return;
    }
    if (!isValidAmount(draft.cost)) {
      setDraftError({ cost: costError });
      return;
    }
    add({
      ...selected, pricing_quantity: draft.pricingQuantity, unit_cost: draft.cost, priceRequired: true,
      is_active: true, item_is_active: true, item_is_eligible: true,
      item_description: description.value,
    });
    updateDraft(emptySupplierItemDraft);
  }

  function refreshCatalog() {
    setCatalog({ items: [], loading: true, error: "" });
    setAttempt((value) => value + 1);
  }

  return (
    <fieldset className="mt-4 space-y-3" disabled={disabled}>
      <legend className="font-semibold">Supplied Items</legend>
      <div className="form-grid">
        <Field label="Item Type">
          <select value={draft.type} disabled={catalog.loading || Boolean(catalog.error)}
            onChange={(event) => updateDraft({ ...emptySupplierItemDraft, type: event.target.value })}>
            <option value="">{typePrompt}</option>
            {types.map((type) => <option key={type} value={type}>{itemTypeLabel(type)}</option>)}
          </select>
        </Field>
        <Field label="Specific Item">
          <select value={selected ? draft.itemId : ""} disabled={!draft.type || catalog.loading || !items.length}
            onChange={(event) => selectItem(event.target.value)}>
            <option value="">{!draft.type ? "Select an item type first" : items.length ? "Select an item" : "No unassigned items of this type"}</option>
            {items.map((item) => (
              <option key={item.item_id} value={item.item_id}>
                {item.item_name} ({item.item_code}){item.unit && ` · ${item.unit}`}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Pricing Quantity" required error={draftError?.quantity}>
          <input inputMode="decimal" disabled={!selected} value={draft.pricingQuantity}
            onChange={(event) => updateDraft({ ...draft, pricingQuantity: event.target.value })} />
        </Field>
        <Field label="Measurement Unit">
          <input readOnly value={selected?.unit ?? ""} />
        </Field>
        <Field label="Price for Quantity (LKR)" required
          error={draftError?.cost}>
          <input inputMode="decimal" disabled={!selected} value={draft.cost}
            onChange={(event) => updateDraft({ ...draft, cost: event.target.value })} />
        </Field>
        <Field label={`Item Description (optional, up to ${ITEM_DESCRIPTION_LIMIT} characters)`} error={draftError?.description}>
          <textarea rows={2} value={draft.description}
            onChange={(event) => updateDraft({ ...draft, description: event.target.value })} />
        </Field>
      </div>
      {selected && isPricingQuantity(draft.pricingQuantity) && isValidAmount(draft.cost) && (
        <p className="text-sm font-semibold" role="status">
          {quotation({ ...selected, pricing_quantity: draft.pricingQuantity, unit_cost: draft.cost })}
        </p>
      )}
      {catalog.error && <p className="inline-error" role="alert">{catalog.error}</p>}
      {errors.draft && <p className="inline-error" role="alert">{errors.draft}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={addDraft} disabled={!selected}>Add to Supplied Items</Button>
        {(draft.type || draft.itemId || draft.description) && (
          <Button type="button" variant="secondary" onClick={() => updateDraft(emptySupplierItemDraft)}>Clear selection</Button>
        )}
        <Button type="button" variant="secondary" onClick={refreshCatalog} disabled={catalog.loading}>Refresh available items</Button>
      </div>
      {errors.supplied_items && <p className="inline-error" role="alert">{errors.supplied_items}</p>}
      {errors.supplied_items_revision && <p className="inline-error" role="alert">{errors.supplied_items_revision}</p>}
      {assigned.length > 0 && (
        <div className="table-wrap">
          <table aria-label="Assigned supplied items">
            <thead><tr><th>Item Type</th><th>Code</th><th>Item Name</th><th>Unit</th><th>Pricing Quantity</th><th>Price for Quantity (LKR)</th><th>Description</th><th>Availability</th><th>Action</th></tr></thead>
            <tbody>
              {assigned.map((item, index) => {
                const quantityError = errors[`supplied_items.${index}.pricing_quantity`];
                const priceError = errors[`supplied_items.${index}.unit_cost`];
                const message = errors[`supplied_items.${index}.item_description`];
                const itemError = errors[`supplied_items.${index}.item_id`];
                return (
                  <tr key={item.item_id}>
                    <td>{itemTypeLabel(item.item_type)}</td><td>{item.item_code}</td><td>{item.item_name}</td><td>{item.unit || "—"}</td>
                    <td>
                      <input className="w-28 rounded-md border border-gray-300 p-2" inputMode="decimal"
                        aria-label={`Pricing quantity for ${item.item_name} (${item.unit})`}
                        aria-invalid={Boolean(quantityError)} value={item.pricing_quantity ?? "1"}
                        onChange={(event) => {
                          const pricing_quantity = event.target.value;
                          setAssigned((current) => current.map((entry) => entry.item_id === item.item_id
                            ? { ...entry, pricing_quantity } : entry));
                          clearErrors();
                        }} />
                      {quantityError && <small className="error" role="alert">{quantityError}</small>}
                    </td>
                    <td>
                      <input className="w-36 rounded-md border border-gray-300 p-2" inputMode="decimal"
                        aria-label={`Price for quantity for ${item.item_name}`}
                        aria-invalid={Boolean(priceError)} value={item.unit_cost ?? ""}
                        placeholder="Not configured" onChange={(event) => {
                          const unit_cost = event.target.value;
                          setAssigned((current) => current.map((entry) => entry.item_id === item.item_id
                            ? { ...entry, unit_cost: unit_cost === "" && !entry.priceRequired ? null : unit_cost }
                            : entry));
                          clearErrors();
                        }} />
                      {item.priceRequired && item.unit_cost == null && <small>Enter a price to reactivate.</small>}
                      {!item.priceRequired && item.unit_cost != null && <small>Clear to remove price.</small>}
                      {isPricingQuantity(item.pricing_quantity) && isValidAmount(item.unit_cost) &&
                        <small aria-live="polite">{quotation(item)}</small>}
                      {priceError && <small className="error" role="alert">{priceError}</small>}
                    </td>
                    <td>
                      <textarea className="min-w-44 rounded-md border border-gray-300 p-2" rows={2} aria-label={`Description for ${item.item_name}`}
                        aria-invalid={Boolean(message)} value={item.item_description ?? ""}
                        onChange={(event) => {
                          const item_description = event.target.value;
                          setAssigned((current) => current.map((entry) => entry.item_id === item.item_id ? { ...entry, item_description } : entry));
                          clearErrors();
                        }} />
                      {message && <small className="error" role="alert">{message}</small>}
                    </td>
                    <td>
                      {assignmentStatus(item, supplierActive, true)}
                      {itemError && <small className="error" role="alert">{itemError}</small>}
                    </td>
                    <td>
                      <button className="table-action" type="button" aria-label={`Remove ${item.item_name}`}
                        onClick={() => {
                          setAssigned((current) => current.filter((entry) => entry.item_id !== item.item_id));
                          clearErrors();
                        }}>Remove</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {!assigned.length && <p className="text-sm text-gray-500">No items assigned.</p>}
      {inactive.length > 0 && (
        <div>
          <h3 className="font-semibold">Inactive mappings</h3>
          <ul className="space-y-2">
            {inactive.map((item) => (
              <li className="flex flex-wrap items-center justify-between gap-2" key={item.item_id}>
                <span>{item.item_name} ({item.item_code}) {itemTypeLabel(item.item_type)} ({item.unit})
                  <small>{quotation(item)}{item.unit_cost == null && ` (${pricingBasis(item)})`}</small>
                  <small>{item.item_description}</small>
                  <small>{assignmentStatus(item, supplierActive, false)}</small></span>
                {item.item_is_active && item.item_is_eligible && (
                  <button type="button" className="table-action" aria-label={`Reactivate ${item.item_name}`}
                    onClick={() => add({ ...item, is_active: true, priceRequired: true })}>Reactivate</button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </fieldset>
  );
}

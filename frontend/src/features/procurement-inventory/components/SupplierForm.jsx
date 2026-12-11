import { useRef, useState } from "react";
import { Button, Field, Modal } from "../../../components/common";
import { validateSupplierFields } from "../../../../../shared/supplierFields.mjs";
import { createSupplier, updateSupplier } from "../services/supplierService.js";
import { updateSupplierItems } from "../services/supplierItemService.js";
import { useSupplierItems } from "../hooks/useSupplierItems.js";
import { emptySupplierItemDraft, prepareSuppliedItems } from "../utils/supplierItemForm.js";
import { SupplierItemsForm } from "./SupplierItemsForm.jsx";

const fields = [
  ["supplier_name", "Supplier / business name", "text"],
  ["contact_number", "Contact number", "tel"],
  ["email", "Email address", "email"],
  ["address", "Business address", "textarea"],
];

export function SupplierForm({ supplier, manageItems = false, onClose, onSaved }) {
  const { data, loading, error, retry } = useSupplierItems(supplier?.supplier_id);
  const title = manageItems ? "Manage Supplied Items" : supplier ? "Edit supplier" : "Add supplier";
  if (loading || error) {
    return (
      <Modal title={title} onClose={onClose} wide>
        {loading ? <p role="status">Loading supplied items…</p> : (
          <>
            <p role="alert" className="inline-error">{error}</p>
            <Button variant="secondary" onClick={retry}>Try again</Button>
          </>
        )}
      </Modal>
    );
  }
  return <SupplierEditor title={title} snapshot={data} manageItems={manageItems} onClose={onClose} onSaved={onSaved} />;
}

function SupplierEditor({ title, snapshot, manageItems, onClose, onSaved }) {
  const supplier = snapshot?.supplier;
  const [values, setValues] = useState(() =>
    Object.fromEntries(fields.map(([name]) => [name, supplier?.[name] ?? ""])),
  );
  const [assigned, setAssigned] = useState(() => snapshot?.items.filter((item) => item.is_active) ?? []);
  const [draft, setDraft] = useState(emptySupplierItemDraft);
  const [errors, setErrors] = useState({});
  const [submissionError, setSubmissionError] = useState("");
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);

  function changeField(event) {
    const { name, value } = event.target;
    setValues((current) => ({ ...current, [name]: value }));
    setErrors((current) => ({ ...current, [name]: undefined }));
    setSubmissionError("");
  }

  function close() {
    if (!pending.current) onClose();
  }

  function clearItemErrors() {
    setErrors((current) => Object.fromEntries(Object.entries(current).filter(([key]) =>
      key !== "draft" && !key.startsWith("supplied_items"),
    )));
  }

  async function submit(event) {
    event.preventDefault();
    if (pending.current) return;

    setSubmissionError("");
    const validation = manageItems ? { data: {}, errors: {} } : validateSupplierFields(values);
    const itemValidation = prepareSuppliedItems(assigned, draft, !supplier);
    const nextErrors = { ...validation.errors, ...itemValidation.errors };
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    const assignments = {
      supplied_items: itemValidation.supplied_items,
      supplied_items_revision: snapshot?.supplied_items_revision,
    };

    pending.current = true;
    setSaving(true);
    try {
      if (manageItems) {
        await updateSupplierItems(supplier.supplier_id, assignments);
      } else if (supplier) {
        await updateSupplier(supplier.supplier_id, { ...validation.data, ...assignments });
      } else {
        await createSupplier({ ...validation.data, ...assignments });
      }
      onSaved(manageItems ? "Supplied items updated successfully."
        : supplier ? "Supplier updated successfully." : "Supplier created successfully.");
    } catch (error) {
      if (error.errors && Object.keys(error.errors).length) {
        setErrors(error.errors);
      } else {
        setSubmissionError(error.message || "Unable to save supplier.");
      }
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return (
    <Modal
      title={title}
      description={manageItems ? supplier.supplier_name : "Enter the supplier's business and contact details."}
      onClose={close}
      wide
    >
      <form onSubmit={submit} noValidate aria-busy={saving}>
        {!manageItems && <fieldset className="form-grid" disabled={saving}>
          {fields.map(([name, label, type]) => {
            const errorId = `supplier-${name}-error`;
            const props = {
              name,
              value: values[name],
              onChange: changeField,
              "aria-invalid": Boolean(errors[name]),
              "aria-describedby": errors[name] ? errorId : undefined,
            };

            return (
              <Field key={name} label={label} required={name === "supplier_name"}>
                {type === "textarea"
                  ? <textarea {...props} rows="3" placeholder="Enter supplier address" />
                  : <input {...props} type={type} required={name === "supplier_name"} />}
                {errors[name] && <small className="error" id={errorId} role="alert">{errors[name]}</small>}
              </Field>
            );
          })}
        </fieldset>}
        <SupplierItemsForm
          assigned={assigned} setAssigned={setAssigned} history={snapshot?.items ?? []}
          supplierActive={supplier?.is_active ?? true} draft={draft} setDraft={setDraft}
          errors={errors} clearErrors={clearItemErrors} disabled={saving}
        />
        {submissionError && <p className="inline-error" role="alert">{submissionError}</p>}
        <div className="modal-actions">
          <Button type="button" variant="secondary" onClick={close} disabled={saving}>Cancel</Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : supplier ? "Save changes" : "Create supplier"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

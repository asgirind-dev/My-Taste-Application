import {
  comparableSupplierName, comparableSupplierPhone, normalizeSupplierEmail,
} from "../../../../../shared/supplierFields.mjs";
import * as suppliers from "../repositories/supplierRepository.js";
import { SupplierError, validateSupplierId, validateSupplierData } from "../validators/supplierValidator.js";
import { validateSuppliedItems } from "../validators/supplierItemValidator.js";
import { lockSupplierItems, saveSuppliedItems, withSupplierTransaction } from "./supplierItemService.js";

function requireId(id) {
  const supplierId = validateSupplierId(id);
  if (!supplierId) throw new SupplierError(400, "Invalid supplier ID.");
  return supplierId;
}

function requireData(input) {
  const result = validateSupplierData(input);
  if (result.error) throw new SupplierError(400, result.error, { errors: result.errors });
  return result.data;
}

function requireSupplier(supplier) {
  if (!supplier) throw new SupplierError(404, "Supplier not found.");
  return supplier;
}

async function rejectDuplicate(client, data, name, supplierId) {
  const phone = comparableSupplierPhone(data.contact_number);
  const email = data.email;
  if (!phone && !email) return;

  const candidates = await suppliers.findDuplicateCandidates(client, supplierId);
  const duplicate = candidates.find((supplier) =>
    comparableSupplierName(supplier.supplier_name) === name &&
    ((phone && comparableSupplierPhone(supplier.contact_number) === phone) ||
      (email && normalizeSupplierEmail(supplier.email) === email)),
  );

  if (duplicate) {
    const message = duplicate.is_active
      ? "A supplier with this name and contact number or email already exists."
      : "An inactive supplier has this name and contact number or email. Review or reactivate the existing supplier.";
    throw new SupplierError(409, message, { code: "SUPPLIER_DUPLICATE" });
  }
}

async function saveSupplier(data, supplierId, assignments, userId) {
  const name = comparableSupplierName(data.supplier_name);
  try {
    return await withSupplierTransaction(async (client) => {
      // A fresh snapshot after the advisory lock includes the previous writer's commit.
      await suppliers.lockSupplierName(client, name);
      let existing;
      if (supplierId !== null) {
        if (assignments) existing = await lockSupplierItems(client, supplierId, assignments.revision);
        else requireSupplier(await suppliers.findSupplierById(supplierId, client));
      }
      await rejectDuplicate(client, data, name, supplierId);

      const saved = supplierId === null
        ? await suppliers.createSupplier(data, client)
        : requireSupplier(await suppliers.updateSupplier(supplierId, data, client));
      if (assignments) await saveSuppliedItems(client, saved.supplier_id, assignments.items, existing, userId);
      return saved;
    });
  } catch (error) {
    if (error.code === "22001") {
      throw new SupplierError(400, "A supplier field exceeds the database length limit.");
    }
    if (error.code === "23502" && error.column === "supplier_name") {
      const message = "Supplier name is required.";
      throw new SupplierError(400, message, { errors: { supplier_name: message } });
    }
    throw error;
  }
}

export function getSuppliers(withItemSummaries) {
  return withItemSummaries ? suppliers.findSuppliersWithItemSummaries() : suppliers.findAllSuppliers();
}

export async function getSupplier(id) {
  return requireSupplier(await suppliers.findSupplierById(requireId(id)));
}

export function createSupplier(input, userId) {
  const data = requireData(input);
  const assignments = Object.hasOwn(input ?? {}, "supplied_items")
    ? validateSuppliedItems(input, { required: true })
    : undefined;
  return saveSupplier(data, null, assignments, userId);
}

export function updateSupplier(id, input, userId) {
  const supplierId = requireId(id);
  const data = requireData(input);
  const assignments = Object.hasOwn(input ?? {}, "supplied_items")
    ? validateSuppliedItems(input, { revisionRequired: true })
    : undefined;
  // Omitted optional fields are cleared to null as in existing supplier PUT requests.
  return saveSupplier(data, supplierId, assignments, userId);
}

export async function setSupplierStatus(id, isActive) {
  return requireSupplier(await suppliers.updateSupplierStatus(requireId(id), isActive));
}

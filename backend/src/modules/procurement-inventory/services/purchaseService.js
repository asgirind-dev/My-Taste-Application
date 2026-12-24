import { createHash } from "node:crypto";
import { recordAuditLog } from "../../../shared/utils/auditLogger.js";
import { isPurchasableItemType } from "../../../../../shared/supplierItems.mjs";
import { lockAssignmentItems } from "../repositories/supplierItemRepository.js";
import * as repository from "../repositories/purchaseRepository.js";
import { purchaseId, validatePurchase, validatePurchaseFields, validatePurchaseQuery, validateRevision } from "../validators/purchaseValidator.js";
import { SupplierError } from "../validators/supplierValidator.js";
import { getSuppliers } from "./supplierService.js";
import { getSupplierItems, withSupplierTransaction } from "./supplierItemService.js";

const draftStatus = "DRAFT";
const receivingStatuses = ["ORDERED", "PARTIALLY_RECEIVED"];
const missingPurchase = () => new SupplierError(404, "Purchase not found.", { code: "PURCHASE_NOT_FOUND" });

function conflict(code, message, errors) {
  return new SupplierError(409, message, { code, errors });
}

export async function resolveWarehouse(client, expectedId) {
  const warehouse = await repository.warehouse(client, Boolean(client));
  if (!warehouse || (expectedId !== undefined && warehouse.location_id !== expectedId)) {
    throw new SupplierError(503, "Could not identify the configured active Central Warehouse (WH-01).", {
      code: "PURCHASE_WAREHOUSE_UNAVAILABLE",
    });
  }
  return warehouse;
}

export async function getPurchaseOptions(warehouse) {
  const suppliers = await getSuppliers();
  return {
    warehouse,
    suppliers: suppliers.map(({ supplier_id, supplier_name, is_active }) => ({ supplier_id, supplier_name, is_active })),
    capabilities: { create: true },
  };
}

export async function getEligibleItems(id) {
  const { supplier, items } = await getSupplierItems(id);
  if (!supplier.is_active) throw conflict("PURCHASE_SUPPLIER_INACTIVE", "This supplier is inactive.");
  return items.filter((item) => item.is_active && item.item_is_active && isPurchasableItemType(item.item_type));
}

function purchaseRevision(purchase) {
  return createHash("sha256").update(JSON.stringify([
    purchase.row_revision, purchase.purchase_id, purchase.status, purchase.supplier_id, purchase.purchase_date,
    purchase.items.map(({ purchase_item_id, item_id, quantity, pricing_quantity, unit_cost, line_total }) =>
      [purchase_item_id, item_id, quantity, pricing_quantity, unit_cost, line_total]),
  ])).digest("hex");
}

function present(record) {
  const { row_revision, has_dependencies, has_confirmed, receiving_issue, created_at, ...purchase } = record;
  const draft = record.status === draftStatus;
  const fully_received = record.total_lines > 0 && record.completed_lines === record.total_lines;
  const inconsistent = record.total_lines === 0 || receiving_issue
    || (["RECEIVED", "Completed"].includes(record.status) && !fully_received)
    || (record.status === "PARTIALLY_RECEIVED" && (!has_confirmed || fully_received))
    || (["DRAFT", "ORDERED", "CANCELLED"].includes(record.status) && has_confirmed);
  return {
    ...purchase,
    created_at: new Date(created_at).toISOString(),
    ...(draft && record.items && row_revision && { revision: purchaseRevision(record) }),
    delivery_progress: { completed_lines: record.completed_lines, total_lines: record.total_lines, fully_received, inconsistent },
    capabilities: {
      edit: draft && !has_dependencies,
      order: draft && !has_dependencies,
      cancel: (draft || record.status === "ORDERED") && !has_dependencies,
      receive_in_future: record.total_lines > 0 && receivingStatuses.includes(record.status),
    },
  };
}

export async function listPurchases(warehouseId, query) {
  const filters = validatePurchaseQuery(query);
  const { purchases, total } = await repository.list(warehouseId, filters);
  return { purchases: purchases.map(present), total, page: filters.page, limit: filters.limit };
}

export const getPurchaseStats = repository.stats;

export async function getPurchase(warehouseId, value, client) {
  const record = await repository.detail(warehouseId, purchaseId(value), client);
  if (!record) throw missingPurchase();
  return present(record);
}

// Future receipt writers must already hold the purchase row lock in their transaction.
export async function getReceivablePurchase(warehouseId, id, client) {
  const purchase = await getPurchase(warehouseId, id, client);
  if (!purchase.total_lines || !receivingStatuses.includes(purchase.status)) {
    throw conflict("PURCHASE_STATE_CONFLICT", "Only ordered or partially received purchases can be received.");
  }
  return purchase;
}

async function checkEligibility(client, purchase) {
  const supplier = await repository.lockSupplier(client, purchase.supplier_id);
  if (!supplier) throw new SupplierError(404, "Supplier not found.", { errors: { supplier_id: "Supplier not found." } });
  if (!supplier.is_active) {
    throw conflict("PURCHASE_SUPPLIER_INACTIVE", "This supplier is inactive.", { supplier_id: "Select an active supplier." });
  }

  // Supplier–Item Mapping takes the supplier lock before its ascending item locks.
  const ids = purchase.items.map(({ item_id }) => item_id);
  const catalog = new Map((await lockAssignmentItems(client, ids)).map((item) => [item.item_id, item]));
  const mappings = new Map((await repository.lockMappings(client, purchase.supplier_id, ids))
    .map((mapping) => [mapping.item_id, mapping]));
  const overflow = new Set(await repository.checkLineTotals(client, purchase.items));
  const errors = {};
  purchase.items.forEach(({ item_id }, index) => {
    const item = catalog.get(item_id);
    const problem = !item ? "Item does not exist."
      : !item.is_active ? "Item is inactive."
      : !isPurchasableItemType(item.item_type) ? "Item type is unavailable for external purchasing."
      : !mappings.get(item_id)?.is_active ? "Item has no active mapping for this supplier."
      : null;
    if (problem) errors[`items.${index}.item_id`] = problem;
    if (overflow.has(item_id)) errors[`items.${index}.unit_cost`] = "Calculated line total exceeds NUMERIC(14,2).";
  });
  if (Object.keys(errors).length) {
    const invalidItems = Object.keys(errors).some((field) => field.endsWith(".item_id"));
    if (invalidItems) throw conflict("PURCHASE_ITEM_UNAVAILABLE", "Review the items for this supplier.", errors);
    throw new SupplierError(400, "Review calculated line totals.", { code: "PURCHASE_VALIDATION", errors });
  }
}

function auditSnapshot(purchase) {
  if (!purchase) return null;
  const { purchase_id, supplier_id, purchase_date, status, reference_no, warehouse_location_id, recorded_by, total_amount } = purchase;
  return {
    purchase_id, supplier_id, purchase_date, status, reference_no, warehouse_location_id, recorded_by, total_amount,
    items: purchase.items.map(({ purchase_item_id, item_id, quantity, pricing_quantity, unit_cost, line_total }) =>
      ({ purchase_item_id, item_id, quantity, pricing_quantity, unit_cost, line_total })),
  };
}

async function saveAudit(client, userId, action, before, after) {
  await recordAuditLog(client, {
    userId, action, entityName: "purchases", entityId: after.purchase_id,
    oldValues: auditSnapshot(before), newValues: auditSnapshot(after),
  });
  return after;
}

export function createPurchase(warehouseId, userId, input) {
  const purchase = validatePurchase(input, { create: true });
  return withSupplierTransaction(async (client) => {
    await resolveWarehouse(client, warehouseId);
    await checkEligibility(client, purchase);
    // Explicit identity values and imported references can collide with reserved sequence values.
    let id;
    for (let attempt = 0; !id && attempt < 16; attempt += 1) {
      id = await repository.insert(client, warehouseId, userId, purchase);
    }
    if (!id) throw conflict("PURCHASE_REFERENCE_CONFLICT", "A unique purchase reference could not be allocated.");
    await repository.insertLines(client, id, purchase.items);
    const result = await getPurchase(warehouseId, id, client);
    return saveAudit(client, userId, purchase.status === draftStatus ? "PURCHASE_CREATED" : "PURCHASE_ORDERED", null, result);
  });
}

function changePurchase(warehouseId, userId, value, operation, revision, changes) {
  const id = purchaseId(value);
  return withSupplierTransaction(async (client) => {
    await resolveWarehouse(client, warehouseId);
    if (!await repository.lockPurchase(client, warehouseId, id)) throw missingPurchase();
    // Take a fresh snapshot after acquiring the row lock.
    const record = await repository.detail(warehouseId, id, client);
    const cancel = operation === "cancel";
    if (record.status !== draftStatus && !(cancel && record.status === "ORDERED")) {
      throw conflict("PURCHASE_STATE_CONFLICT", "This action is unavailable for the current purchase status.");
    }
    if (record.has_dependencies) {
      throw conflict("PURCHASE_HAS_DEPENDENCIES", "This purchase has a related goods receipt or supplier invoice.");
    }
    if (!cancel && purchaseRevision(record) !== revision) {
      throw conflict("PURCHASE_REVISION_CONFLICT", "This draft changed. Reopen it to load the latest version.");
    }

    const status = { edit: draftStatus, order: "ORDERED", cancel: "CANCELLED" }[operation];
    if (!cancel) {
      const stored = {
        supplier_id: record.supplier_id, purchase_date: record.purchase_date, revision,
        items: record.items.map(({ item_id, quantity, pricing_quantity, unit_cost }) => ({ item_id, quantity, pricing_quantity, unit_cost })),
      };
      // Older clients omit the basis. Preserve it on retained draft lines only.
      if (changes) {
        const bases = new Map(record.items.map((line) => [line.item_id, line.pricing_quantity]));
        for (const line of changes.items) {
          line.pricing_quantity ??= changes.supplier_id === record.supplier_id ? bases.get(line.item_id) ?? "1" : "1";
        }
      }
      await checkEligibility(client, changes ?? validatePurchase(stored));
    }
    if (changes) await repository.updateDraft(client, id, changes, status);
    else await repository.setStatus(client, id, status);

    const action = { edit: "PURCHASE_EDITED", order: "PURCHASE_ORDERED", cancel: "PURCHASE_CANCELLED" }[operation];
    const result = await getPurchase(warehouseId, id, client);
    return saveAudit(client, userId, action, present(record), result);
  });
}

export function editPurchase(warehouseId, userId, id, input) {
  const draft = validatePurchase(input);
  return changePurchase(warehouseId, userId, id, "edit", draft.revision, draft);
}

export function orderPurchase(warehouseId, userId, id, input) {
  if (input && Object.keys(input).some((field) => field !== "revision")) {
    const draft = validatePurchase(input);
    return changePurchase(warehouseId, userId, id, "order", draft.revision, draft);
  }
  validatePurchaseFields(input, ["revision"]);
  return changePurchase(warehouseId, userId, id, "order", validateRevision(input.revision));
}

export function cancelPurchase(warehouseId, userId, id, input) {
  validatePurchaseFields(input ?? {}, []);
  return changePurchase(warehouseId, userId, id, "cancel");
}

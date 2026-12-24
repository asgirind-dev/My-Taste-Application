import { recordAuditLog } from "../../../shared/utils/auditLogger.js";
import { createHash } from "node:crypto";
import pool from "../../../config/db.js";
import { isPurchasableItemType } from "../../../../../shared/supplierItems.mjs";
import * as repository from "../repositories/supplierItemRepository.js";
import { invalidAssignment, validateSuppliedItems } from "../validators/supplierItemValidator.js";
import { SupplierError, validateSupplierId } from "../validators/supplierValidator.js";

export async function withSupplierTransaction(work) {
  const client = await pool.connect();
  let rollbackError;
  try {
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (failure) {
      rollbackError = failure;
    }
    throw error;
  } finally {
    client.release(rollbackError);
  }
}

function requireId(value, label) {
  const id = validateSupplierId(value);
  if (!id) throw new SupplierError(400, `Invalid ${label} ID.`);
  return id;
}

async function readSupplierItems(supplierId, client) {
  const record = await repository.findSupplierItems(supplierId, client);
  if (!record) throw new SupplierError(404, "Supplier not found.");
  const { items, ...supplier } = record;
  const revisions = items.map((item) => [
    item.supplier_item_id, item.is_active, item.item_description, item.unit_cost, item.pricing_quantity, item.updated_at,
  ]);
  const revision = createHash("sha256").update(JSON.stringify([
    supplier.supplier_id, supplier.supplier_name, supplier.contact_number,
    supplier.email, supplier.address, supplier.is_active, revisions,
  ])).digest("hex");
  return { supplier, items, supplied_items_revision: revision };
}

export async function lockSupplierItems(client, supplierId, expectedRevision) {
  // Read the assignments in a fresh statement after any competing writer commits.
  if (!await repository.lockSupplier(client, supplierId)) {
    throw new SupplierError(404, "Supplier not found.");
  }
  const snapshot = await readSupplierItems(supplierId, client);
  if (expectedRevision !== snapshot.supplied_items_revision) {
    throw new SupplierError(409, "This supplier changed while you were editing. Reopen the form to load the latest details.", {
      code: "SUPPLIER_ITEMS_CONFLICT",
    });
  }
  return snapshot.items;
}

export async function saveSuppliedItems(client, supplierId, items, existing = [], userId) {
  const activeIds = new Set(existing.filter((item) => item.is_active).map((item) => item.item_id));
  const additions = items.filter((item) => !activeIds.has(item.item_id));
  if (additions.length) {
    // FOR SHARE conflicts with item type and status edits as well as deletion.
    const rows = await repository.lockAssignmentItems(client, additions.map((item) => item.item_id));
    const catalog = new Map(rows.map((item) => [item.item_id, item]));
    items.forEach(({ item_id }, index) => {
      if (activeIds.has(item_id)) return;
      const item = catalog.get(item_id);
      const message = !item ? "Item does not exist."
        : !item.is_active ? "Inactive items cannot be assigned."
        : !isPurchasableItemType(item.item_type) ? "This item type is unavailable for external purchasing."
        : null;
      if (message) throw invalidAssignment(`supplied_items.${index}.item_id`, message);
    });
  }
  // Resolve omissions against the locked snapshot, including inactive mappings.
  const previous = new Map(existing.map((item) => [item.item_id, item]));
  const resolved = items.map((item) => ({
    ...item,
    pricing_quantity: item.pricing_quantity ?? previous.get(item.item_id)?.pricing_quantity ?? "1",
    unit_cost: item.unit_cost === undefined ? previous.get(item.item_id)?.unit_cost ?? null : item.unit_cost,
  }));
  await repository.replaceActiveItems(client, supplierId, resolved);
  if (items.some((item) => item.unit_cost !== undefined || item.pricing_quantity !== undefined)) {
    const saved = await readSupplierItems(supplierId, client);
    const changes = saved.items.filter((item) => {
      const old = previous.get(item.item_id);
      return (old?.unit_cost ?? null) !== item.unit_cost || (old?.pricing_quantity ?? "1.00") !== item.pricing_quantity;
    });
    if (changes.length) {
      await recordAuditLog(client, {
        userId, action: "SUPPLIER_ITEM_PRICE_UPDATE", entityName: "suppliers", entityId: supplierId,
        oldValues: changes.map(({ item_id }) => ({
          item_id, unit_cost: previous.get(item_id)?.unit_cost ?? null,
          pricing_quantity: previous.get(item_id)?.pricing_quantity ?? null,
        })),
        newValues: changes.map(({ item_id, unit_cost, pricing_quantity }) => ({ item_id, unit_cost, pricing_quantity })),
      });
    }
    return saved;
  }
}

export function getSupplierItems(id) {
  return readSupplierItems(requireId(id, "supplier"));
}

export function updateSupplierItems(id, input, userId) {
  const supplierId = requireId(id, "supplier");
  const { items, revision } = validateSuppliedItems(input, { revisionRequired: true });
  return withSupplierTransaction(async (client) => {
    const existing = await lockSupplierItems(client, supplierId, revision);
    const saved = await saveSuppliedItems(client, supplierId, items, existing, userId);
    return saved ?? readSupplierItems(supplierId, client);
  });
}

export async function getPurchasingSuppliers(id) {
  const suppliers = await repository.findPurchasingSuppliers(requireId(id, "item"));
  if (!suppliers) throw new SupplierError(404, "Item not found.");
  return suppliers;
}

import { costError, isValidAmount, pricingQuantityError } from "../../../../../shared/supplierItems.mjs";
import { formatQuantity } from "./quantityFormatter.js";

export const purchaseStatuses = {
  DRAFT: ["Draft", "gray"],
  ORDERED: ["Ordered", "blue"],
  PARTIALLY_RECEIVED: ["Partially received", "orange"],
  RECEIVED: ["Received", "green"],
  CANCELLED: ["Cancelled", "red"],
  Pending: ["Pending", "orange"],
  Completed: ["Completed", "gray"],
};

const lkr = new Intl.NumberFormat("en-LK", { style: "currency", currency: "LKR", currencyDisplay: "code" });
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Colombo", year: "numeric", month: "2-digit", day: "2-digit",
});

export function businessDate(date = new Date()) {
  const parts = Object.fromEntries(dateFormat.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export const purchaseTimestamp = new Intl.DateTimeFormat("en-LK", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Colombo",
});

export function formatLkr(value) {
  return lkr.format(typeof value === "bigint" ? minorUnitsToDecimal(value) : value);
}

export function pricingBasis(item) {
  // Legacy quotations without a pricing basis are per single unit.
  return formatQuantity(item.pricing_quantity === undefined ? 1 : item.pricing_quantity, item.unit);
}

export function quotation(item) {
  return item.unit_cost == null ? "Not configured" : `${formatLkr(item.unit_cost)} / ${pricingBasis(item)}`;
}

export function minorUnitsToDecimal(cents) {
  return `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
}

export function parseMinorUnits(value) {
  if (!isValidAmount(value)) return null;
  const [whole, fraction = ""] = String(value).split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}

export function calculateLine(quantity, cost, pricingQuantity = "1") {
  const units = parseMinorUnits(quantity);
  const unitCost = parseMinorUnits(cost);
  const basis = parseMinorUnits(pricingQuantity);
  const errors = {};
  if (basis === null || basis === 0n) errors.pricing_quantity = pricingQuantityError;
  if (units === null || units === 0n) errors.quantity = "Enter a positive quantity with up to 12 whole and 2 decimal digits.";
  if (unitCost === null) errors.unit_cost = costError;
  if (Object.keys(errors).length) return { errors, total: null };
  // Quantity and basis are both hundredths. Round only the resulting cents.
  const total = (2n * units * unitCost + basis) / (2n * basis);
  if (total >= 100000000000000n) errors.unit_cost = "The calculated line total exceeds the allowed amount.";
  return { errors, total: errors.unit_cost ? null : total };
}

export function quotationFields(item) {
  return { pricing_quantity: item.pricing_quantity ?? "1", unit_cost: item.unit_cost ?? "" };
}

// Compare the applied terms separately, even when two quotations have the same unit rate.
export function compareQuotations(line, registered, actualTotal) {
  if (registered?.unit_cost == null || actualTotal == null) return null;
  if (parseMinorUnits(line.unit_cost) === parseMinorUnits(registered.unit_cost)
    && parseMinorUnits(line.pricing_quantity) === parseMinorUnits(registered.pricing_quantity)) return null;

  const { total } = calculateLine(line.quantity, registered.unit_cost, registered.pricing_quantity);
  if (total === null) return null;
  return { registered: total, actual: actualTotal, difference: actualTotal - total };
}

export function formatDifference(cents) {
  if (cents === 0n) return formatLkr(0n);
  return cents < 0n ? `-${formatLkr(-cents)}` : `+${formatLkr(cents)}`;
}

export const reasons = {
  DAMAGED_GOODS: "Damaged goods", DAMAGED_PACKAGING: "Damaged packaging",
  EXPIRED: "Expired goods", INCORRECT_ITEM: "Incorrect item or specification",
  QUALITY_ISSUE: "Quality issue", EXCESS: "Excess delivery", OTHER: "Other",
};

// NUMERIC(14,2) in hundredths fits exactly in a JS safe integer.
export function hundredths(value) {
  if (typeof value !== "string" || !/^\d{1,12}(?:\.\d{1,2})?$/.test(value)) return NaN;
  const [whole, fraction = ""] = value.split(".");
  return Number(whole + fraction.padEnd(2, "0"));
}

export function decimal(amount) {
  return Math.floor(amount / 100) + "." + String(amount % 100).padStart(2, "0");
}

export function inspect({ delivered_quantity, rejected_quantity = "0", rejection_reason, rejection_note }) {
  const delivered = hundredths(delivered_quantity);
  const rejected = hundredths(rejected_quantity);
  const accepted = delivered - rejected;
  const note = typeof rejection_note === "string" ? rejection_note.trim() : "";
  const error = !Number.isFinite(accepted) ? "Use up to 12 whole digits and 2 decimal places."
    : accepted < 0 ? "Rejected exceeds delivered."
    : rejected && !Object.hasOwn(reasons, rejection_reason) ? "Select a rejection reason."
    : rejected && rejection_reason === "OTHER" && !note ? "Explain the rejection."
    : rejected && (note.length > 500 || note.includes("\0")) ? "Use a note of at most 500 characters."
    : null;
  return { delivered, rejected, accepted, error, note };
}

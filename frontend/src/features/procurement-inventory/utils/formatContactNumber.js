import { comparableSupplierPhone } from "../../../../../shared/supplierFields.mjs";

export function formatContactNumber(value) {
  const text = typeof value === "string" ? value : Number.isFinite(value) ? String(value) : "";
  if (!text.trim()) return "";

  const normalized = comparableSupplierPhone(text);
  if (!normalized?.startsWith("+94")) return text;

  const nationalNumber = normalized.slice(3);
  return `+94 ${nationalNumber.slice(0, 2)} ${nationalNumber.slice(2, 5)} ${nationalNumber.slice(5)}`;
}

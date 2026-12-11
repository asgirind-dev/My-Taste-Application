export const SUPPLIER_FIELD_LIMITS = Object.freeze({
  supplier_name: 255,
  contact_number: 255,
  email: 255,
});

const labels = {
  supplier_name: "Supplier name",
  contact_number: "Contact number",
  email: "Email address",
  address: "Business address",
};

const LOCAL_PHONE = /^0[1-9]\d{8}$/;
const INTERNATIONAL_PHONE = /^\+[1-9]\d{7,14}$/;
const SRI_LANKAN_INTERNATIONAL = /^\+94[1-9]\d{8}$/;
const PHONE_FORMAT = /^\+?(?:\d|\(\d+\))(?:[\d \t\u00a0.-]|\(\d+\))*$/u;

const EMAIL_ATOM = "[\\p{L}\\p{M}\\p{N}!#$%&'*+\\/=?^_\x60{|}~\\-]+";
const DOMAIN_LABEL = "[\\p{L}\\p{N}](?:[\\p{L}\\p{N}\\p{M}-]{0,61}[\\p{L}\\p{N}\\p{M}])?";
const EMAIL = new RegExp("^" + EMAIL_ATOM + "(?:\\." + EMAIL_ATOM + ")*@" + DOMAIN_LABEL + "(?:\\." + DOMAIN_LABEL + ")+$", "u");

function normalizeName(value) {
  return value.trim().replace(/\s+/gu, " ");
}

export function comparableSupplierName(value) {
  return normalizeName(value).normalize("NFC").toLowerCase().normalize("NFC");
}

// Store email addresses trimmed and lowercased, matching business email comparisons.
export function normalizeSupplierEmail(value) {
  return value?.trim().toLowerCase() || null;
}

function normalizePhone(value) {
  const trimmed = value.trim();
  if (!PHONE_FORMAT.test(trimmed) || !/[\d)]$/.test(trimmed)) return null;

  const number = trimmed.replace(/[ \t\u00a0.()-]/gu, "").replace(/^00/, "+");
  if (number.startsWith("+94")) return SRI_LANKAN_INTERNATIONAL.test(number) ? number : null;
  return LOCAL_PHONE.test(number) || INTERNATIONAL_PHONE.test(number) ? number : null;
}

export function comparableSupplierPhone(value) {
  const number = typeof value === "string" ? normalizePhone(value) : null;
  return number?.startsWith("0") ? "+94" + number.slice(1) : number;
}

function validateField(field, value, errors) {
  const label = labels[field];
  if (value != null && typeof value !== "string") {
    errors[field] = label + " must be a string.";
    return null;
  }
  const trimmed = value?.trim();
  if (!trimmed) {
    if (field === "supplier_name") errors[field] = "Supplier name is required.";
    return null;
  }
  if (trimmed.includes("\0")) {
    errors[field] = label + " contains an invalid character.";
    return null;
  }

  const normalized = field === "supplier_name" ? normalizeName(trimmed)
    : field === "email" ? normalizeSupplierEmail(trimmed) : trimmed;
  const limit = SUPPLIER_FIELD_LIMITS[field];
  if (limit && [...normalized].length > limit) {
    errors[field] = label + " must be " + limit + " characters or fewer.";
    return null;
  }
  if (field === "contact_number") {
    const number = normalizePhone(normalized);
    if (!number) errors[field] = "Enter a valid contact number.";
    return number;
  }
  if (field === "email" && !EMAIL.test(normalized)) {
    errors[field] = "Please provide a valid email address.";
  }
  return normalized;
}

export function validateSupplierFields(input) {
  const errors = {};
  const data = Object.fromEntries(Object.keys(labels).map((field) => [
    field, validateField(field, input?.[field], errors),
  ]));
  return { data, errors };
}

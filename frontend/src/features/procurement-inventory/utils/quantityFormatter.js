// Format decimal text directly. Never feed the grouped value back into a form or API.
export function formatQuantity(value, unit = "") {
  if (!["string", "number", "bigint"].includes(typeof value)) return "—";
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(String(value).trim());
  if (!match) return "—";

  const whole = match[2].replace(/^0+(?=\d)/, "");
  const fraction = (match[3] ?? "").replace(/0+$/, "");
  const sign = whole === "0" && !fraction ? "" : match[1];
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return sign + grouped + (fraction ? "." + fraction : "") + (unit ? " " + unit : "");
}

export function formatThreshold(value, state, unit) {
  if (state === "NOT_APPLICABLE") return "N/A";
  if (state === "NOT_CONFIGURED" || value == null || value === "") return "Not Configured";
  return formatQuantity(value, unit);
}

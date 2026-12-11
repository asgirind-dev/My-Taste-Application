import { formatContactNumber } from "./formatContactNumber.js";

export function filterSuppliers(suppliers, search, status) {
  const query = search.trim().toLowerCase();
  return suppliers.filter((supplier) => {
    const matchesSearch = [
      supplier.supplier_name,
      typeof supplier.contact_number === "string" ? supplier.contact_number : "",
      supplier.email,
      supplier.address,
    ].filter(Boolean).join(" ").toLowerCase().includes(query) ||
      formatContactNumber(supplier.contact_number).toLowerCase().includes(query);

    const matchesStatus =
      status === "all" ||
      (status === "active" && supplier.is_active) ||
      (status === "inactive" && !supplier.is_active);

    return matchesSearch && matchesStatus;
  });
}

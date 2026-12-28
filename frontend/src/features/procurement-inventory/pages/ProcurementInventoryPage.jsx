import { useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import {
  Badge,
  Button,
  Card,
  Icon,
  PageHeader,
  Search,
} from "../../../components/common";
import { useDemo } from "../../../contexts/DemoStateContext";
import { formatQuantity } from "../utils/quantityFormatter.js";
import {
  getSuppliers,
  setSupplierStatus,
} from "../services/supplierService";
import { ItemMaster } from "../components/ItemMaster.jsx";
import { SupplierForm } from "../components/SupplierForm.jsx";
import { SupplierItemsDetails, SupplierItemsSummary } from "../components/SupplierItemsSummary.jsx";
import { useItemList } from "../hooks/useItemList.js";
import { formatContactNumber } from "../utils/formatContactNumber.js";
import { filterSuppliers } from "../utils/supplierFilters.js";

export function ProcurementInventoryPage() {
  const { notify } = useDemo();

  const { state } = useLocation();
  const [tab, setTab] = useState(state?.tab === "items" ? "items" : "suppliers");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const itemList = useItemList();
  const [itemDialog, setItemDialog] = useState(null);
  const [itemFilters, setItemFilters] = useState({ type: "all", status: "all" });

  const [supplierDialog, setSupplierDialog] = useState(null);

  // Suppliers state
  const [suppliers, setSuppliers] = useState([]);
  const [loadingSuppliers, setLoadingSuppliers] = useState(true);
  const [supplierError, setSupplierError] = useState("");

  // Load data from backend
  const loadSuppliers = async () => {
    setLoadingSuppliers(true);
    setSupplierError("");
    try {
      const records = await getSuppliers();
      setSuppliers(records);
    } catch (error) {
      setSupplierError(error.message || "Unable to load suppliers.");
    } finally {
      setLoadingSuppliers(false);
    }
  };

  useEffect(() => {
    let current = true;
    getSuppliers().then(
      (records) => { if (current) setSuppliers(records); },
      (error) => { if (current) setSupplierError(error.message || "Unable to load suppliers."); },
    ).finally(() => { if (current) setLoadingSuppliers(false); });
    return () => { current = false; };
  }, []);

  function supplierSaved(message) {
    setSupplierDialog(null);
    notify(message);
    loadSuppliers();
  }

  function closeSupplierDialog() {
    const trigger = supplierDialog?.trigger;
    setSupplierDialog(null);
    if (trigger) requestAnimationFrame(() => trigger.focus());
  }

  const toggleSupplierStatus = async (supplier) => {
    const nextStatus = !supplier.is_active;
    try {
      const updated = await setSupplierStatus(supplier.supplier_id, nextStatus);
      setSuppliers((current) =>
        current.map((item) =>
          item.supplier_id === supplier.supplier_id ? { ...item, ...updated } : item
        )
      );
      notify(`Supplier ${nextStatus ? "activated" : "deactivated"} successfully.`);
    } catch (error) {
      notify(error.message || "Unable to update supplier status.");
    }
  };

  const filteredSuppliers = useMemo(() => filterSuppliers(suppliers, search, statusFilter), [suppliers, search, statusFilter]);
  const activeCount = suppliers.filter((s) => s.is_active).length;

  return (
    <>
      <PageHeader
        eyebrow="PROCUREMENT & INVENTORY"
        title="Suppliers & item master"
        description="Maintain approved suppliers and the products used across MY TASTE."
        actions={
          <Button onClick={tab === "suppliers" ? () => setSupplierDialog({}) : () => setItemDialog({ mode: "create" })}
            disabled={tab === "items" && (itemList.loading || Boolean(itemList.error))}>
            <Icon name="plus" />
            Add {tab === "suppliers" ? "supplier" : "item"}
          </Button>
        }
      />

      {/* Tabs */}
      <div className="tabs">
        <button
          className={tab === "suppliers" ? "active" : ""}
          onClick={() => {
            if (tab !== "suppliers") loadSuppliers();
            setTab("suppliers");
            setSearch("");
          }}
        >
          Suppliers <span>{formatQuantity(suppliers.length)}</span>
        </button>

        <button
          className={tab === "items" ? "active" : ""}
          onClick={() => { setTab("items"); setSearch(""); }}
        >
          Item master <span>{formatQuantity(itemList.items.length)}</span>
        </button>
      </div>

      {/* Supplier Management */}
      {tab === "suppliers" ? (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 mb-4">
            <Card>
              <div className="p-4">
                <p className="text-sm text-gray-500">Total suppliers</p>
                <strong className="text-2xl">{formatQuantity(suppliers.length)}</strong>
              </div>
            </Card>
            <Card>
              <div className="p-4">
                <p className="text-sm text-gray-500">Active suppliers</p>
                <strong className="text-2xl">{formatQuantity(activeCount)}</strong>
              </div>
            </Card>
            <Card>
              <div className="p-4">
                <p className="text-sm text-gray-500">Inactive suppliers</p>
                <strong className="text-2xl">{formatQuantity(suppliers.length - activeCount)}</strong>
              </div>
            </Card>
          </div>

          <Card>
            <div className="table-tools">
              <Search
                value={search}
                onChange={setSearch}
                placeholder="Search suppliers by name, phone, email…"
              />
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter suppliers by status"
              >
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
              <Button variant="secondary" onClick={loadSuppliers} disabled={loadingSuppliers}>
                <Icon name="refresh-cw" />
                Refresh
              </Button>
            </div>

            {supplierError && (
              <div className="m-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                <p>{supplierError}</p>
                <Button className="mt-2" variant="secondary" onClick={loadSuppliers}>
                  Try again
                </Button>
              </div>
            )}

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Supplier</th>
                    <th>Contact number</th>
                    <th>Email</th>
                    <th>Address</th>
                    <th>Status</th>
                    <th>Supplied Items</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loadingSuppliers ? (
                    <tr><td colSpan="7" className="py-10 text-center text-gray-500">Loading…</td></tr>
                  ) : filteredSuppliers.length ? (
                    filteredSuppliers.map((supplier) => (
                      <tr key={supplier.supplier_id}>
                        <td>
                          <b>{supplier.supplier_name}</b>
                          <small>SUP-{String(supplier.supplier_id).padStart(3, "0")}</small>
                        </td>
                        <td className="whitespace-nowrap">{formatContactNumber(supplier.contact_number) || "—"}</td>
                        <td>{supplier.email || "—"}</td>
                        <td>{supplier.address || "—"}</td>
                        <td><Badge>{supplier.is_active ? "Active" : "Inactive"}</Badge></td>
                        <td>
                          <SupplierItemsSummary supplier={supplier} onOpen={(event) =>
                            setSupplierDialog({ mode: "details", supplier, trigger: event.currentTarget })} />
                        </td>
                        <td>
                          <details onClick={(event) => {
                            if (event.target.closest("button")) event.currentTarget.open = false;
                          }}>
                            <summary className="table-action cursor-pointer">Actions</summary>
                            <div className="mt-2 flex flex-col items-start gap-2 whitespace-nowrap">
                              <button className="table-action" onClick={() => setSupplierDialog({ supplier })}>Edit</button>
                              <button className="table-action" onClick={() => setSupplierDialog({ mode: "manage", supplier })}>Manage Supplied Items</button>
                              <button className="table-action" onClick={() => toggleSupplierStatus(supplier)}>
                                {supplier.is_active ? "Deactivate" : "Activate"}
                              </button>
                            </div>
                          </details>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr><td colSpan="7" className="py-10 text-center text-gray-500">No suppliers found.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      ) : (
        <ItemMaster
          itemList={itemList}
          dialog={itemDialog}
          setDialog={setItemDialog}
          search={search}
          setSearch={setSearch}
          filters={itemFilters}
          setFilters={setItemFilters}
          notify={notify}
        />
      )}

      {supplierDialog?.mode === "details" && tab === "suppliers" && (
        <SupplierItemsDetails supplier={supplierDialog.supplier} onClose={closeSupplierDialog} />
      )}
      {supplierDialog && supplierDialog.mode !== "details" && tab === "suppliers" && (
        <SupplierForm
          key={`${supplierDialog.mode ?? "edit"}-${supplierDialog.supplier?.supplier_id ?? "new"}`}
          supplier={supplierDialog.supplier}
          manageItems={supplierDialog.mode === "manage"}
          onClose={closeSupplierDialog}
          onSaved={supplierSaved}
        />
      )}
    </>
  );
}

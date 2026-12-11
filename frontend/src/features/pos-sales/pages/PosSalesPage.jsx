import { useEffect, useState, useCallback } from "react";
import {
  Button,
  Empty,
  Field,
  Icon,
  Search,
} from "../../../components/common";
import { useDemo } from "../../../contexts/DemoStateContext";
import { money } from "../../../utils";
import { ReceiptModal } from "./ReceiptModal";

const API_BASE =
  import.meta.env.VITE_API_URL || "http://localhost:5000/api/v1";

const SHIFTS_STORAGE_KEY = "mytaste_pos_shifts_v1";

// Branch name -> Neon DB location_id mapping
const LOCATION_ID_MAP = {
  "Central Warehouse": 1,
  "Main Bakery": 2,
  "Main Bakery & Outlet": 2,
  "Restaurant Outlet 1": 3,
  "Araliya Canteen": 4,
  "Araliya Factory Canteen": 4,
  "Restaurant Outlet 2": 5,
  "Downtown Restaurant": 3,
  "Riverside Restaurant": 5,
};

function checkIsTillOpen(locationName, locationId) {
  try {
    const raw = localStorage.getItem(SHIFTS_STORAGE_KEY);
    const shifts = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(shifts)) return false;
    return shifts.some(
      (s) =>
        s.status === "OPEN" &&
        (Number(s.locationId) === Number(locationId) ||
          s.location === locationName)
    );
  } catch {
    return false;
  }
}

export function PosSalesPage() {
  const { state, setState, location, notify } = useDemo();

  const [dbProducts, setDbProducts] = useState([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [cart, setCart] = useState([]);
  const [category, setCategory] = useState("All");
  const [search, setSearch] = useState("");
  const [payment, setPayment] = useState("Cash");
  const [employeeId, setEmployeeId] = useState("");
  const [receipt, setReceipt] = useState(null);

  const activeLocationId = LOCATION_ID_MAP[location] || 1;
  const activeCashierId = 3; // Kavindi Silva

  const [isTillOpen, setIsTillOpen] = useState(() =>
    checkIsTillOpen(location, activeLocationId)
  );

  const syncTillStatus = useCallback(() => {
    const open = checkIsTillOpen(location, activeLocationId);
    setIsTillOpen(open);
    if (!open) {
      setCart([]);
    }
  }, [location, activeLocationId]);

  useEffect(() => {
    syncTillStatus();
    const handleStorage = (e) => {
      if (!e || e.key === null || e.key === SHIFTS_STORAGE_KEY) {
        syncTillStatus();
      }
    };
    window.addEventListener("storage", handleStorage);
    window.addEventListener("mytaste-shifts-updated", syncTillStatus);
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("mytaste-shifts-updated", syncTillStatus);
    };
  }, [syncTillStatus]);

  // STEP 1: Load active products, branch prices & live stock from Neon PostgreSQL
  const loadProducts = useCallback(async () => {
    try {
      setLoadingProducts(true);
      const res = await fetch(
        `${API_BASE}/pos-sales/products?locationId=${activeLocationId}`
      );
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to load products from server");
      }

      const mapped = data.map((row) => ({
        itemId: row.item_id,
        code: row.item_code,
        name: row.item_name,
        category: row.category_name || "General",
        price: Number(row.selling_price || 0),
        availableStock: Number(row.available_stock ?? 0),
        tracked: true,
      }));

      setDbProducts(mapped);
    } catch (err) {
      console.error("Load products error:", err);
      notify(err.message || "Could not load products from backend");
    } finally {
      setLoadingProducts(false);
    }
  }, [activeLocationId, notify]);

  useEffect(() => {
    setCart([]);
    setPayment("Cash");
    setEmployeeId("");
    loadProducts();
  }, [loadProducts]);

  const eligibleCredit =
    location === "Araliya Factory Canteen" &&
    state.features[location]?.["Employee Credit"];
  const employee = state.employees.find(
    (e) => e.id.toLowerCase() === employeeId.toLowerCase()
  );
  const total = cart.reduce((a, i) => a + i.price * i.qty, 0);

  const add = (x) => {
    if (!isTillOpen) {
      return notify("Till is closed. Open a shift before adding items to cart.");
    }

    const current = cart.find((i) => i.itemId === x.itemId)?.qty || 0;
    const available = x.availableStock ?? 0;

    if (x.tracked && current + 1 > available) {
      return notify(`Only ${available} ${x.name} available`);
    }

    setCart((c) =>
      c.some((i) => i.itemId === x.itemId)
        ? c.map((i) => (i.itemId === x.itemId ? { ...i, qty: i.qty + 1 } : i))
        : [
            ...c,
            {
              itemId: x.itemId,
              name: x.name,
              qty: 1,
              price: x.price,
              tracked: x.tracked,
            },
          ]
    );
  };

  // STEP 3: Atomic Complete Sale -> POST /api/v1/pos-sales/sales (Neon DB)
  const complete = async () => {
    if (!isTillOpen) {
      return notify("Till is closed. Open a shift before completing a sale.");
    }
    if (submitting) return;
    if (!cart.length) return notify("Add at least one product to the cart");

    if (
      payment === "Employee Credit" &&
      (!employee || !employee.eligible || !employee.active)
    ) {
      return notify("Enter an active, eligible employee ID");
    }

    if (payment === "Employee Credit" && employee && employee.balance < total) {
      return notify(
        `Insufficient credit. Available balance is ${money(employee.balance)}`
      );
    }

    for (const i of cart) {
      const product = dbProducts.find((p) => p.itemId === i.itemId);
      if (i.tracked && (product?.availableStock ?? 0) < i.qty) {
        return notify(`Insufficient tracked stock for ${i.name}`);
      }
    }

    try {
      setSubmitting(true);

      const response = await fetch(`${API_BASE}/pos-sales/sales`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          locationId: activeLocationId,
          cashierId: activeCashierId,
          paymentMethod: payment,
          items: cart.map((item) => ({
            itemId: item.itemId,
            quantity: item.qty,
            unitPrice: item.price,
          })),
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Failed to complete sale");
      }

      const savedSale = data.sale;

      const sale = {
        id: savedSale.receipt_number,
        date: new Date().toLocaleString("en-LK"),
        location,
        cashier: "Kavindi Silva",
        items: cart.map(({ name, qty, price }) => ({ name, qty, price })),
        total: Number(savedSale.total_amount),
        payment,
        employeeId: payment === "Employee Credit" ? employee?.id : undefined,
        status: "Completed",
      };

      setState((s) => ({
        ...s,
        sales: [...s.sales, sale],
      }));

      setReceipt(sale);
      setCart([]);
      await loadProducts(); // Refresh live stock from Neon DB

      notify("Sale saved to Neon DB and stock updated");
    } catch (err) {
      console.error("Complete sale error:", err);
      notify(err.message || "Database transaction failed");
    } finally {
      setSubmitting(false);
    }
  };

  const filtered = dbProducts.filter((x) => {
    const matchesCategory =
      category === "All" ||
      x.category.toLowerCase().includes(category.toLowerCase());
    const matchesSearch =
      x.name.toLowerCase().includes(search.toLowerCase()) ||
      (x.code && x.code.toLowerCase().includes(search.toLowerCase()));
    return matchesCategory && matchesSearch;
  });

  return (
    <>
      <div className="pos-header">
        <div>
          <div className="eyebrow">POINT OF SALE · {location.toUpperCase()}</div>
          <h1>New sale</h1>
        </div>
        <div className="till-status">
          <i
            style={{
              backgroundColor: isTillOpen ? "#16a34a" : "#dc2626",
            }}
          />{" "}
          {isTillOpen ? "Till open" : "Till closed"}{" "}
          <span>Cashier · Kavindi Silva</span>
        </div>
      </div>
      <div className="pos-layout">
        <section className="pos-products">
          <Search
            value={search}
            onChange={setSearch}
            placeholder="Search by product name or code…"
          />
          <div className="category-pills">
            {["All", "Bakery", "Meals", "Beverages"].map((x) => (
              <button
                key={x}
                className={category === x ? "active" : ""}
                onClick={() => setCategory(x)}
              >
                {x}
              </button>
            ))}
          </div>
          {loadingProducts ? (
            <Empty
              title="Loading products..."
              detail="Fetching branch prices and live stock from database."
            />
          ) : (
            <div className="product-grid">
              {filtered.map((x) => (
                <button
                  className="product-card"
                  disabled={!isTillOpen}
                  style={{
                    opacity: !isTillOpen ? 0.55 : 1,
                    cursor: !isTillOpen ? "not-allowed" : "pointer",
                  }}
                  onClick={() => add(x)}
                  key={x.itemId}
                >
                  <div className={`product-art ${x.category.toLowerCase()}`}>
                    {x.name
                      .split(" ")
                      .map((w) => w[0])
                      .join("")
                      .slice(0, 2)}
                  </div>
                  <div>
                    <small>{x.code}</small>
                    <h3>{x.name}</h3>
                    <b>{money(x.price)}</b>
                    {x.tracked && <span>{x.availableStock} available</span>}
                  </div>
                  <i>
                    <Icon name="plus" />
                  </i>
                </button>
              ))}
            </div>
          )}
        </section>
        <aside className="cart-panel">
          <div className="cart-head">
            <div>
              <span>ACTIVE ORDER</span>
              <h2>Current cart</h2>
            </div>
            <b>{cart.reduce((a, x) => a + x.qty, 0)} items</b>
          </div>
          <div className="cart-items">
            {!isTillOpen ? (
              <Empty
                title="Till closed"
                detail="Open a cashier shift in Shifts to add items to the cart."
              />
            ) : cart.length ? (
              cart.map((x) => (
                <div className="cart-item" key={x.itemId}>
                  <div>
                    <b>{x.name}</b>
                    <small>{money(x.price)} each</small>
                  </div>
                  <div className="qty">
                    <button
                      disabled={!isTillOpen}
                      onClick={() =>
                        setCart((c) =>
                          c.flatMap((i) =>
                            i.itemId === x.itemId
                              ? i.qty === 1
                                ? []
                                : [{ ...i, qty: i.qty - 1 }]
                              : [i]
                          )
                        )
                      }
                    >
                      −
                    </button>
                    <b>{x.qty}</b>
                    <button
                      disabled={!isTillOpen}
                      onClick={() => {
                        const item = dbProducts.find(
                          (i) => i.itemId === x.itemId
                        );
                        if (item) add(item);
                      }}
                    >
                      +
                    </button>
                  </div>
                  <strong>{money(x.price * x.qty)}</strong>
                </div>
              ))
            ) : (
              <Empty
                title="Cart is empty"
                detail="Select a product to begin a sale."
              />
            )}
          </div>
          <div className="cart-bottom">
            <div className="totals">
              <span>
                Subtotal <b>{money(total)}</b>
              </span>
              <span>
                Tax <b>Included</b>
              </span>
              <strong>
                Total payable <b>{money(total)}</b>
              </strong>
            </div>
            <div className="payment-methods">
              <span>PAYMENT METHOD</span>
              {[
                "Cash",
                "External Card",
                ...(eligibleCredit ? ["Employee Credit"] : []),
              ].map((x) => (
                <button
                  key={x}
                  disabled={!isTillOpen}
                  className={payment === x ? "active" : ""}
                  onClick={() => setPayment(x)}
                >
                  <Icon name={x === "Cash" ? "file" : "credit"} />
                  {x}
                </button>
              ))}
            </div>
            {payment === "Employee Credit" && (
              <div className="employee-lookup">
                <Field label="Employee ID">
                  <input
                    disabled={!isTillOpen}
                    value={employeeId}
                    onChange={(e) => setEmployeeId(e.target.value)}
                    placeholder="e.g. EMP-1042"
                  />
                </Field>
                {employee && (
                  <div className="employee-result">
                    <span>
                      {employee.name
                        .split(" ")
                        .map((x) => x[0])
                        .join("")
                        .slice(0, 2)}
                    </span>
                    <div>
                      <b>{employee.name}</b>
                      <small>
                        {employee.position} ·{" "}
                        {employee.eligible ? "Eligible" : "Not eligible"}
                      </small>
                    </div>
                    <strong>{money(employee.balance)}</strong>
                  </div>
                )}
              </div>
            )}
            <Button
              className="complete-sale"
              onClick={complete}
              disabled={!isTillOpen || submitting}
            >
              {!isTillOpen
                ? "Till closed · Sale locked"
                : submitting
                ? "Processing sale..."
                : `Complete sale · ${money(total)}`}{" "}
              <Icon name="arrow" />
            </Button>
            <small className="terminal-note">
              {payment === "External Card"
                ? "Record payment after approval on the external terminal."
                : "Live database mode · Sales are saved to PostgreSQL."}
            </small>
          </div>
        </aside>
      </div>
      {receipt && <ReceiptModal sale={receipt} close={() => setReceipt(null)} />}
    </>
  );
}
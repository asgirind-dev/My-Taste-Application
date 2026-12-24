import { useEffect, useState } from "react";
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

const CREDIT_API_BASE = "http://localhost:5000/api/v1/employee-credit";

export function PosSalesPage() {
  const { state, setState, location, notify } = useDemo();
  const products = state.items.filter(
    (i) => ["Bakery product", "Prepared meal", "Beverage"].includes(i.type) && i.active
  );
  const [cart, setCart] = useState([]);
  const [category, setCategory] = useState("All");
  const [search, setSearch] = useState("");
  const [payment, setPayment] = useState("Cash");
  const [employeeId, setEmployeeId] = useState("");
  const [apiEmployee, setApiEmployee] = useState(null);
  const [receipt, setReceipt] = useState(null);

  const eligibleCredit =
    location === "Araliya Factory Canteen" && state.features[location]?.["Employee Credit"];

  useEffect(() => {
    if (payment !== "Employee Credit" || !employeeId.trim()) {
      setApiEmployee(null);
      return;
    }

    let cancelled = false;
    fetch(`${CREDIT_API_BASE}/employees/${encodeURIComponent(employeeId.trim())}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        if (data?.success && data.employee) {
          setApiEmployee({
            id: data.employee.employee_id,
            name: data.employee.employee_name,
            position: data.employee.position,
            active: Boolean(data.employee.active),
            eligible: Boolean(data.employee.eligible),
            optIn: Boolean(data.employee.opt_in),
            balance: Number(data.employee.available_credit ?? 0),
          });
        } else {
          setApiEmployee(null);
        }
      })
      .catch(() => {
        if (!cancelled) setApiEmployee(null);
      });

    return () => {
      cancelled = true;
    };
  }, [employeeId, payment]);

  const employee =
    payment === "Employee Credit"
      ? apiEmployee
      : state.employees.find(
          (e) => e.id.toLowerCase() === employeeId.toLowerCase()
        );
  const total = cart.reduce((a, i) => a + i.price * i.qty, 0);

  const isInsufficient = Boolean(employee && total > employee.balance);
  const remainingAfterSale = employee ? employee.balance - total : 0;
  const shortfallAmount = employee ? Math.max(0, total - employee.balance) : 0;

  const getEmployeeStatusLabel = (emp) => {
    if (!emp) return "";
    if (!emp.active) return "Inactive";
    if (!emp.eligible) return "Not eligible";
    if (emp.balance <= 0) return "Limit reached";
    return "Eligible · Active";
  };

  const locationPrice = (x) =>
    x.price +
    (location === "Araliya Factory Canteen" && x.type !== "Prepared meal"
      ? -20
      : location === "Riverside Restaurant"
      ? 30
      : 0);

  const add = (x) => {
    const current = cart.find((i) => i.name === x.name)?.qty || 0;
    const available = state.inventory[location]?.[x.name] || 0;
    if (x.tracked && current + 1 > available)
      return notify(`Only ${available} ${x.name} available`);
    setCart((c) =>
      c.some((i) => i.name === x.name)
        ? c.map((i) => (i.name === x.name ? { ...i, qty: i.qty + 1 } : i))
        : [...c, { name: x.name, qty: 1, price: locationPrice(x), tracked: x.tracked }]
    );
  };

  const complete = async () => {
    if (!cart.length) return notify("Add at least one product to the cart");
    if (payment === "Employee Credit" && (!employee || !employee.eligible || !employee.active))
      return notify("Enter an active, eligible employee ID");
    if (payment === "Employee Credit" && employee && employee.balance < total)
      return notify(`Insufficient credit. Available balance is ${money(employee.balance)}`);
    for (const i of cart)
      if (i.tracked && (state.inventory[location]?.[i.name] || 0) < i.qty)
        return notify(`Insufficient tracked stock for ${i.name}`);

    let balance = employee ? employee.balance - total : 0;
    let emailQueued = Boolean(employee?.optIn);

    if (payment === "Employee Credit" && employee) {
      try {
        const res = await fetch(`${CREDIT_API_BASE}/pos-checkout`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            employee_id: employee.id,
            amount: total,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data?.success) {
          return notify(data?.error || "Employee credit checkout failed");
        }
        balance = Number(data.available_credit ?? balance);
        emailQueued = Boolean(data.email_queued ?? emailQueued);
        setApiEmployee((prev) => (prev ? { ...prev, balance } : prev));
      } catch {
        return notify("Backend server error during employee credit checkout");
      }
    }

    const id = `SAL-2026-${String(state.sales.length + 1).padStart(4, "0")}`;
    const sale = {
      id,
      date: new Date().toLocaleString("en-LK"),
      location,
      cashier: "Kavindi Silva",
      items: cart.map(({ name, qty, price }) => ({ name, qty, price })),
      total,
      payment,
      employeeId: payment === "Employee Credit" ? employee?.id : undefined,
      emailQueued: payment === "Employee Credit" ? emailQueued : false,
      status: "Completed",
    };

    setState((s) => {
      const nextInv = { ...s.inventory[location] };
      cart
        .filter((i) => i.tracked)
        .forEach((i) => (nextInv[i.name] = (nextInv[i.name] || 0) - i.qty));
      const next = {
        ...s,
        sales: [...s.sales, sale],
        inventory: { ...s.inventory, [location]: nextInv },
      };
      if (payment === "Employee Credit" && employee) {
        next.employees = s.employees.map((e) =>
          e.id === employee.id ? { ...e, balance } : e
        );
        next.ledger = [
          ...s.ledger,
          {
            id: `CRD-${Date.now()}`,
            employeeId: employee.id,
            date: sale.date,
            type: "Purchase",
            saleRef: id,
            debit: total,
            credit: 0,
            balance,
          },
        ];
      }
      return next;
    });

    setReceipt(sale);
    setCart([]);
    notify(
      payment === "Employee Credit" && emailQueued
        ? "Sale completed; purchase email event queued"
        : "Sale completed and stock updated"
    );
  };

  const filtered = products.filter(
    (x) =>
      (category === "All" ||
        (category === "Bakery"
          ? x.type === "Bakery product"
          : x.category === category)) &&
      x.name.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <>
      <div className="pos-header">
        <div>
          <div className="eyebrow">POINT OF SALE · {location.toUpperCase()}</div>
          <h1>New sale</h1>
        </div>
        <div className="till-status">
          <i /> Till open <span>Cashier · Kavindi Silva</span>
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
          <div className="product-grid">
            {filtered.map((x) => (
              <button className="product-card" onClick={() => add(x)} key={x.code}>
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
                  <b>{money(locationPrice(x))}</b>
                  {x.tracked && (
                    <span>{state.inventory[location]?.[x.name] || 0} available</span>
                  )}
                </div>
                <i>
                  <Icon name="plus" />
                </i>
              </button>
            ))}
          </div>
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
            {cart.length ? (
              cart.map((x) => (
                <div className="cart-item" key={x.name}>
                  <div>
                    <b>{x.name}</b>
                    <small>{money(x.price)} each</small>
                  </div>
                  <div className="qty">
                    <button
                      onClick={() =>
                        setCart((c) =>
                          c.flatMap((i) =>
                            i.name === x.name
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
                      onClick={() => {
                        const item = products.find((i) => i.name === x.name);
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
              <Empty title="Cart is empty" detail="Select a product to begin a sale." />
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
              {["Cash", "External Card", ...(eligibleCredit ? ["Employee Credit"] : [])].map(
                (x) => (
                  <button
                    key={x}
                    className={payment === x ? "active" : ""}
                    onClick={() => setPayment(x)}
                  >
                    <Icon name={x === "Cash" ? "file" : "credit"} />
                    {x}
                  </button>
                )
              )}
            </div>
            {payment === "Employee Credit" && (
              <div className="employee-lookup">
                <Field label="Employee ID">
                  <input
                    value={employeeId}
                    onChange={(e) => setEmployeeId(e.target.value)}
                    placeholder="e.g. EMP-1042"
                  />
                </Field>
                {employeeId.trim() !== "" && !employee && (
                  <small className="terminal-note" style={{ color: "#b91c1c" }}>
                    Employee not found
                  </small>
                )}
                {employee && (
                  <div className="employee-result">
                    <span>
                      {employee.name
                        .split(" ")
                        .map((x) => x[0])
                        .join("")
                        .slice(0, 2)}
                    </span>
                    <div style={{ flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                        <b>{employee.name}</b>
                        <span
                          style={{
                            fontSize: "11px",
                            fontWeight: 700,
                            padding: "2px 7px",
                            borderRadius: "999px",
                            background:
                              employee.active && employee.eligible && employee.balance > 0
                                ? "#dcfce7"
                                : "#fee2e2",
                            color:
                              employee.active && employee.eligible && employee.balance > 0
                                ? "#166534"
                                : "#b91c1c",
                          }}
                        >
                          {getEmployeeStatusLabel(employee)}
                        </span>
                      </div>
                      <small style={{ display: "block", marginTop: "2px" }}>
                        {employee.id}
                        {employee.position ? ` · ${employee.position}` : ""}
                      </small>
                      <small style={{ display: "block", marginTop: "4px" }}>
                        Available: <b>{money(employee.balance)}</b>
                        {total > 0 && (
                          isInsufficient ? (
                            <span style={{ color: "#b91c1c", fontWeight: 700, marginLeft: "8px" }}>
                              · Short by {money(shortfallAmount)}
                            </span>
                          ) : (
                            <span style={{ color: "#166534", fontWeight: 600, marginLeft: "8px" }}>
                              · Remaining after sale: {money(remainingAfterSale)}
                            </span>
                          )
                        )}
                      </small>
                      <small style={{ display: "block", marginTop: "3px", opacity: 0.85 }}>
                        {employee.optIn
                          ? "Purchase email notification: On (sent after sale)"
                          : "Purchase email notification: Off"}
                      </small>
                    </div>
                  </div>
                )}
                {receipt && receipt.payment === "Employee Credit" && receipt.employeeId && (
                  <small className="terminal-note" style={{ display: "block", marginTop: "6px", color: "#166534" }}>
                    {receipt.emailQueued
                      ? `Receipt recorded for ${receipt.employeeId} · Purchase email queued.`
                      : `Receipt recorded for ${receipt.employeeId} · No purchase email.`}
                  </small>
                )}
              </div>
            )}
            <Button className="complete-sale" onClick={complete}>
              Complete sale · {money(total)} <Icon name="arrow" />
            </Button>
            <small className="terminal-note">
              {payment === "External Card"
                ? "Record payment after approval on the external terminal."
                : "Payments in this prototype are simulated."}
            </small>
          </div>
        </aside>
      </div>
      {receipt && <ReceiptModal sale={receipt} close={() => setReceipt(null)} />}
    </>
  );
}
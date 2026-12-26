import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Card,
  DashboardIntro,
  Icon,
  StatCard,
} from "../../../components/common";
import { SalesTable } from "../../../components/tables";
import { useDemo } from "../../../contexts/DemoStateContext";
import { money } from "../../../utils";

const API_BASE =
  import.meta.env.VITE_API_URL || "http://localhost:5000/api/v1";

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

export function CashierDashboardPage() {
  const { state, location, navigate } = useDemo();
  const locationId = LOCATION_ID_MAP[location] || 1;

  const [dbOverview, setDbOverview] = useState(null);

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch(
        `${API_BASE}/pos-sales/overview?locationId=${locationId}`
      );
      if (!res.ok) {
        setDbOverview(null);
        return;
      }
      const data = await res.json();
      setDbOverview(data);
    } catch {
      setDbOverview(null);
    }
  }, [locationId]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const fallbackMine = useMemo(
    () =>
      (Array.isArray(state?.sales) ? state.sales : []).filter(
        (s) => s.cashier === "Kavindi Silva"
      ),
    [state?.sales]
  );

  const mine = useMemo(() => {
    if (dbOverview && Array.isArray(dbOverview.receipts)) {
      return dbOverview.receipts.map((r) => ({
        id: r.id,
        date: r.date
          ? new Date(r.date).toLocaleString("en-LK")
          : "—",
        location: r.location || location,
        cashier: "Kavindi Silva",
        payment: r.payment || "Cash",
        total: Number(r.total ?? 0),
        status: r.status || "Completed",
      }));
    }
    return fallbackMine;
  }, [dbOverview, fallbackMine, location]);

  const mySalesTodayCount = dbOverview
    ? Number(dbOverview.mySalesToday ?? 0)
    : mine.filter((s) => s.status !== "Voided").length;

  const totalSalesValue = dbOverview
    ? Number(dbOverview.salesValue ?? 0)
    : mine
        .filter((s) => s.status !== "Voided")
        .reduce((a, s) => a + Number(s.total ?? 0), 0);

  const creditSalesCount = dbOverview
    ? Number(dbOverview.creditSales ?? 0)
    : mine.filter(
        (s) => s.status !== "Voided" && s.payment === "Employee Credit"
      ).length;

  const pendingVoidCount = dbOverview
    ? Number(dbOverview.voidRequests ?? 0)
    : (Array.isArray(state?.voids) ? state.voids : []).filter(
        (v) => v.requestedBy === "Kavindi Silva" && v.status === "Pending"
      ).length;

  return (
    <>
      <DashboardIntro
        role="Cashier"
        title="Ready for service"
        text={`Open a till at ${location} and process customer sales.`}
      />
      <div className="stats four">
        <StatCard
          label="My sales today"
          value={mySalesTodayCount}
          detail="Completed receipts"
          icon="cart"
        />
        <StatCard
          label="Sales value"
          value={money(totalSalesValue)}
          detail="Gross total"
          tone="green"
          icon="report"
        />
        <StatCard
          label="Credit sales"
          value={creditSalesCount}
          detail="Canteen transactions"
          icon="credit"
          tone="blue"
        />
        <StatCard
          label="Void requests"
          value={pendingVoidCount}
          detail="Awaiting manager"
          icon="file"
          tone="orange"
        />
      </div>
      <div className="grid-main">
        <Card
          title="Recent receipts"
          subtitle="Your latest completed transactions"
        >
          <SalesTable sales={mine} />
        </Card>
        <Card title="Quick start" subtitle="Common till actions">
          <div className="action-stack">
            <button onClick={() => navigate("/pos")}>
              <span>
                <Icon name="cart" />
              </span>
              <div>
                <b>Start a new sale</b>
                <small>Search products and take payment</small>
              </div>
              <Icon name="arrow" />
            </button>
            <button onClick={() => navigate("/voids")}>
              <span>
                <Icon name="file" />
              </span>
              <div>
                <b>Request billing void</b>
                <small>Find an existing receipt</small>
              </div>
              <Icon name="arrow" />
            </button>
          </div>
        </Card>
      </div>
    </>
  );
}
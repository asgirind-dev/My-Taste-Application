import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { StockMovementHistory } from "../components/StockMovementHistory";
import { Button, Card, PageHeader, StatCard } from "../../../components/common";
import { QuickActions } from "../../../components/tables";
import { useDemo } from "../../../contexts/DemoStateContext";
import { formatQuantity } from "../utils/quantityFormatter.js";
import { roleRoutes, routeToPath } from "../../../utils";
import { useInventoryOverview } from "../hooks/useInventoryOverview";
import { InventoryBrowser } from "../components/InventoryBrowser";
import { errorText, timeFormat } from "../utils/inventory.js";
import { InventoryAlerts } from "../components/InventoryAlerts";
import "./DashboardPage.css";

const zone = { timeZone: "Asia/Colombo" };
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  ...zone, weekday: "short", day: "2-digit", month: "short", year: "numeric",
});
export function StockDashboardPage() {
  const { role, user, assignments } = useDemo();
  const canPurchase = assignments.some((a) => a.role_name === role && (
    role === "SYSTEM_ADMIN" || (role === "PROCUREMENT_OFFICER" && a.location_code === "WH-01"
      && a.enabled_features?.includes("PROCUREMENT_GRN"))
  ));
  return <Overview key={[user?.user_id, role, canPurchase].join("-")} role={role} canPurchase={canPurchase} />;
}

const tabs = [
  { id: "inventory", label: "Central Inventory" },
  { id: "movements", label: "Stock Movement History" },
];

function OverviewPanel({ id, active, children }) {
  // Keep visited panels mounted so each browser retains its query, results and page.
  const [visited, setVisited] = useState(active);
  if (active && !visited) setVisited(true);
  return <div role="tabpanel" id={"overview-panel-" + id} aria-labelledby={"overview-tab-" + id} hidden={!active}>
    {visited && children}
  </div>;
}

function Overview({ role, canPurchase }) {
  const [params, setParams] = useSearchParams();
  const showHistory = params.get("tab") === "movements";
  const activeTab = showHistory ? "movements" : "inventory";

  function selectTab(id) {
    if (id === activeTab) return;
    const next = new URLSearchParams(params);
    if (id === "inventory") next.delete("tab");
    else next.set("tab", id);
    setParams(next, { preventScrollReset: true });
  }

  function handleTabKey(event, index) {
    const keys = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length,
      Home: 0, End: tabs.length - 1 };
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    const target = keys[event.key];
    event.currentTarget.parentElement.children[target].focus();
    selectTab(tabs[target].id);
  }

  const { navigate, signOut } = useDemo();
  const { data, loading, error, purchases, purchaseLoading, revision, refresh } = useInventoryOverview(canPurchase);
  const stats = data?.stats;
  const date = Object.fromEntries(dateFormat.formatToParts(new Date()).map(({ type, value }) => [type, value.toUpperCase()]));
  const allowed = roleRoutes[role] ?? [];
  const purchaseDenied = [401, 403].includes(purchases.error?.status);
  const busy = loading || purchaseLoading;
  const actions = [];
  if (data && allowed.includes("suppliers")) {
    actions.push(["Supplier Management", routeToPath.suppliers],
      ["Item Master", { pathname: routeToPath.suppliers, state: { tab: "items" } }]);
  }
  if (data && canPurchase && !purchaseDenied) {
    if (allowed.includes("purchases")) actions.push(["Stock Purchasing", routeToPath.purchases]);
    if (allowed.includes("receiving")) actions.push(["Goods Receiving", routeToPath.receiving]);
  }
  const purchaseNote = !canPurchase || purchaseDenied ? "Access unavailable" : purchaseLoading ? "Updating…"
    : purchases.error ? (purchases.data ? "May be outdated" : "Unavailable") : null;
  const purchaseData = data ? purchases.data : null;
  const placeholder = loading ? "Loading inventory…" : "Inventory unavailable";
  return (
    <div className="m01-overview">
      <PageHeader eyebrow="CENTRAL WAREHOUSE WORKSPACE" title="Warehouse operations"
        description={data ? "Overview updated " + timeFormat.format(new Date(data.retrieved_at)) + " · Colombo time" : placeholder}
        actions={<>
          <Button variant="secondary" disabled={busy} onClick={refresh}>
            {busy ? (data ? "Refreshing…" : "Loading…") : error || purchases.error ? "Retry" : "Refresh"}
          </Button>
          <div className="date-chip"><span>{date.weekday}</span><b>{date.day}</b><small>{date.month} {date.year}</small></div>
        </>}
      />
      {error && <div role="alert" className="inventory-note">
        <b>{errorText(error)}</b> {data && "Showing the last successful inventory. Data may be outdated."}
        {error.status === 401 && <Button variant="secondary" onClick={signOut}>Sign in</Button>}
      </div>}
      <div className="stats six" aria-busy={busy}>
        <StatCard label="Inventory items" value={formatQuantity(stats?.inventory_items)} detail="Recorded balances" icon="box" />
        <StatCard label="In stock" value={formatQuantity(stats?.in_stock)} detail="Excludes low stock" icon="box" tone="green" />
        <StatCard label="Low stock" value={formatQuantity(stats?.low_stock)} detail="At or below minimum" icon="bell" tone="orange" />
        <StatCard label="Out of stock" value={formatQuantity(stats?.out_of_stock)} detail="Recorded zero" icon="bell" />
        <StatCard label="Pending deliveries" value={formatQuantity(purchaseData?.pending_deliveries)}
          detail={purchaseNote ?? "Ordered purchases"} icon="cart" tone="blue" />
        <StatCard label="Partially received" value={formatQuantity(purchaseData?.partially_received)}
          detail={purchaseNote ?? "Deliveries outstanding"} icon="truck" />
      </div>
      {actions.length > 0 && <QuickActions actions={actions} navigate={(target) => typeof target === "string"
        ? navigate(target) : navigate(target.pathname, { state: target.state })} />}
      {loading && !data && <div className="inventory-action-space" aria-hidden="true" />}
      <div className="tabs" role="tablist" aria-label="Warehouse operations">
        {tabs.map(({ id, label }, index) => (
          <button key={id} id={"overview-tab-" + id} role="tab" aria-controls={"overview-panel-" + id}
            className={activeTab === id ? "active" : ""} aria-selected={activeTab === id}
            tabIndex={activeTab === id ? 0 : -1} onClick={() => selectTab(id)}
            onKeyDown={event => handleTabKey(event, index)}>{label}</button>
        ))}
      </div>
      <OverviewPanel id="inventory" active={!showHistory}>
        <div className="grid-main" aria-busy={loading}>
          <Card title="Central inventory" subtitle={data?.warehouse.location_code ?? placeholder}>
            {data ? <InventoryBrowser active={!showHistory} revision={revision} missing={stats.missing_records} />
              : <div className="inventory-placeholder" role="status">{placeholder}</div>}
          </Card>
          <Card title="Stock alerts" subtitle={data
            ? "Showing " + data.alerts.length + " of " + formatQuantity(stats.stock_alerts) + " · Out of stock first" : placeholder}>
            {data ? <InventoryAlerts data={data} /> : <div className="inventory-placeholder">{placeholder}</div>}
          </Card>
        </div>
      </OverviewPanel>
      <OverviewPanel id="movements" active={showHistory}>
        {data ? <StockMovementHistory active={showHistory} revision={revision} />
          : <div className="inventory-placeholder" role="status">{placeholder}</div>}
      </OverviewPanel>
    </div>
  );
}

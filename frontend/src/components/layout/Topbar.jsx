import { useNavigate, useLocation } from "react-router-dom";
import { useDemo } from "../../contexts/DemoStateContext";
import { Icon } from "../common";
import { navMeta, pathToRoute } from "../../utils";

export function Topbar({ setMobileNav, mobileNav }) {
  const { user, role, location, setLocation, state } = useDemo();
  const navigate = useNavigate();
  const loc = useLocation();
  const route = pathToRoute[loc.pathname] || "dashboard";

  const displayName = user?.full_name || (role === "Cashier" ? "Kavindi Silva" : role) || "User";
  const initials = displayName
    .split(" ")
    .filter(Boolean)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase() || "MT";

  return (
    <header className="topbar">
      <button className="mobile-menu" onClick={() => setMobileNav(!mobileNav)}>
        <Icon name="menu" />
      </button>
      <div className="breadcrumb">
        <span>MY TASTE</span>
        <Icon name="arrow" size={13} />
        <b>{navMeta[route]?.label || "Dashboard"}</b>
      </div>
      <div className="top-actions">
        {(role === "Branch Manager" || role === "BRANCH_MANAGER" || role === "Cashier" || role === "POS_CASHIER") && (
          <select
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            aria-label="Current location"
          >
            {["Downtown Restaurant", "Riverside Restaurant", "Araliya Factory Canteen"].map(
              (l) => (
                <option key={l}>{l}</option>
              )
            )}
          </select>
        )}
        <button
          className="bell"
          onClick={() => navigate("/notifications")}
          aria-label="Notifications"
        >
          <Icon name="bell" />
          <span>{state.notifications?.filter((n) => !n.read).length || 0}</span>
        </button>
        <div className="profile">
          <div className="avatar">
            {initials}
          </div>
          <div>
            <strong>{displayName}</strong>
            <span>{location}</span>
          </div>
        </div>
      </div>
    </header>
  );
}
import { useNavigate, useLocation } from "react-router-dom";
import { useDemo } from "../../contexts/DemoStateContext";
import { Icon } from "../common";
import { navMeta, pathToRoute } from "../../utils";

export function Topbar({ setMobileNav, mobileNav }) {
  const { user, role, location, assignment, assignments, selectAssignment, state, dashboard } = useDemo();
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
        {assignments.length > 1 && (
          <select value={assignment.assignment_id} onChange={e => selectAssignment(e.target.value)}
            aria-label="Current role and location">
            {assignments.map(a => (
              <option key={a.assignment_id} value={a.assignment_id}>
                {a.role_name} - {a.location_name}
              </option>
            ))}
          </select>
        )}
        <button
          className="bell"
          onClick={() => navigate("/notifications")}
          aria-label="Notifications"
        >
          <Icon name="bell" />
          <span>{role === "SYSTEM_ADMIN" ? dashboard?.unread ?? "-" : state.notifications.filter(n => !n.read).length}</span>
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

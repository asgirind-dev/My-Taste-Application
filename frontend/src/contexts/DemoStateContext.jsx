import { createContext, useContext, useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useDemoState } from "../hooks/useDemoState";
import { cloneSeed } from "../utils";
import { routesFor } from "../utils/access";
import { getMe } from "../services/api";
import { useAdminDashboard } from "../features/administration/hooks/useAdminDashboard";

const DemoStateContext = createContext(null);

export function DemoStateProvider({ children }) {
  const [state, setState] = useDemoState();
  const [signedIn, setSignedIn] = useState(() => Boolean(localStorage.getItem("token")));
  const [user, setUser] = useState(() => {
    try {
      const saved = localStorage.getItem("user");
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [assignments, setAssignments] = useState([]);
  const [selection, setSelection] = useState(null);
  const [loadingSession, setLoadingSession] = useState(signedIn);
  const assignment = assignments.find(a => a.assignment_id === selection) ?? assignments[0];
  const role = assignment?.role_name;
  const adminDashboard = useAdminDashboard(role === "SYSTEM_ADMIN" ? user?.user_id : null);
  const location = assignment?.location_name;
  const allowedRoutes = routesFor(assignment);
  const [toast, setToast] = useState("");
  const navigate = useNavigate();

  // Hydrate session on app load if token exists
  useEffect(() => {
    const token = localStorage.getItem("token");
    if (!token) return;

    let mounted = true;
    getMe(token)
      .then((res) => {
        if (!mounted) return;
        if (res.success && res.user) {
          setUser(res.user);
          setAssignments(res.assignments || []);
          setSignedIn(true);
          localStorage.setItem("user", JSON.stringify(res.user));
          localStorage.setItem("assignments", JSON.stringify(res.assignments || []));
        }
      })
      .catch((err) => {
        if (!mounted) return;
        console.warn("Session hydration failed, signing out:", err.message);
        localStorage.removeItem("token");
        localStorage.removeItem("user");
        localStorage.removeItem("assignments");
        if (mounted) {
          setSignedIn(false);
          setUser(null);
          setAssignments([]);
          navigate("/signin");
        }
      }).finally(() => { if (mounted) setLoadingSession(false); });

    return () => {
      mounted = false;
    };
  }, [navigate]);

  const notify = (message) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 3200);
  };

  const selectAssignment = id => {
    const next = assignments.find(a => String(a.assignment_id) === id);
    if (!next) return;
    setSelection(next.assignment_id);
    navigate("/");
  };

  const reset = () => {
    if (!confirm("Reset all prototype records and transactions to the original demonstration data?")) return;
    setState(cloneSeed());
    notify("Demonstration data has been reset");
  };

  const handleLoginSuccess = (authPayload) => {
    const token = authPayload.token;
    const userData = authPayload.user;
    const userAssignments = authPayload.assignments || [];
    const defaultRoute = authPayload.default_dashboard_route || "/";

    localStorage.setItem("token", token);
    localStorage.setItem("user", JSON.stringify(userData));
    localStorage.setItem("assignments", JSON.stringify(userAssignments));

    setSignedIn(true);
    setUser(userData);
    setAssignments(userAssignments);

    setSelection(null);

    notify(`Welcome back, ${userData.full_name || userData.username}!`);
    navigate(defaultRoute);
  };

  const signOut = () => {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    localStorage.removeItem("assignments");
    setSignedIn(false);
    setUser(null);
    setAssignments([]);
    navigate("/signin");
  };

  const value = {
    ...adminDashboard,
    state,
    setState,
    user,
    setUser,
    assignments,
    role,
    allowedRoutes,
    assignment,
    loadingSession,
    location,
    selectAssignment,
    signedIn,
    signIn: handleLoginSuccess,
    signOut,
    notify,
    reset,
    toast,
    navigate,
  };

  return <DemoStateContext.Provider value={value}>{children}</DemoStateContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export const useDemo = () => {
  const ctx = useContext(DemoStateContext);
  if (!ctx) throw new Error("useDemo must be used inside DemoStateProvider");
  return ctx;
};

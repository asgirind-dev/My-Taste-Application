import { createContext, useContext, useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useDemoState } from "../hooks/useDemoState";
import { cloneSeed, roleLocation } from "../utils";
import { getMe } from "../services/api";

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
  const [assignments, setAssignments] = useState(() => {
    try {
      const saved = localStorage.getItem("assignments");
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [role, setRole] = useState(() => {
    const savedAssignments = localStorage.getItem("assignments");
    if (savedAssignments) {
      try {
        const parsed = JSON.parse(savedAssignments);
        if (parsed.length > 0 && parsed[0].role_name) return parsed[0].role_name;
      } catch (err) {
        console.warn("Could not parse saved assignments:", err);
      }
    }
    return "SYSTEM_ADMIN";
  });

  const [location, setLocation] = useState(() => {
    const savedAssignments = localStorage.getItem("assignments");
    if (savedAssignments) {
      try {
        const parsed = JSON.parse(savedAssignments);
        if (parsed.length > 0 && parsed[0].location_name) return parsed[0].location_name;
      } catch (err) {
        console.warn("Could not parse saved assignments:", err);
      }
    }
    return "Central Warehouse";
  });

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
          if (res.assignments && res.assignments.length > 0) {
            setRole(res.assignments[0].role_name);
            setLocation(res.assignments[0].location_name);
          }
          localStorage.setItem("user", JSON.stringify(res.user));
          localStorage.setItem("assignments", JSON.stringify(res.assignments || []));
        }
      })
      .catch((err) => {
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
      });

    return () => {
      mounted = false;
    };
  }, [navigate]);

  const notify = (message) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 3200);
  };

  const switchRole = (next) => {
    setRole(next);
    setLocation(roleLocation[next] || "All locations");
    navigate("/");
    notify(`Switched active view to ${next}`);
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

    if (userAssignments.length > 0) {
      setRole(userAssignments[0].role_name);
      setLocation(userAssignments[0].location_name);
    }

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
    state,
    setState,
    user,
    setUser,
    assignments,
    role,
    setRole,
    location,
    setLocation,
    signedIn,
    signIn: handleLoginSuccess,
    signOut,
    notify,
    switchRole,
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

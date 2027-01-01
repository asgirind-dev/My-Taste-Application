import { useCallback, useEffect, useState } from "react";
import { adminRequest } from "../../../services/api";

export function useAdminDashboard(userId) {
  const [snapshot, setSnapshot] = useState(null);
  const [revision, setRevision] = useState(0);
  const refreshDashboard = useCallback(() => setRevision(n => n + 1), []);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    adminRequest("dashboard")
      .then(data => { if (active) setSnapshot({ userId, data }); })
      .catch(err => { if (active) setSnapshot({ userId, error: err.message }); });
    const timer = window.setInterval(refreshDashboard, 60000);
    window.addEventListener("focus", refreshDashboard);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshDashboard);
    };
  }, [userId, revision, refreshDashboard]);

  const current = userId && snapshot?.userId === userId ? snapshot : null;
  return { dashboard: current?.data, dashboardError: current?.error, refreshDashboard };
}

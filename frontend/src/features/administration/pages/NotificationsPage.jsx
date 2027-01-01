import { useEffect, useState } from "react";
import { adminRequest } from "../../../services/api";
import { Button, Card, Empty, Icon, PageHeader } from "../../../components/common";
import { useDemo } from "../../../contexts/DemoStateContext";
import { routeToPath } from "../../../utils";

export function NotificationsPage() {
  const { state, setState, notify, navigate, role, user, refreshDashboard } = useDemo();
  const adminId = role === "SYSTEM_ADMIN" ? user.user_id : null;
  const [inbox, setInbox] = useState(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState("All");

  useEffect(() => {
    if (!adminId) return;
    let active = true;
    adminRequest("notifications").then(data => {
      if (!active) return;
      setInbox({ adminId, rows: data.notifications.map(n => ({
        ...n, date: new Date(n.date).toLocaleString("en-GB", { timeZone: "Asia/Colombo" }),
      })) });
      setError("");
      refreshDashboard();
    }).catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [adminId, revision, refreshDashboard]);

  const notifications = adminId ? (inbox?.adminId === adminId ? inbox.rows : null) : state.notifications;
  const rows = (notifications ?? []).filter((n) =>
    filter === "All" || (filter === "Unread" ? !n.read : n.read)
  );

  async function mark(id) {
    if (adminId) {
      setSaving(true);
      try {
        await adminRequest("notifications", "PATCH", id ? { id } : { all: true });
        setRevision(n => n + 1);
        if (!id) notify("All notifications marked as read");
      } catch (err) {
        setError(err.message);
      } finally {
        setSaving(false);
      }
      return;
    }
    setState((s) => ({
      ...s,
      notifications: s.notifications.map((n) =>
        !id || n.id === id ? { ...n, read: true } : n
      ),
    }));
    if (!id) notify("All notifications marked as read");
  }

  return (
    <>
      <PageHeader
        eyebrow="SHARED INBOX"
        title="Notification center"
        description="Operational updates for your role and authorized locations."
        actions={
          <Button
            variant="secondary"
            disabled={saving || !notifications?.some(n => !n.read)}
            onClick={() => mark()}
          >
            Mark all as read
          </Button>
        }
      />
      <div className="tabs">
        <button className={filter === "All" ? "active" : ""} onClick={() => setFilter("All")}>
          All
        </button>
        <button className={filter === "Unread" ? "active" : ""} onClick={() => setFilter("Unread")}>
          Unread
        </button>
        <button className={filter === "Read" ? "active" : ""} onClick={() => setFilter("Read")}>
          Read
        </button>
      </div>
      <Card>
        {adminId && error ? (
          <p role="alert">{error} <button onClick={() => setRevision(n => n + 1)}>Retry</button></p>
        ) : !notifications ? <p>Loading notifications...</p> : rows.length ? (
          <div className="notification-list">
            {rows.map((n) => (
              <button
                key={n.id}
                disabled={saving || Boolean(adminId && n.read)}
                className={!n.read ? "unread" : ""}
                onClick={() => {
                  mark(n.id);
                  if (!adminId) navigate(routeToPath[n.route] || "/");
                }}
              >
                <span className="notification-icon">
                  <Icon name={n.type === "Transfer" ? "truck" : "bell"} />
                  {!n.read && <i />}
                </span>
                <div>
                  <b>{n.title}</b>
                  <p>{n.detail}</p>
                  <small>
                    {n.record} · {n.date}
                  </small>
                </div>
                {!adminId && <Icon name="arrow" />}
              </button>
            ))}
          </div>
        ) : (
          <Empty title="You're all caught up" detail="No notifications match this filter." />
        )}
      </Card>
    </>
  );
}

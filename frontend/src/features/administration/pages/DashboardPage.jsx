import { adminRequest } from "../../../services/api";
import { useEffect, useState } from "react";
import { Badge, Button, Card, DashboardIntro, Icon, Modal, Search, StatCard } from "../../../components/common";
import { UserModal } from "../../../components/forms";
import { Timeline } from "../../../components/tables";
import { useDemo } from "../../../contexts/DemoStateContext";

export function AdminDashboardPage() {
  const { dashboard, dashboardError, refreshDashboard, navigate, user, notify } = useDemo();
  const [search, setSearch] = useState("");
  const [edit, setEdit] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  async function deleteUser() {
    if (deleting) return;
    setDeleting(true);
    try {
      await adminRequest("users/" + removing.user_id, "DELETE");
      setDirectory(prev => ({
        ...prev, users: prev.users.filter(row => row.user_id !== removing.user_id),
      }));
      await refresh();
      setRemoving(null);
      notify("User deleted");
    } catch (err) {
      setDeleteError(err.message);
    } finally {
      setDeleting(false);
    }
  }

  const [directory, setDirectory] = useState(null);
  const [matrix, setMatrix] = useState(null);
  const [error, setError] = useState("");

  function refreshDirectory(createdId) {
    return adminRequest("users").then(data => {
      setDirectory(data);
      setError("");
      if (createdId) {
        setSearch("");
        return data.users.some(row => row.user_id === createdId);
      }
      return true;
    }).catch(err => setError(err.message));
  }

  function refresh(createdId) {
    refreshDashboard();
    return refreshDirectory(createdId);
  }

  useEffect(() => {
    refreshDirectory();
    adminRequest("location-features").then(setMatrix).catch(err => setMatrix({ error: err.message }));
  }, []);

  const users = (directory?.users ?? []).filter(u =>
    [u.full_name, u.username, u.role_name, u.location_name].join(" ").toLowerCase().includes(search.toLowerCase())
  );
  const now = new Date();
  const hour = Number(now.toLocaleString("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Asia/Colombo" }));
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const name = (dashboard?.full_name || user?.full_name || user?.username)?.trim().split(/\s+/)[0];

  return (
    <>
      <DashboardIntro
        role="Administrator"
        now={now}
        title={name ? greeting + ", " + name : greeting}
        text="Here's a consolidated view of people, locations, and platform activity."
      />
      {dashboardError && <div role="alert" className="inline-error">{dashboardError} <button onClick={refreshDashboard}>Retry</button></div>}
      <div className="stats five">
        <StatCard label="Active users" value={dashboard?.active_users ?? "-"} detail="Distinct accounts" icon="users" />
        <StatCard label="Locations" value={dashboard?.locations ?? "-"} detail="Configured locations" icon="store" tone="blue" />
        <StatCard
          label="Enabled features"
          value={dashboard?.enabled_features ?? "-"}
          detail="Across all locations"
          icon="settings"
          tone="orange"
        />
        <StatCard label="Unread alerts" value={dashboard?.unread ?? "-"} detail="In your inbox" icon="bell" tone="orange" />
        <StatCard label="Audit events" value={dashboard?.audit_today ?? "-"} detail="Today" icon="file" tone="green" />
      </div>
      <div className="grid-main">
        <Card
          title="User management"
          subtitle="Roles and location access"
          action={
            <Button
              disabled={!directory} onClick={() => setEdit({})}
            >
              <Icon name="plus" /> Add user
            </Button>
          }
        >
          {error && <div role="alert" className="inline-error">{error} <button onClick={() => refresh()}>Retry</button></div>}
          <div className="table-tools">
            <Search value={search} onChange={setSearch} placeholder="Search users…" />
            <Button variant="secondary" onClick={() => navigate("/settings")}>
              Location settings
            </Button>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Location</th>
                  <th>Status</th>
                  <th>Last activity</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.assignment_id ?? "user-" + u.user_id}>
                    <td>
                      <div className="person">
                        <span>
                          {u.full_name.split(" ").map((n) => n[0]).join("").slice(0, 2)}
                        </span>
                        <div>
                          <b>{u.full_name}</b>
                          <small>{u.username} · ID {u.user_id}</small>
                        </div>
                      </div>
                    </td>
                    <td>{u.role_name ?? "-"}</td>
                    <td>{u.location_name ?? "-"}</td>
                    <td><Badge>{u.account_status === "ACTIVE" ? "Active" : "Inactive"}</Badge></td>
                    <td>{u.last_activity ? new Date(u.last_activity).toLocaleString() : "Never"}</td>
                    <td className="user-actions">
                      <button className="table-action" onClick={() => setEdit(u)}>
                        Edit
                      </button>
                      {String(user?.user_id) !== String(u.user_id) && (
                        <button className="table-action" onClick={() => {
                          setDeleteError("");
                          setRemoving(u);
                        }}>Delete</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card
          title="Recent activity"
          subtitle="Latest recorded audit events"
          action={
            <button className="link" onClick={() => navigate("/audit")}>
              View all
            </button>
          }
        >
          {dashboard ? dashboard.recent.length ? (
            <Timeline rows={dashboard.recent.map(event => ({
              ...event, time: new Date(event.time).toLocaleString("en-GB", { timeZone: "Asia/Colombo" }),
            }))} />
          ) : <p>No audit events yet.</p> : <p>{dashboardError ? "Activity unavailable." : "Loading activity..."}</p>}
        </Card>
      </div>
      {removing && (
        <Modal title="Delete user?" onClose={deleting ? undefined : () => setRemoving(null)}
          description="This permanently deletes the account and all its role and location assignments.">
          <p><strong>{removing.full_name}</strong> ({removing.username})</p>
          {deleteError && <p role="alert" className="inline-error">{deleteError}</p>}
          <div className="modal-actions">
            <Button variant="secondary" disabled={deleting} onClick={() => setRemoving(null)}>Cancel</Button>
            <Button disabled={deleting} onClick={deleteUser}>{deleting ? "Deleting..." : "Delete user"}</Button>
          </div>
        </Modal>
      )}
      {edit && (
        <UserModal
          user={edit}
          close={message => {
            setEdit(null);
            if (typeof message === "string") notify(message);
          }}
          matrix={matrix}
          roles={directory.roles}
          locations={directory.locations}
          refresh={refresh}
        />
      )}
    </>
  );
}

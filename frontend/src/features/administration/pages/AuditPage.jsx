import { useEffect, useState } from "react";
import { Badge, Card, PageHeader, Search } from "../../../components/common";
import { adminRequest } from "../../../services/api";

function displayEvent(event) {
  const code = event.action;
  return {
    id: event.audit_id,
    time: new Date(event.occurred_at).toLocaleString(),
    user: event.full_name || (event.user_id != null ? `User #${event.user_id}` : "—"),
    role: event.roles || "—",
    location: event.locations || "—",
    action: code.replaceAll("_", " "),
    record: [event.entity_name, event.entity_id].filter(v => v != null).join(" #") || "—",
    result: /_SUCCESS$/.test(code) ? "Success"
      : /_(FAILED|FAILURE)$/.test(code) ? "Failed" : "Unspecified",
  };
}

export function AuditPage() {
  const [logs, setLogs] = useState(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    let active = true;
    adminRequest("audit-logs")
      .then(data => { if (active) setLogs(data.logs.map(displayEvent)); })
      .catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [refresh]);

  const query = search.trim().replaceAll("_", " ").toLowerCase();
  const rows = (logs || []).filter(a =>
    (!result || a.result === result) &&
    Object.values(a).join(" ").replaceAll("_", " ").toLowerCase().includes(query)
  );

  return (
    <>
      <PageHeader
        eyebrow="SYSTEM ADMINISTRATION"
        title="Audit logs"
        description="Trace significant user actions and affected operational records."
      />
      <Card>
        <div className="table-tools">
          <Search
            value={search}
            onChange={setSearch}
            placeholder="Search action, user, or record…"
          />
          <button type="button" disabled={!logs && !error} onClick={() => {
            setError("");
            setLogs(null);
            setRefresh(n => n + 1);
          }}>Refresh</button>
          <select aria-label="Filter by result" value={result} onChange={e => setResult(e.target.value)}>
            <option value="">All results</option>
            <option>Success</option>
            <option>Failed</option>
            <option>Unspecified</option>
          </select>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>User</th>
                <th>Current roles</th>
                <th>Current locations</th>
                <th>Action</th>
                <th>Affected record</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {!rows.length && (
                <tr><td colSpan={7}>
                  {error || (!logs ? "Loading audit logs…" : logs.length ? "No matching events." : "No audit events recorded.")}
                </td></tr>
              )}
              {rows.map((x) => (
                <tr key={x.id}>
                  <td>{x.time}</td>
                  <td><b>{x.user}</b></td>
                  <td>{x.role}</td>
                  <td>{x.location}</td>
                  <td>{x.action}</td>
                  <td>{x.record}</td>
                  <td><Badge>{x.result}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

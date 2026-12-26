import { useState, useEffect } from "react";
import {
  Badge,
  Button,
  Card,
  Icon,
  PageHeader,
  Search,
} from "../../../components/common";
import { EmployeeModal } from "../../../components/forms";
import { money, fetchEmployeesFromDB, fetchPositionsFromDB, fetchPeriodsFromDB } from "../../../utils";

// Official MY TASTE theme overrides (Primary Red #D32F2F & neutral surfaces)
const themeCss = `
/* Table header: official MY TASTE surface & label colour */
.table-wrap thead th {
  background: #FAFAFA !important;
  color: #85858A !important;
}

/* Row hover: official MY TASTE warm row hover */
.table-wrap tbody tr:hover {
  background: #FFFDFA !important;
}

/* Table top border: official MY TASTE hairline border */
.table-wrap {
  border-top: 1px solid #E5E5E7;
}

/* Modern compact soft-delete button */
.soft-delete-btn {
  display: inline-flex;
  align-items: center;
  padding: 4px 9px;
  border-radius: 999px;
  border: 1px solid rgba(211, 47, 47, 0.25);
  background: #FFF0ED;
  color: #AD2828;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.01em;
  line-height: 1.1;
  white-space: nowrap;
  cursor: pointer;
  transition: transform 0.14s ease, background 0.16s ease, border-color 0.16s ease, color 0.16s ease;
}

.soft-delete-btn:hover {
  background: #D32F2F;
  border-color: #D32F2F;
  color: #FFFFFF;
  transform: translateY(-1px);
}

.soft-delete-btn:active {
  background: #B72525;
  border-color: #B72525;
  transform: translateY(0);
}
`;

function getEligibilityTone(eligibility) {
  const val = String(eligibility || "").toLowerCase();
  if (val.includes("not eligible") || val.includes("ineligible")) return "red";
  return "blue";
}

function getStatusTone(status) {
  const val = String(status || "").toLowerCase();
  if (val.includes("inactive")) return "red";
  if (val.includes("active") || val.includes("open")) return "green";
  return "blue";
}

export function EmployeeCreditPage() {
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState(false);
  const [tab, setTab] = useState("Employees");
  const [positions, setPositions] = useState([]);
  const [periods, setPeriods] = useState([]); // අලුත් state එක

  // Database එකෙන් දත්ත ගැනීම
  useEffect(() => {
    // සේවකයෝ ගන්න
    fetchEmployeesFromDB().then((data) => {
      setEmployees(data);
      setLoading(false);
    });

    // තනතුරු ගන්න
    fetchPositionsFromDB().then((data) => {
      if (data.length > 0) {
        setPositions(data);
      }
    });

    // මාසික කාල සීමාවන් ගන්න
    fetchPeriodsFromDB().then((data) => {
      if (data.length > 0) {
        setPeriods(data);
      }
    });
  }, []);

  const handleSoftDelete = async (emp) => {
    const confirmed = window.confirm(
      `Mark "${emp.employee_name}" (${emp.employee_id}) as inactive? Database record will be kept.`
    );
    if (!confirmed) return;

    try {
      const response = await fetch(
        `http://localhost:5000/api/v1/employee-credit/employees/${encodeURIComponent(
          emp.employee_id
        )}/soft-delete`,
        {
          method: "PATCH",
        }
      );

      if (response.ok) {
        const updatedData = await fetchEmployeesFromDB();
        setEmployees(updatedData);
        alert("Employee marked as inactive (soft deleted).");
      } else {
        alert("Error deleting employee");
      }
    } catch (error) {
      console.error(error);
      alert("Failed to delete employee");
    }
  };

  const filteredEmployees = employees.filter((e) =>
    `${e.employee_id} ${e.employee_name} ${e.position}`
      .toLowerCase()
      .includes(search.toLowerCase())
  );

  if (loading) return <div>Loading...</div>;

  return (
    <>
      <style>{themeCss}</style>
      <PageHeader
        eyebrow="EMPLOYEE CANTEEN CREDIT"
        title="Credit administration"
        description="Manage eligible employees, position limits, monthly allocations, and preferences."
        actions={
          <Button onClick={() => setModal(true)}>
            <Icon name="plus" /> Add employee
          </Button>
        }
      />
      <div className="tabs">
        <button
          className={tab === "Employees" ? "active" : ""}
          onClick={() => setTab("Employees")}
        >
          Employee directory
        </button>
        <button
          className={tab === "Positions" ? "active" : ""}
          onClick={() => setTab("Positions")}
        >
          Job positions
        </button>
        <button
          className={tab === "Periods" ? "active" : ""}
          onClick={() => setTab("Periods")}
        >
          Monthly periods
        </button>
      </div>

      {tab === "Employees" && (
        <Card>
          <div className="table-tools">
            <Search value={search} onChange={setSearch} placeholder="Search employees…" />
            <Badge tone="blue">March 2026 · Open</Badge>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Position</th>
                  <th>Eligibility</th>
                  <th>Email preference</th>
                  <th>Status</th>
                  <th>Available credit</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {filteredEmployees.map((e) => (
                  <tr key={e.employee_id}>
                    <td>
                      <b>{e.employee_name}</b>
                      <small>
                        {e.employee_id} · {e.email}
                      </small>
                    </td>
                    <td>{e.position}</td>
                    <td>
                      <Badge tone={getEligibilityTone(e.eligibility)}>{e.eligibility}</Badge>
                    </td>
                    <td>{e.email_pref}</td>
                    <td>
                      <Badge tone={getStatusTone(e.status)}>{e.status}</Badge>
                    </td>
                    <td>
                      <b>{money(e.available_credit)}</b>
                    </td>
                    <td>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: "16px", whiteSpace: "nowrap" }}>
                        <button className="table-action" onClick={() => console.log("Toggle")}>
                          Toggle eligibility
                        </button>
                        <button
                          type="button"
                          className="soft-delete-btn"
                          onClick={() => handleSoftDelete(e)}
                          title="Soft delete employee (keeps database history)"
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === "Positions" && (
        <Card
          title="Demonstration monthly limits"
          subtitle="Illustrative values for prototype review only"
        >
          <div className="position-grid">
            {positions.map((x, i) => (
              <div key={x.name}>
                <span>{x.name ? x.name[0] : "?"}</span>
                <div>
                  <b>{x.name}</b>
                  <small>Monthly employee credit</small>
                </div>
                <input
                  type="number"
                  min="0"
                  value={x.limit}
                  onChange={(e) =>
                    setPositions(
                      positions.map((p, n) =>
                        n === i ? { ...p, limit: e.target.value } : p
                      )
                    )
                  }
                  onBlur={async (e) => {
                    try {
                      const res = await fetch(
                        `http://localhost:5000/api/v1/employee-credit/positions/${x.id}`,
                        {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ limit: Number(e.target.value) }),
                        }
                      );
                      if (!res.ok) throw new Error("Save failed");
                    } catch (err) {
                      console.error(err);
                      alert("Failed to save the limit");
                    }
                  }}
                />
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* CHANGED: Periods tab - show all periods, Allocate + Close buttons */}
      {tab === "Periods" && (
        <Card title="Monthly credit periods">
          {periods.length === 0 && <p style={{ padding: 16 }}>No periods found.</p>}
          {periods.map((p) => {
            const d = new Date(p.start);
            const notAllocated = Number(p.employee_count) === 0;
            const isOpen = String(p.status).toUpperCase() === "OPEN";
            return (
              <div className="period-card" key={p.id} style={{ marginBottom: 12 }}>
                <div className="calendar-block">
                  <b>{d.toLocaleString("default", { month: "short" }).toUpperCase()}</b>
                  <span>{d.getFullYear()}</span>
                </div>
                <div>
                  <h3>
                    {d.toLocaleString("default", { month: "long" })} {d.getFullYear()}
                  </h3>
                  <p>
                    {notAllocated
                      ? "Credit not allocated yet"
                      : `Allocated to ${p.employee_count} eligible employees`}
                    {" · "}
                    {p.carry_forward_enabled ? "Carry-forward on" : "No carry-forward"}
                  </p>
                </div>
                <div>
                  <span>Allocated</span>
                  <b>{money(p.allocated)}</b>
                </div>
                <div>
                  <span>Used</span>
                  <b>{money(p.used)}</b>
                </div>
                <Badge tone={getStatusTone(p.status)}>{p.status}</Badge>

                {notAllocated && isOpen && (
                  <Button
                    onClick={async () => {
                      if (!window.confirm("Allocate monthly credit to all eligible employees?")) return;
                      try {
                        const res = await fetch(
                          `http://localhost:5000/api/v1/employee-credit/periods/${p.id}/allocate`,
                          { method: "POST" }
                        );
                        if (!res.ok) throw new Error("Allocate failed");
                        setPeriods(await fetchPeriodsFromDB());
                        setEmployees(await fetchEmployeesFromDB());
                      } catch (err) {
                        console.error(err);
                        alert("Failed to allocate credit");
                      }
                    }}
                  >
                    Allocate credit
                  </Button>
                )}

                {isOpen && (
                  <Button
                    variant="secondary"
                    onClick={async () => {
                      if (!window.confirm("Close this period? No more credit purchases will be allowed.")) return;
                      try {
                        const res = await fetch(
                          `http://localhost:5000/api/v1/employee-credit/periods/${p.id}/close`,
                          { method: "PATCH" }
                        );
                        if (!res.ok) throw new Error("Close failed");
                        setPeriods(await fetchPeriodsFromDB());
                      } catch (err) {
                        console.error(err);
                        alert("Failed to close period");
                      }
                    }}
                  >
                    Close period
                  </Button>
                )}
              </div>
            );
          })}
        </Card>
      )}

      {modal && (
        <EmployeeModal
          state={{ employees: employees }}
          close={() => setModal(false)}
          save={async (e) => {
            try {
              // 1. Backend API එකට අලුත් සේවකයා යැවීම
              const response = await fetch('http://localhost:5000/api/v1/employee-credit/employees', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  employee_number: e.id,
                  full_name: e.name,
                  position_id: e.position === "Manager" ? 1 : e.position === "Team Leader" ? 2 : e.position === "Technician" ? 3 : e.position === "Machine Operator" ? 4 : 5,
                  email: e.email
                })
              });

              if (response.ok) {
                // 2. දත්ත සාර්ථකව දැම්මා නම්, Table එක ආයේ ලෝඩ් කරන්න
                const updatedData = await fetchEmployeesFromDB();
                setEmployees(updatedData);
                setModal(false);
                alert("Employee created successfully!");
              } else {
                alert("Error creating employee");
              }
            } catch (error) {
              console.error(error);
              alert("Failed to create employee");
            }
          }}
        />
      )}
    </>
  );
}
import { useEffect, useState } from "react";
import {
  Badge,
  Button,
  Card,
  Field,  
  Icon,
  PageHeader,
} from "../../../components/common";
import { useDemo } from "../../../contexts/DemoStateContext";
import { money } from "../../../utils";

const API_BASE = "http://localhost:5000/api/v1/employee-credit";

export function LedgerPage() {
  const { notify } = useDemo();

  const [ledgerRows, setLedgerRows] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [positions, setPositions] = useState([]);
  const [periods, setPeriods] = useState([]); // CHANGED: added
  const [selectedPeriod, setSelectedPeriod] = useState("all");
  const [selectedEmployee, setSelectedEmployee] = useState("all");
  const [selectedPosition, setSelectedPosition] = useState("all");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const fetchEmployees = async () => {
      try {
        const res = await fetch(`${API_BASE}/ledger-employees`);
        if (!res.ok) throw new Error("Failed to load employees");
        const data = await res.json();
        setEmployees(Array.isArray(data) ? data : []);
      } catch (err) {
        console.error(err);
      }
    };

    const fetchPositions = async () => {
      try {
        const res = await fetch(`${API_BASE}/positions`);
        if (!res.ok) throw new Error("Failed to load positions");
        const data = await res.json();
        setPositions(Array.isArray(data) ? data : []);
      } catch (err) {
        console.error(err);
      }
    };

    // CHANGED: load periods from DB
    const fetchPeriods = async () => {
      try {
        const res = await fetch(`${API_BASE}/periods`);
        if (!res.ok) throw new Error("Failed to load periods");
        const data = await res.json();
        setPeriods(Array.isArray(data) ? data : []);
      } catch (err) {
        console.error(err);
      }
    };

    fetchEmployees();
    fetchPositions();
    fetchPeriods();
  }, []);

  useEffect(() => {
    const fetchLedger = async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({
          period: selectedPeriod,
          employee: selectedEmployee,
          position: selectedPosition,
        });

        const res = await fetch(`${API_BASE}/credit-ledger?${params.toString()}`);
        if (!res.ok) throw new Error("Failed to load credit ledger");
        const data = await res.json();
        setLedgerRows(Array.isArray(data) ? data : []);
      } catch (err) {
        console.error(err);
        setLedgerRows([]);
      } finally {
        setLoading(false);
      }
    };

    fetchLedger();
  }, [selectedPeriod, selectedEmployee, selectedPosition]);

  const filteredRows =
    selectedPosition === "all"
      ? ledgerRows
      : ledgerRows.filter(
          (x) =>
            String(x.position ?? "").trim().toLowerCase() ===
            selectedPosition.trim().toLowerCase()
        );

  const csvCell = (val) => `"${String(val ?? "").replace(/"/g, '""')}"`;

  const exportCsv = () => {
    const csv = [
      "Employee ID,Employee Name,Position,Date,Type,Sale,Debit,Credit,Balance",
      ...filteredRows.map((x) =>
        [
          csvCell(x.employee_id ?? ""),
          csvCell(x.employee_name ?? ""),
          csvCell(x.position ?? ""),
          csvCell(x.date ? String(x.date).slice(0, 10) : ""),
          csvCell(x.type ?? ""),
          csvCell(x.sale_reference ?? ""),
          csvCell(x.debit ?? 0),
          csvCell(x.credit_restoration ?? 0),
          csvCell(x.remaining_balance ?? 0),
        ].join(",")
      ),
    ].join("\n");

    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "credit-payroll-reconciliation.csv";
    a.click();
    URL.revokeObjectURL(url);
    notify("Payroll reconciliation CSV exported");
  };

  return (
    <>
      <PageHeader
        eyebrow="EXTERNAL RECONCILIATION"
        title="Credit transactions"
        description="Review allocation usage and export a ledger for external payroll reconciliation."
        actions={<Button onClick={exportCsv}>Export CSV</Button>}
      />
      <div className="rule-banner">
        <Icon name="credit" />
        <div>
          <b>Reconciliation only</b>
          <span>
            This export supports external review. MY TASTE does not calculate payroll or process
            salary deductions.
          </span>
        </div>
      </div>
      <Card>
        <div className="filter-bar">
          <Field label="Credit period">
            <select
              value={selectedPeriod}
              onChange={(e) => setSelectedPeriod(e.target.value)}
            >
              <option value="all">All periods</option>
              {/* CHANGED: periods from DB (value = period_id) */}
              {periods.map((p) => {
                const d = new Date(p.start);
                return (
                  <option key={p.id} value={p.id}>
                    {d.toLocaleString("default", { month: "long" })} {d.getFullYear()}
                  </option>
                );
              })}
            </select>
          </Field>
          <Field label="Employee">
            <select
              value={selectedEmployee}
              onChange={(e) => setSelectedEmployee(e.target.value)}
            >
              <option value="all">All employees</option>
              {employees.map((e) => (
                <option key={e.employee_number} value={e.employee_number}>
                  {e.full_name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Position">
            <select
              value={selectedPosition}
              onChange={(e) => setSelectedPosition(e.target.value)}
            >
              <option value="all">All positions</option>
              {positions.map((p) => (
                <option key={p.id ?? p.name} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Employee</th>
                <th>Date</th>
                <th>Type</th>
                <th>Sale reference</th>
                <th>Debit</th>
                <th>Credit restoration</th>
                <th>Remaining balance</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7}>Loading...</td>
                </tr>
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={7}>No ledger records found.</td>
                </tr>
              ) : (
                filteredRows.map((x, idx) => (
                  <tr key={x.ledger_id ?? `${x.employee_id}-${idx}`}>
                    <td>
                      <b>{x.employee_name}</b>
                      <small>
                        {x.employee_id} · {x.position}
                      </small>
                    </td>
                    <td>{x.date ? String(x.date).slice(0, 10) : "—"}</td>
                    <td>
                      <Badge>{x.type}</Badge>
                    </td>
                    <td>{x.sale_reference || "—"}</td>
                    <td>{Number(x.debit) > 0 ? money(Number(x.debit)) : "—"}</td>
                    <td>
                      {Number(x.credit_restoration) > 0
                        ? money(Number(x.credit_restoration))
                        : "—"}
                    </td>
                    <td>
                      <b>{money(Number(x.remaining_balance ?? 0))}</b>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Badge,
  Button,
  Card,
  Empty,
  Field,
  Icon,
  Modal,
  PageHeader,
  StatCard,
} from "../../../components/common";
import { useDemo } from "../../../contexts/DemoStateContext";
import { money } from "../../../utils";

const API_BASE =
  import.meta.env.VITE_API_URL || "http://localhost:5000/api/v1";

const LOCATION_ID_MAP = {
  "Central Warehouse": 1,
  "Main Bakery": 2,
  "Main Bakery & Outlet": 2,
  "Restaurant Outlet 1": 3,
  "Araliya Canteen": 4,
  "Araliya Factory Canteen": 4,
  "Restaurant Outlet 2": 5,
  "Downtown Restaurant": 3,
  "Riverside Restaurant": 5,
};

const SHIFTS_STORAGE_KEY = "mytaste_pos_shifts_v1";

function readStoredShifts() {
  try {
    const raw = localStorage.getItem(SHIFTS_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function getDayBoundsMs(dateInput = new Date()) {
  const d = new Date(dateInput);
  const startMs = new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate(),
    0,
    0,
    0,
    0
  ).getTime();
  const endMs = new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate(),
    23,
    59,
    59,
    999
  ).getTime();
  return { startMs, endMs };
}

function parseSaleTimestampMs(row) {
  const raw =
    row.sale_time ?? row.saleTime ?? row.created_at ?? row.createdAt ?? row.date;
  if (!raw) return null;
  if (typeof raw === "number") return raw;
  const parsed = new Date(raw).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

function calculateThreeMethodTotals(saleRows) {
  let cashTotal = 0;
  let cardTotal = 0;
  let creditTotal = 0;
  let txCount = 0;
  const seenSaleIds = new Set();

  for (const row of saleRows) {
    const status = String(
      row.sale_status || row.saleStatus || row.status || ""
    ).toUpperCase();
    if (status === "VOIDED" || status === "CANCELLED") continue;

    const saleIdKey = row.sale_id ?? row.id ?? row.receipt_number;
    if (saleIdKey != null) {
      seenSaleIds.add(saleIdKey);
    } else {
      txCount += 1;
    }

    const rowTotal = Number(
      row.payment_amount ??
        row.total_amount ??
        row.totalAmount ??
        row.total ??
        row.amount ??
        0
    );
    const payments = Array.isArray(row.payments)
      ? row.payments
      : Array.isArray(row.sale_payments)
      ? row.sale_payments
      : [];

    if (payments.length > 0) {
      for (const pay of payments) {
        const method = String(
          pay.payment_method || pay.paymentMethod || pay.method || ""
        ).toUpperCase();
        const amt = Number(pay.amount ?? pay.paid_amount ?? 0);
        if (method.includes("CASH")) cashTotal += amt;
        else if (method.includes("CARD")) cardTotal += amt;
        else if (method.includes("CREDIT")) creditTotal += amt;
        else cashTotal += amt;
      }
    } else {
      const method = String(
        row.payment_method || row.paymentMethod || row.payment || "CASH"
      ).toUpperCase();
      if (method.includes("CARD")) cardTotal += rowTotal;
      else if (method.includes("CREDIT")) creditTotal += rowTotal;
      else cashTotal += rowTotal;
    }
  }

  const allThreeMethodsTotal = cashTotal + cardTotal + creditTotal;

  return {
    cashTotal,
    cardTotal,
    creditTotal,
    allThreeMethodsTotal,
    txCount: seenSaleIds.size > 0 ? seenSaleIds.size : txCount,
  };
}

export function ShiftsPage() {
  const { state, location, role, notify } = useDemo();

  const locationId = LOCATION_ID_MAP[location] || 1;
  const cashierLabel = role === "Cashier" ? "Kavindi Silva" : role;

  const [shifts, setShifts] = useState(readStoredShifts);
  const [dbSales, setDbSales] = useState([]);
  const [syncing, setSyncing] = useState(false);

  const [openModalVisible, setOpenModalVisible] = useState(false);
  const [closeModalVisible, setCloseModalVisible] = useState(false);
  const [selectedShift, setSelectedShift] = useState(null);

  const [openNote, setOpenNote] = useState("");
  const [closingAmountInput, setClosingAmountInput] = useState("");
  const [closeNote, setCloseNote] = useState("");
  const [verifiedClose, setVerifiedClose] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(SHIFTS_STORAGE_KEY, JSON.stringify(shifts));
      window.dispatchEvent(new Event("mytaste-shifts-updated"));
    } catch {
      // Ignore storage errors
    }
  }, [shifts]);

  const activeShift = useMemo(
    () =>
      shifts.find(
        (s) => s.status === "OPEN" && s.locationId === locationId
      ) || null,
    [shifts, locationId]
  );

  const closedShifts = useMemo(
    () =>
      shifts.filter(
        (s) => s.status === "CLOSED" && s.locationId === locationId
      ),
    [shifts, locationId]
  );

  const fetchSalesFromDb = useCallback(async () => {
    setSyncing(true);
    try {
      const res = await fetch(
        `${API_BASE}/pos-sales/shifts/sales?locationId=${locationId}`
      );
      if (!res.ok) {
        setDbSales([]);
        return;
      }
      const data = await res.json();
      const rows = Array.isArray(data.rows)
        ? data.rows
        : Array.isArray(data)
        ? data
        : data.sales || data.data || [];
      setDbSales(rows);
    } catch {
      setDbSales([]);
    } finally {
      setSyncing(false);
    }
  }, [locationId]);

  useEffect(() => {
    fetchSalesFromDb();
  }, [fetchSalesFromDb]);

  const allBranchSales = useMemo(() => {
    const contextRows = (Array.isArray(state?.sales) ? state.sales : [])
      .filter((s) => {
        if (!s.location) return true;
        return (
          s.location === location ||
          LOCATION_ID_MAP[s.location] === locationId
        );
      })
      .map((s) => ({
        id: s.id,
        receipt_number: s.id,
        sale_time: s.date || s.sale_time || new Date().toISOString(),
        total_amount: Number(s.total ?? s.total_amount ?? 0),
        payment_method: s.payment || s.payment_method || "Cash",
        sale_status: String(s.status || "COMPLETED").toUpperCase(),
      }));

    if (dbSales.length > 0) {
      return dbSales;
    }

    return contextRows;
  }, [dbSales, state?.sales, location, locationId]);

  const targetDayReference = activeShift?.openedAt || new Date().toISOString();
  const { startMs: dayStartMs, endMs: dayEndMs } =
    getDayBoundsMs(targetDayReference);

  const dayFilteredSales = useMemo(() => {
    return allBranchSales.filter((row) => {
      const status = String(
        row.sale_status || row.saleStatus || row.status || ""
      ).toUpperCase();
      if (status === "VOIDED" || status === "CANCELLED") return false;

      const rowMs = parseSaleTimestampMs(row);
      if (rowMs === null) return true;
      return rowMs >= dayStartMs && rowMs <= dayEndMs;
    });
  }, [allBranchSales, dayStartMs, dayEndMs]);

  const dayTotals = useMemo(
    () => calculateThreeMethodTotals(dayFilteredSales),
    [dayFilteredSales]
  );

  const nextStartInfo = useMemo(() => {
    const latestClosed = closedShifts[0] || null;
    if (latestClosed) {
      const carriedClosingTotal = Number(
        latestClosed.closingTotal ??
          latestClosed.countedCash ??
          latestClosed.expectedTotal ??
          0
      );
      return {
        startAmount: carriedClosingTotal,
        sourceLabel: `Carried from ${latestClosed.id} closing total`,
      };
    }

    return {
      startAmount: dayTotals.allThreeMethodsTotal,
      sourceLabel: "Calculated from today's payments",
    };
  }, [closedShifts, dayTotals.allThreeMethodsTotal]);

  const shiftClosingSummary = useMemo(() => {
    const totalPrice = dayTotals.allThreeMethodsTotal;
    return {
      openingAmount: activeShift
        ? Number(activeShift.openingFloat || 0)
        : nextStartInfo.startAmount,
      cashTotal: dayTotals.cashTotal,
      cardTotal: dayTotals.cardTotal,
      creditTotal: dayTotals.creditTotal,
      totalPrice,
      txCount: dayTotals.txCount,
      autoCloseTotal: totalPrice,
    };
  }, [activeShift, dayTotals, nextStartInfo.startAmount]);

  useEffect(() => {
    if (closeModalVisible) {
      setClosingAmountInput(String(shiftClosingSummary.autoCloseTotal));
    }
  }, [closeModalVisible, shiftClosingSummary.autoCloseTotal]);

  const openCloseModal = () => {
    setClosingAmountInput(String(shiftClosingSummary.autoCloseTotal));
    setCloseNote("");
    setVerifiedClose(false);
    setCloseModalVisible(true);
  };

  const openShiftSubmit = (e) => {
    e.preventDefault();
    if (activeShift) {
      return notify("An active shift is already open for this branch");
    }

    const startVal = Number(nextStartInfo.startAmount || 0);

    const created = {
      id: `SHF-${Date.now().toString().slice(-6)}`,
      location,
      locationId,
      cashier: cashierLabel,
      openedAt: new Date().toISOString(),
      closedAt: null,
      openingFloat: startVal,
      floatSource: nextStartInfo.sourceLabel,
      expectedTotal: startVal,
      closingTotal: null,
      countedCash: null,
      variance: 0,
      cashSales: 0,
      cardSales: 0,
      creditSales: 0,
      totalSales: 0,
      txCount: 0,
      openNote: openNote.trim(),
      closeNote: "",
      status: "OPEN",
    };

    setShifts((prev) => [created, ...prev]);
    setOpenNote("");
    setOpenModalVisible(false);
    fetchSalesFromDb();
    notify(`Shift started with opening balance ${money(startVal)}`);
  };

  const closeShiftSubmit = (e) => {
    e.preventDefault();
    if (!activeShift) return;

    const finalClosingTotal =
      closingAmountInput === "" || Number.isNaN(Number(closingAmountInput))
        ? shiftClosingSummary.autoCloseTotal
        : Number(closingAmountInput);

    if (finalClosingTotal < 0) {
      return notify("Closing total cannot be negative");
    }

    if (!verifiedClose) {
      return notify("Confirm the closing total before closing the shift");
    }

    const computedClosingTotal = shiftClosingSummary.autoCloseTotal;
    const variance = finalClosingTotal - computedClosingTotal;

    setShifts((prev) =>
      prev.map((s) =>
        s.id === activeShift.id
          ? {
              ...s,
              status: "CLOSED",
              closedAt: new Date().toISOString(),
              expectedTotal: computedClosingTotal,
              closingTotal: finalClosingTotal,
              countedCash: finalClosingTotal,
              variance,
              cashSales: shiftClosingSummary.cashTotal,
              cardSales: shiftClosingSummary.cardTotal,
              creditSales: shiftClosingSummary.creditTotal,
              totalSales: shiftClosingSummary.totalPrice,
              txCount: shiftClosingSummary.txCount,
              closeNote: closeNote.trim(),
            }
          : s
      )
    );

    setClosingAmountInput("");
    setCloseNote("");
    setVerifiedClose(false);
    setCloseModalVisible(false);
    notify(`Shift closed with total ${money(finalClosingTotal)}`);
  };

  const resetShiftHistory = () => {
    localStorage.removeItem(SHIFTS_STORAGE_KEY);
    setShifts([]);
    window.dispatchEvent(new Event("mytaste-shifts-updated"));
    notify("Shift history cleared");
  };

  const effectiveCloseVal =
    closingAmountInput !== "" && !Number.isNaN(Number(closingAmountInput))
      ? Number(closingAmountInput)
      : shiftClosingSummary.autoCloseTotal;

  const liveVariance = effectiveCloseVal - shiftClosingSummary.autoCloseTotal;

  const getVarianceBadgeTone = (variance) => {
    if (variance === null || variance === undefined || variance === 0) return "blue";
    return variance < 0 ? "red" : "orange";
  };

  const formatVarianceText = (variance) => {
    if (variance === null || variance === undefined) return "—";
    if (variance === 0) return "Exact (Rs. 0)";
    return variance < 0
      ? `Short (${money(Math.abs(variance))})`
      : `Excess (${money(variance)})`;
  };

  const latestClosed = closedShifts[0] || null;

  const headerBtnStyle = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "6px",
    whiteSpace: "nowrap",
    margin: 0,
    flexShrink: 0,
    height: "36px",
  };

  return (
    <>
      <PageHeader
        eyebrow={`CASHIER SHIFTS · ${location.toUpperCase()}`}
        title="Cashier shifts"
        description="Auto-calculates daily payments on shift close and carries the closing total into the next shift."
        actions={
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
              flexWrap: "nowrap",
            }}
          >
            <Button
              variant="secondary"
              style={headerBtnStyle}
              onClick={fetchSalesFromDb}
            >
              <Icon name="report" />
              <span>{syncing ? "Refreshing..." : "Refresh"}</span>
            </Button>
            {shifts.length > 0 && (
              <Button
                variant="secondary"
                style={headerBtnStyle}
                onClick={resetShiftHistory}
              >
                <span>Reset history</span>
              </Button>
            )}
            {activeShift ? (
              <Button style={headerBtnStyle} onClick={openCloseModal}>
                <span>Close shift</span>
              </Button>
            ) : (
              <Button
                style={headerBtnStyle}
                onClick={() => setOpenModalVisible(true)}
              >
                <Icon name="plus" />
                <span>Open shift</span>
              </Button>
            )}
          </div>
        }
      />

      <div className="stats four">
        <StatCard
          label="Shift status"
          value={activeShift ? "Open" : "Closed"}
          detail={
            activeShift
              ? `Opened ${new Date(activeShift.openedAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}`
              : "No active shift"
          }
          icon="credit"
          tone={activeShift ? "green" : "orange"}
        />
        <StatCard
          label="Opening balance"
          value={
            money(
              activeShift
                ? activeShift.openingFloat
                : nextStartInfo.startAmount
            )
          }
          detail={
            activeShift
              ? activeShift.floatSource || activeShift.id
              : nextStartInfo.sourceLabel
          }
          icon="file"
          tone="blue"
        />
        <StatCard
          label="Daily total"
          value={money(shiftClosingSummary.autoCloseTotal)}
          detail={`${shiftClosingSummary.txCount} completed sales today`}
          icon="report"
          tone="red"
        />
        <StatCard
          label="Last variance"
          value={latestClosed ? money(latestClosed.variance) : money(0)}
          detail={
            latestClosed
              ? formatVarianceText(latestClosed.variance)
              : "No closed shifts yet"
          }
          icon="check"
          tone={getVarianceBadgeTone(latestClosed?.variance ?? 0)}
        />
      </div>

      <Card
        title="Daily payment summary"
        subtitle={`${location} · Total collected today: ${money(
          shiftClosingSummary.autoCloseTotal
        )}`}
        action={
          activeShift ? (
            <Badge tone="green">Open</Badge>
          ) : (
            <Badge tone="orange">Closed</Badge>
          )
        }
      >
        <div className="card-body">
          <div className="stats four">
            <StatCard
              label="Cash"
              value={money(shiftClosingSummary.cashTotal)}
              detail="Cash collected today"
              icon="file"
              tone="green"
            />
            <StatCard
              label="External card"
              value={money(shiftClosingSummary.cardTotal)}
              detail="Card terminal payments"
              icon="credit"
              tone="blue"
            />
            <StatCard
              label="Employee credit"
              value={money(shiftClosingSummary.creditTotal)}
              detail="Staff credit sales"
              icon="users"
              tone="orange"
            />
            <StatCard
              label="Total collected"
              value={money(shiftClosingSummary.autoCloseTotal)}
              detail="Carries forward on close"
              icon="report"
              tone="red"
            />
          </div>
        </div>
      </Card>

      <Card
        title="Shift closing history"
        subtitle={`${closedShifts.length} closed shifts recorded for ${location}`}
      >
        {closedShifts.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Shift</th>
                  <th>Opened – Closed</th>
                  <th>Opening Balance</th>
                  <th>Daily Total</th>
                  <th>Closing Total</th>
                  <th>Variance</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {closedShifts.map((shift) => (
                  <tr key={shift.id}>
                    <td>
                      <b>{shift.id}</b>
                      <small>{shift.cashier}</small>
                    </td>
                    <td>
                      {new Date(shift.openedAt).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}{" "}
                      –{" "}
                      {shift.closedAt
                        ? new Date(shift.closedAt).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })
                        : "—"}
                      <small>
                        {new Date(shift.openedAt).toLocaleDateString("en-LK")}
                      </small>
                    </td>
                    <td>{money(shift.openingFloat)}</td>
                    <td>{money(shift.expectedTotal ?? shift.totalSales)}</td>
                    <td>
                      {money(
                        shift.closingTotal ??
                          shift.countedCash ??
                          shift.totalSales
                      )}
                    </td>
                    <td>
                      <Badge tone={getVarianceBadgeTone(shift.variance)}>
                        {formatVarianceText(shift.variance)}
                      </Badge>
                    </td>
                    <td>
                      <Badge tone="blue">Closed</Badge>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="table-action"
                        onClick={() => setSelectedShift(shift)}
                      >
                        View summary
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            title="No closed shifts yet"
            detail="Closed shifts for this branch will appear here."
          />
        )}
      </Card>

      {openModalVisible && (
        <Modal
          title="Open cashier shift"
          description="Starts automatically with the previous closed shift's total."
          onClose={() => setOpenModalVisible(false)}
        >
          <form onSubmit={openShiftSubmit}>
            <div className="rule-banner">
              <div>
                <strong>
                  Opening balance: {money(nextStartInfo.startAmount)}
                </strong>
                <p>{nextStartInfo.sourceLabel}</p>
              </div>
            </div>
            <div className="form-grid">
              <Field label="Opening balance (LKR)">
                <input
                  type="text"
                  value={money(nextStartInfo.startAmount)}
                  readOnly
                />
              </Field>
              <Field label="Branch location">
                <input type="text" value={location} readOnly />
              </Field>
            </div>
            <Field label="Notes">
              <textarea
                value={openNote}
                onChange={(e) => setOpenNote(e.target.value)}
                placeholder="Optional opening notes..."
              />
            </Field>
            <div className="modal-actions">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setOpenModalVisible(false)}
              >
                Cancel
              </Button>
              <Button type="submit">Open shift</Button>
            </div>
          </form>
        </Modal>
      )}

      {closeModalVisible && activeShift && (
        <Modal
          title="Close cashier shift"
          description="Auto-calculated from today's payments; carries forward to the next shift."
          onClose={() => setCloseModalVisible(false)}
        >
          <form onSubmit={closeShiftSubmit}>
            <div className="rule-banner">
              <div>
                <strong>
                  Daily total: {money(shiftClosingSummary.autoCloseTotal)}
                </strong>
                <p>
                  Cash {money(shiftClosingSummary.cashTotal)} + Card{" "}
                  {money(shiftClosingSummary.cardTotal)} + Credit{" "}
                  {money(shiftClosingSummary.creditTotal)}
                </p>
              </div>
            </div>

            <div className="form-grid">
              <Field label="Closing total (LKR)">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={closingAmountInput}
                  onChange={(e) => setClosingAmountInput(e.target.value)}
                />
              </Field>
              <Field label="Variance">
                <input
                  type="text"
                  value={formatVarianceText(liveVariance)}
                  readOnly
                />
              </Field>
            </div>

            <Field label="Closing notes">
              <textarea
                value={closeNote}
                onChange={(e) => setCloseNote(e.target.value)}
                placeholder="Optional closing notes..."
              />
            </Field>

            <div className="confirm-summary">
              <label className="confirm-check">
                <input
                  type="checkbox"
                  checked={verifiedClose}
                  onChange={(e) => setVerifiedClose(e.target.checked)}
                />
                <span>
                  I confirm today's shift totals are verified for closing.
                </span>
              </label>
            </div>

            <div className="modal-actions">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setCloseModalVisible(false)}
              >
                Cancel
              </Button>
              <Button type="submit">Close shift</Button>
            </div>
          </form>
        </Modal>
      )}

      {selectedShift && (
        <Modal
          title={`Shift summary · ${selectedShift.id}`}
          description={`${selectedShift.location} · ${selectedShift.cashier}`}
          onClose={() => setSelectedShift(null)}
        >
          <div className="form-grid">
            <Field label="Opening balance">
              <input
                type="text"
                value={money(selectedShift.openingFloat)}
                readOnly
              />
            </Field>
            <Field label="Cash">
              <input
                type="text"
                value={money(selectedShift.cashSales)}
                readOnly
              />
            </Field>
            <Field label="External card">
              <input
                type="text"
                value={money(selectedShift.cardSales)}
                readOnly
              />
            </Field>
            <Field label="Employee credit">
              <input
                type="text"
                value={money(selectedShift.creditSales)}
                readOnly
              />
            </Field>
            <Field label="Daily total">
              <input
                type="text"
                value={money(selectedShift.expectedTotal ?? selectedShift.totalSales)}
                readOnly
              />
            </Field>
            <Field label="Closing total">
              <input
                type="text"
                value={money(
                  selectedShift.closingTotal ??
                    selectedShift.countedCash ??
                    selectedShift.totalSales
                )}
                readOnly
              />
            </Field>
          </div>
          <div className="modal-actions">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setSelectedShift(null)}
            >
              Close
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
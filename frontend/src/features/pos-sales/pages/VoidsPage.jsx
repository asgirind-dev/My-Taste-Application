import { useEffect, useState, useCallback } from "react";
import {
  Badge,
  Button,
  Card,
  Field,
  Icon,
  Modal,
  ModalActions,
  PageHeader,
} from "../../../components/common";
import { useDemo } from "../../../contexts/DemoStateContext";
import { money } from "../../../utils";

const API_BASE =
  import.meta.env?.VITE_API_URL || "http://localhost:5000/api/v1";

const DEFAULT_NOTES =
  "Customer reported the billing error immediately after payment.";

export function VoidsPage() {
  const { role, notify } = useDemo();
  const [voids, setVoids] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [decidingId, setDecidingId] = useState(null);

  const [modal, setModal] = useState(false);
  const [saleId, setSaleId] = useState("");
  const [reason, setReason] = useState("Duplicate billing");
  const [notes, setNotes] = useState(DEFAULT_NOTES);
  const [goodsAvailableForResale, setGoodsAvailableForResale] = useState(false);

  const loadVoids = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch(`${API_BASE}/pos-sales/voids`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to load void requests");
      }
      setVoids(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error("loadVoids error:", err);
      notify(err.message || "Could not load void requests from server");
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadVoids();
  }, [loadVoids]);

  const openModal = () => {
    const latestSaleId = voids[0]?.sale_id ? String(voids[0].sale_id) : "";
    setSaleId(latestSaleId);
    setReason("Duplicate billing");
    setNotes(DEFAULT_NOTES);
    setGoodsAvailableForResale(false);
    setModal(true);
  };

  const submit = async () => {
    const numericSaleId = Number(saleId);
    if (!Number.isInteger(numericSaleId) || numericSaleId <= 0) {
      return notify("Please enter a valid numeric Sale ID");
    }

    const cleanNotes = notes.trim();
    const fullReason = cleanNotes ? `${reason} - ${cleanNotes}` : reason;

    try {
      setSubmitting(true);
      const res = await fetch(`${API_BASE}/pos-sales/voids`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          saleId: numericSaleId,
          requestedBy: 3,
          voidReason: fullReason,
          goodsAvailableForResale,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to submit void request");
      }

      setModal(false);
      await loadVoids();
      notify(`Void request submitted for Sale #${numericSaleId}`);
    } catch (err) {
      console.error("submit void error:", err);
      notify(err.message || "Error submitting void request");
    } finally {
      setSubmitting(false);
    }
  };

  const decide = async (v, approved) => {
    const currentStatus = String(v.status || "").toUpperCase();
    if (currentStatus !== "PENDING") return;

    try {
      setDecidingId(v.void_id);
      const res = await fetch(
        `${API_BASE}/pos-sales/voids/${v.void_id}/decision`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            approved,
            reviewedBy: 1,
            rejectionReason: approved
              ? null
              : "Rejected by branch manager after review",
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to update void decision");
      }

      await loadVoids();
      notify(
        approved
          ? "Void approved; sale marked VOIDED and stock updated if resaleable"
          : "Void request rejected"
      );
    } catch (err) {
      console.error("decide void error:", err);
      notify(err.message || "Error reviewing void request");
    } finally {
      setDecidingId(null);
    }
  };

  const isManagerView = role !== "Cashier";

  return (
    <>
      <PageHeader
        eyebrow="BILLING CONTROL"
        title="Void requests & approvals"
        description={
          role === "Cashier"
            ? "Request a manager review for eligible billing errors."
            : "Review billing errors while preserving the original transaction history."
        }
        actions={
          role === "Cashier" ? (
            <Button onClick={openModal}>
              <Icon name="plus" /> Request void
            </Button>
          ) : undefined
        }
      />

      <div className="rule-banner">
        <Icon name="file" />
        <div>
          <b>Original sales are never deleted</b>
          <span>
            Credit reversals post separately. Cash/card corrections remain manual,
            and stock returns require physical saleability verification.
          </span>
        </div>
      </div>

      <Card title={role === "Cashier" ? "My void requests" : "Manager approval queue"}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Request</th>
                <th>Receipt</th>
                <th>Cashier</th>
                <th>Sale amount</th>
                <th>Reason</th>
                <th>Status</th>
                <th>Decision</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7}>Loading void requests from database...</td>
                </tr>
              ) : voids.length === 0 ? (
                <tr>
                  <td colSpan={7}>No void requests found.</td>
                </tr>
              ) : (
                voids.map((v) => {
                  const statusUpper = String(v.status || "").toUpperCase();
                  const isBusy = decidingId === v.void_id;
                  const saleAmount = Number(v.total_amount ?? 0);

                  return (
                    <tr key={v.void_id}>
                      <td>
                        <b>VOID-{String(v.void_id).padStart(3, "0")}</b>
                        <small>Sale #{v.sale_id}</small>
                      </td>
                      <td>
                        {v.receipt_number || `SALE-${v.sale_id}`}
                        <small>{v.sale_status || "COMPLETED"}</small>
                      </td>
                      <td>Cashier #{v.requested_by}</td>
                      <td>{money(saleAmount)}</td>
                      <td>
                        {v.void_reason}
                        {v.rejection_reason ? (
                          <small>Rejected: {v.rejection_reason}</small>
                        ) : (
                          <small>
                            Resaleable stock:{" "}
                            {v.goods_available_for_resale ? "Yes" : "No"}
                          </small>
                        )}
                      </td>
                      <td>
                        <Badge status={v.status}>{v.status}</Badge>
                      </td>
                      <td>
                        {isManagerView && statusUpper === "PENDING" ? (
                          <div className="row-actions">
                            <button
                              disabled={isBusy}
                              onClick={() => decide(v, false)}
                            >
                              {isBusy ? "Saving..." : "Reject"}
                            </button>
                            <button
                              disabled={isBusy}
                              onClick={() => decide(v, true)}
                            >
                              {isBusy ? "Saving..." : "Approve"}
                            </button>
                          </div>
                        ) : (
                          <span className="muted">
                            {statusUpper === "APPROVED" ||
                            statusUpper === "EXECUTED"
                              ? v.stock_restored
                                ? "Approved & stock restored"
                                : "Approved"
                              : statusUpper === "REJECTED"
                              ? "Rejected"
                              : "Awaiting manager"}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {modal && (
        <Modal
          title="Request a billing-error void"
          description="Only duplicate or incorrect customer billing is eligible."
          onClose={() => !submitting && setModal(false)}
        >
          <Field label="Sale ID">
            <input
              type="number"
              min="1"
              placeholder="Enter Sale ID (e.g. 207)"
              value={saleId}
              onChange={(e) => setSaleId(e.target.value)}
            />
          </Field>

          <Field label="Reason">
            <select value={reason} onChange={(e) => setReason(e.target.value)}>
              <option>Duplicate billing</option>
              <option>Incorrect order/customer billing</option>
            </select>
          </Field>

          <Field label="Goods available for resale (restores stock on approval)">
            <select
              value={goodsAvailableForResale ? "true" : "false"}
              onChange={(e) =>
                setGoodsAvailableForResale(e.target.value === "true")
              }
            >
              <option value="false">No — do not restore stock</option>
              <option value="true">Yes — restore items to stock_balances</option>
            </select>
          </Field>

          <Field label="Explanatory notes">
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>

          <ModalActions
            close={() => setModal(false)}
            submit={submitting ? undefined : submit}
            disabled={submitting}
            label={submitting ? "Submitting..." : "Submit for approval"}
          />
        </Modal>
      )}
    </>
  );
}
import { getShiftDaySummary } from "../services/shift.service.js";

export async function getDayShiftSummary(req, res) {
  try {
    const locationId = Number(req.query.locationId) || 1;
    const date = req.query.date ? String(req.query.date) : null;

    const summary = await getShiftDaySummary({ locationId, date });
    res.json(summary);
  } catch (err) {
    console.error("getDayShiftSummary error:", err);
    res.status(500).json({ error: "Failed to load shift payment summary" });
  }
}
import { getPosOverview } from "../services/overview.service.js";

export async function getOverviewData(req, res) {
  try {
    const locationId = Number(req.query.locationId) || 1;
    const date = req.query.date ? String(req.query.date) : null;

    const data = await getPosOverview({ locationId, date });
    res.json(data);
  } catch (err) {
    console.error("getOverviewData error:", err);
    res.status(500).json({ error: "Failed to load POS overview data" });
  }
}
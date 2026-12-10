import {
  getVoidRequests,
  requestSaleVoid,
  reviewSaleVoid,
} from "../services/void.service.js";

export async function listVoids(req, res) {
  try {
    const voids = await getVoidRequests(req.query.status);
    res.json(voids);
  } catch (err) {
    console.error("listVoids error:", err);
    res.status(500).json({ error: "Failed to load void requests" });
  }
}

export async function createVoid(req, res) {
  try {
    const { saleId, requestedBy, voidReason, goodsAvailableForResale } = req.body;
    const created = await requestSaleVoid({
      saleId: Number(saleId),
      requestedBy: Number(requestedBy) || 3,
      voidReason,
      goodsAvailableForResale: Boolean(goodsAvailableForResale),
    });

    res.status(201).json({
      message: "Void request submitted",
      voidRequest: created,
    });
  } catch (err) {
    console.error("createVoid error:", err);
    res.status(err.statusCode || 400).json({
      error: err.message || "Failed to submit void request",
    });
  }
}

export async function decideVoid(req, res) {
  try {
    const voidId = Number(req.params.voidId);
    const { approved, reviewedBy, rejectionReason } = req.body;

    const updated = await reviewSaleVoid({
      voidId,
      approved: Boolean(approved),
      reviewedBy: Number(reviewedBy) || 1,
      rejectionReason,
    });

    res.json({
      message: approved ? "Void approved" : "Void rejected",
      voidRequest: updated,
    });
  } catch (err) {
    console.error("decideVoid error:", err);
    res.status(err.statusCode || 400).json({
      error: err.message || "Failed to review void request",
    });
  }
}
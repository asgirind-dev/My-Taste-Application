import { getPosProducts, createPosSale } from "../services/pos.service.js";

export async function listProducts(req, res) {
  try {
    const locationId = Number(req.query.locationId) || 1;
    const products = await getPosProducts(locationId);
    res.json(products);
  } catch (err) {
    console.error("listProducts error:", err);
    res.status(500).json({ error: "Failed to load POS products" });
  }
}

export async function completeSale(req, res) {
  try {
    const { locationId, cashierId, paymentMethod, items } = req.body;
    const sale = await createPosSale({
      locationId: Number(locationId) || 1,
      cashierId: Number(cashierId) || 3,
      paymentMethod,
      items,
    });

    res.status(201).json({
      message: "Sale committed successfully",
      sale,
    });
  } catch (err) {
    console.error("completeSale error:", err);
    res.status(err.statusCode || 400).json({
      error: err.message || "Sale transaction failed",
    });
  }
}
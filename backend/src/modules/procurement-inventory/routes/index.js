import { Router } from "express";
import supplierRoutes from "./supplierRoutes.js";
import itemRoutes from "./itemRoutes.js";
import supplierItemRoutes from "./supplierItemRoutes.js";
import purchaseRoutes from "./purchaseRoutes.js";
import goodsReceiptRoutes from "./goodsReceiptRoutes.js";
import inventoryRoutes from "./inventoryRoutes.js";

const router = Router();

// Module health check
router.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    module: "M01 - Procurement & Central Inventory Management",
    message: "Procurement & Inventory API is running",
  });
});

router.use(supplierRoutes);
router.use(itemRoutes);
router.use(supplierItemRoutes);
router.use("/purchases", purchaseRoutes);
router.use("/goods-receipts", goodsReceiptRoutes);
router.use("/inventory", inventoryRoutes);

export default router;

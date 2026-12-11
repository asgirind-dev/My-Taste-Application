import { Router } from "express";
import supplierRoutes from "./supplierRoutes.js";
import itemRoutes from "./itemRoutes.js";
import supplierItemRoutes from "./supplierItemRoutes.js";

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

export default router;

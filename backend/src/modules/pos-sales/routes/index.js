import { Router } from "express";
import posRoutes from "./pos.routes.js";
import shiftRoutes from "./shift.routes.js";
import overviewRoutes from "./overview.routes.js";

const router = Router();

router.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    module: "M05 - Multi-Branch POS & Sales Management",
    message: "POS & Sales API is running",
  });
});

router.use("/", posRoutes);
router.use("/shifts", shiftRoutes);
router.use("/overview", overviewRoutes);

export default router;
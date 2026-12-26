import { Router } from "express";
import { verifyToken } from "../../../middleware/auth.js";
import { requirePurchaseAccess } from "../controllers/purchaseController.js";
import { receiptSchema } from "../repositories/purchaseRepository.js";
import * as controller from "../controllers/goodsReceiptController.js";

const router = Router();
router.use(verifyToken, requirePurchaseAccess);
router.use(async (_req, res, next) => {
  const schema = await receiptSchema();
  if (!schema.rejections || !schema.confirmations) {
    return res.status(503).json({ success: false, code: "GRN_SCHEMA_REQUIRED",
      message: "Goods receiving requires the M01 database migration." });
  }
  next();
});
router.get("/", controller.list);
router.get("/stats", controller.stats);
router.get("/purchases", controller.orders);
router.get("/purchases/:id/history", controller.history);
router.get("/purchases/:id", controller.order);
router.post("/confirm", controller.confirm);
router.get("/:id", controller.detail);
export default router;

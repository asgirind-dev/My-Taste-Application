import { Router } from "express";
import { verifyToken } from "../../../middleware/auth.js";
import * as controller from "../controllers/purchaseController.js";

const router = Router();

router.use(verifyToken, controller.requirePurchaseAccess);
router.get("/", controller.list);
router.get("/stats", controller.stats);
router.get("/options", controller.options);
router.get("/suppliers/:id/items", controller.eligibleItems);
router.get("/:id", controller.detail);
router.post("/", controller.create);
router.put("/:id", controller.edit);
router.patch("/:id/order", controller.order);
router.patch("/:id/cancel", controller.cancel);

export default router;

import { Router } from "express";
import { verifyToken } from "../../../middleware/auth.js";
import { movements, movement, movementSummary, items, item, options, overview, requireInventoryAccess } from "../controllers/inventoryController.js";

const router = Router();
router.get("/overview", verifyToken, requireInventoryAccess, overview);
router.get("/options", verifyToken, requireInventoryAccess, options);
router.get("/items", verifyToken, requireInventoryAccess, items);
router.get("/items/:id", verifyToken, requireInventoryAccess, item);
router.get("/movements", verifyToken, requireInventoryAccess, movements);
router.get("/movements/summary", verifyToken, requireInventoryAccess, movementSummary);
router.get("/movements/:id", verifyToken, requireInventoryAccess, movement);
export default router;

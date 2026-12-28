import { Router } from "express";
import { verifyToken } from "../../../middleware/auth.js";
import { items, item, options, overview, requireInventoryAccess } from "../controllers/inventoryController.js";

const router = Router();
router.get("/overview", verifyToken, requireInventoryAccess, overview);
router.get("/options", verifyToken, requireInventoryAccess, options);
router.get("/items", verifyToken, requireInventoryAccess, items);
router.get("/items/:id", verifyToken, requireInventoryAccess, item);
export default router;

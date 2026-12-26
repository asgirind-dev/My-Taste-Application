import { Router } from "express";
import { requirePriceAccess, getItemSuppliers, getSupplierItems, updateSupplierItems } from "../controllers/supplierItemController.js";

const router = Router();

router.get("/suppliers/:id/items", getSupplierItems);
router.put("/suppliers/:id/items", requirePriceAccess, updateSupplierItems);
router.get("/items/:id/suppliers", getItemSuppliers);

export default router;

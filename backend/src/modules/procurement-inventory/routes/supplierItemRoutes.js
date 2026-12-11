import { Router } from "express";
import { getItemSuppliers, getSupplierItems, updateSupplierItems } from "../controllers/supplierItemController.js";

const router = Router();

router.get("/suppliers/:id/items", getSupplierItems);
router.put("/suppliers/:id/items", updateSupplierItems);
router.get("/items/:id/suppliers", getItemSuppliers);

export default router;

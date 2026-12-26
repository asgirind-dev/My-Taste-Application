import { requirePriceAccess } from "../controllers/supplierItemController.js";
import { Router } from "express";

import {
  getAllSuppliers,
  getSupplierById,
  addSupplier,
  editSupplier,
  deactivateSupplier,
  activateSupplier,
} from "../controllers/supplierController.js";

const router = Router();

// Supplier Management
router.get("/suppliers", getAllSuppliers);
router.post("/suppliers", requirePriceAccess, addSupplier);
router.get("/suppliers/:id", getSupplierById);
router.put("/suppliers/:id", requirePriceAccess, editSupplier);
router.patch("/suppliers/:id/deactivate", deactivateSupplier);
router.patch("/suppliers/:id/activate", activateSupplier);

export default router;

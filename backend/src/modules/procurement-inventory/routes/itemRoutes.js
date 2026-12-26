import { Router } from "express";
import {
  activateItem, addItem, deactivateItem, editItem, getAllCategories, getAllItems,
  getAllUnits, getItemById, getItemThresholds, updateItemThreshold,
} from "../controllers/itemController.js";

const router = Router();

router.get("/items", getAllItems);
router.post("/items", addItem);
router.get("/items/:id", getItemById);
router.put("/items/:id", editItem);
router.patch("/items/:id/activate", activateItem);
router.patch("/items/:id/deactivate", deactivateItem);
router.get("/categories", getAllCategories);
router.get("/units", getAllUnits);
router.get("/items/:id/thresholds", getItemThresholds);
router.put("/items/:id/thresholds/:locationId", updateItemThreshold);

export default router;

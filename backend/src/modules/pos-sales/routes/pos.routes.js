import express from "express";
import { listProducts, completeSale } from "../controllers/pos.controller.js";

const router = express.Router();

router.get("/products", listProducts);
router.post("/sales", completeSale);

export default router;
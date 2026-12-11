import express from "express";
import { listProducts, completeSale } from "../controllers/poscontroller.js";

const router = express.Router();

router.get("/products", listProducts);
router.post("/sales", completeSale);

export default router;
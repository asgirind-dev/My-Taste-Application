import express from "express";
import { getDayShiftSummary } from "../controllers/shiftcontroller.js";

const router = express.Router();

router.get("/sales", getDayShiftSummary);

export default router;
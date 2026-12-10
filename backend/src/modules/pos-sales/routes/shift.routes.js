import express from "express";
import { getDayShiftSummary } from "../controllers/shift.controller.js";

const router = express.Router();

router.get("/sales", getDayShiftSummary);

export default router;
import express from "express";
import { getOverviewData } from "../controllers/overviewcontroller.js";

const router = express.Router();

router.get("/", getOverviewData);

export default router;
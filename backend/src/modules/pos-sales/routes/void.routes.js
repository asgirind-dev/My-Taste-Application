import express from "express";
import { listVoids, createVoid, decideVoid } from "../controllers/void.controller.js";

const router = express.Router();

router.get("/voids", listVoids);
router.post("/voids", createVoid);
router.patch("/voids/:voidId/decision", decideVoid);

export default router;
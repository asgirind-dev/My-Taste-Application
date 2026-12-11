import { Router } from "express";
import authRoutes from "./authRoutes.js";

const router = Router();

router.use("/auth", authRoutes);

router.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    module: "M04 - System Administration & Access Control",
    message: "Administration API is running",
  });
});

export default router;

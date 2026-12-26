import { Router } from "express";
import { login, getMe, getPermissions } from "../controllers/authController.js";
import { verifyToken } from "../../../middleware/auth.js";

const router = Router();

// Public login route
router.post("/login", login);

// Protected session hydration routes
router.get("/me", verifyToken, getMe);
router.get("/me/permissions", verifyToken, getPermissions);

export default router;

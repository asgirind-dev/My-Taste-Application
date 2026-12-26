import {
  authenticateUser,
  getHydratedSession,
  getUserAssignmentsAndFeatures,
} from "../services/authService.js";

/**
 * POST /api/auth/login
 */
export async function login(req, res) {
  try {
    const { username, password } = req.body || {};

    if (!username || !password) {
      return res.status(400).json({
        success: false,
        message: "Username and password are required",
      });
    }

    const authResult = await authenticateUser(username, password);

    return res.status(200).json({
      success: true,
      token: authResult.token,
      user: authResult.user,
      default_dashboard_route: authResult.default_dashboard_route,
      assignments: authResult.assignments,
    });
  } catch (error) {
    const status = error.statusCode || 500;
    return res.status(status).json({
      success: false,
      message: error.message || "Login failed",
    });
  }
}

/**
 * GET /api/auth/me
 * Hydrates fresh user session details on page reload
 */
export async function getMe(req, res) {
  try {
    const userId = req.user?.user_id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const sessionData = await getHydratedSession(userId);

    return res.status(200).json({
      success: true,
      user: sessionData.user,
      default_dashboard_route: sessionData.default_dashboard_route,
      assignments: sessionData.assignments,
    });
  } catch (error) {
    const status = error.statusCode || 500;
    return res.status(status).json({
      success: false,
      message: error.message || "Failed to hydrate session",
    });
  }
}

/**
 * GET /api/auth/me/permissions
 * Returns permissions matrix across all assigned locations
 */
export async function getPermissions(req, res) {
  try {
    const userId = req.user?.user_id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const assignments = await getUserAssignmentsAndFeatures(userId);

    return res.status(200).json({
      success: true,
      user_id: userId,
      assignments,
    });
  } catch (error) {
    const status = error.statusCode || 500;
    return res.status(status).json({
      success: false,
      message: error.message || "Failed to retrieve permissions",
    });
  }
}

import jwt from "jsonwebtoken";
import pool from "../config/db.js";

/**
 * Middleware: verifyToken
 * Decodes and validates JWT from Authorization: Bearer <token>
 */
export function verifyToken(req, res, next) {
  const authHeader = req.headers.authorization || req.headers.Authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({
      success: false,
      message: "Authorization token required",
    });
  }

  const token = authHeader.split(" ")[1];
  const jwtSecret = process.env.JWT_SECRET || "mytaste_secure_jwt_secret_key_2026_rbac";

  try {
    const decoded = jwt.verify(token, jwtSecret);
    req.user = decoded;
    return next();
  } catch (err) {
    return res.status(401).json({
      success: false,
      message: err.name === "TokenExpiredError" ? "Token expired" : "Invalid token",
    });
  }
}

/**
 * Middleware: authorizeAccess({ allowedRoles, requiredFeature, checkLocationParam })
 * Verifies live in Neon PostgreSQL that:
 * 1. User account is ACTIVE
 * 2. User has active assignment at the requested location (or global admin bypass)
 * 3. Target location is active
 * 4. User holds one of allowedRoles
 * 5. Target location has requiredFeature enabled
 */
export function authorizeAccess({
  allowedRoles = [],
  requiredFeature,
  checkLocationParam,
} = {}) {
  return async (req, res, next) => {
    try {
      if (!req.user || !req.user.user_id) {
        return res.status(401).json({
          success: false,
          message: "Authentication required",
        });
      }

      const userId = req.user.user_id;

      // First check if user is active and check if they are SYSTEM_ADMIN
      const userCheckQuery = `
        SELECT u.account_status, r.role_name
        FROM users u
        LEFT JOIN user_assignments ua ON u.user_id = ua.user_id AND ua.is_active = TRUE
        LEFT JOIN roles r ON ua.role_id = r.role_id
        WHERE u.user_id = $1;
      `;
      const userCheckResult = await pool.query(userCheckQuery, [userId]);

      if (userCheckResult.rows.length === 0) {
        return res.status(403).json({
          success: false,
          message: "User not found or has no active roles",
        });
      }

      const accountStatus = userCheckResult.rows[0].account_status;
      if (accountStatus !== "ACTIVE") {
        return res.status(403).json({
          success: false,
          message: "User account is suspended or inactive",
        });
      }

      const userAllRoles = userCheckResult.rows
        .map((r) => r.role_name)
        .filter(Boolean);

      const isSystemAdmin = userAllRoles.includes("SYSTEM_ADMIN");

      // Resolve target location ID
      let targetLocationId = null;
      if (checkLocationParam && req.params[checkLocationParam]) {
        targetLocationId = req.params[checkLocationParam];
      } else if (req.headers["x-location-id"]) {
        targetLocationId = req.headers["x-location-id"];
      } else if (req.params.locationId) {
        targetLocationId = req.params.locationId;
      } else if (req.query.locationId) {
        targetLocationId = req.query.locationId;
      } else if (req.body && req.body.location_id) {
        targetLocationId = req.body.location_id;
      }

      // If location is provided, perform live 4-layer check on the specific location
      if (targetLocationId !== null && targetLocationId !== undefined && targetLocationId !== "") {
        const parsedLocationId = parseInt(targetLocationId, 10);
        if (isNaN(parsedLocationId)) {
          return res.status(400).json({
            success: false,
            message: "Invalid location ID format",
          });
        }

        // System Admin Bypass Rule: SYSTEM_ADMIN can bypass branch-level feature restrictions
        if (isSystemAdmin) {
          req.locationContext = {
            location_id: parsedLocationId,
            role_name: "SYSTEM_ADMIN",
            bypassed: true,
          };
          return next();
        }

        const query = `
          SELECT 
            u.user_id,
            u.account_status,
            l.is_active AS location_active,
            r.role_name,
            COALESCE(lf.is_enabled, FALSE) AS feature_enabled
          FROM users u
          JOIN user_assignments ua 
            ON u.user_id = ua.user_id 
            AND ua.location_id = $2 
            AND ua.is_active = TRUE
          JOIN roles r 
            ON ua.role_id = r.role_id
          JOIN locations l 
            ON ua.location_id = l.location_id
          LEFT JOIN features f 
            ON f.feature_code = $3
          LEFT JOIN location_features lf 
            ON lf.location_id = l.location_id 
            AND lf.feature_id = f.feature_id
          WHERE u.user_id = $1;
        `;

        const result = await pool.query(query, [
          userId,
          parsedLocationId,
          requiredFeature || null,
        ]);

        if (result.rows.length === 0) {
          return res.status(403).json({
            success: false,
            message: "No active role assignment at this location",
          });
        }

        const firstRow = result.rows[0];

        if (firstRow.account_status !== "ACTIVE") {
          return res.status(403).json({
            success: false,
            message: "User account is suspended or inactive",
          });
        }

        if (firstRow.location_active !== true) {
          return res.status(403).json({
            success: false,
            message: "Target location is currently inactive",
          });
        }

        const userRolesAtLoc = result.rows.map((r) => r.role_name);

        if (
          allowedRoles.length > 0 &&
          !allowedRoles.some((role) => userRolesAtLoc.includes(role))
        ) {
          return res.status(403).json({
            success: false,
            message: "Insufficient role privileges",
          });
        }

        if (requiredFeature) {
          const hasFeature = result.rows.some((r) => r.feature_enabled === true);
          if (!hasFeature) {
            return res.status(403).json({
              success: false,
              message: "Feature is disabled for this branch",
            });
          }
        }

        req.locationContext = {
          location_id: parsedLocationId,
          roles: userRolesAtLoc,
          feature_enabled: true,
        };

        return next();
      }

      // No location specified: check if user holds allowed roles across any active assignment
      if (isSystemAdmin) {
        return next();
      }

      if (
        allowedRoles.length > 0 &&
        !allowedRoles.some((role) => userAllRoles.includes(role))
      ) {
        return res.status(403).json({
          success: false,
          message: "Insufficient role privileges",
        });
      }

      return next();
    } catch (err) {
      console.error("Authorization check error:", err);
      return res.status(500).json({
        success: false,
        message: "Internal server error during authorization check",
      });
    }
  };
}

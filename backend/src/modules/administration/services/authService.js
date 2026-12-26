import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import pool from "../../../config/db.js";
import { recordAuditLog } from "../../../shared/utils/auditLogger.js";

/**
 * Route mapping for standard system roles
 */
export const ROLE_DASHBOARD_ROUTES = {
  SYSTEM_ADMIN: "/dashboard/admin",
  PROCUREMENT_OFFICER: "/dashboard/procurement",
  HEAD_BAKER: "/dashboard/bakery",
  INVENTORY_CONTROLLER: "/dashboard/inventory",
  BRANCH_MANAGER: "/dashboard/branch-manager",
  POS_CASHIER: "/dashboard/pos",
  CANTEEN_COORDINATOR: "/dashboard/canteen",
  // Legacy / fallback mappings
  Administrator: "/dashboard/admin",
  "Stock Keeper": "/dashboard/procurement",
  "Bakery Supervisor": "/dashboard/bakery",
  "Branch Manager": "/dashboard/branch-manager",
  Cashier: "/dashboard/pos",
  "Canteen Coordinator": "/dashboard/canteen",
};

/**
 * Priority order for deciding the default route if a user has multiple roles
 */
export const ROLE_PRIORITY = [
  "SYSTEM_ADMIN",
  "Administrator",
  "PROCUREMENT_OFFICER",
  "Stock Keeper",
  "HEAD_BAKER",
  "Bakery Supervisor",
  "INVENTORY_CONTROLLER",
  "BRANCH_MANAGER",
  "Branch Manager",
  "POS_CASHIER",
  "Cashier",
  "CANTEEN_COORDINATOR",
  "Canteen Coordinator",
];

export function resolveDefaultDashboardRoute(assignments) {
  if (!assignments || assignments.length === 0) {
    return "/dashboard";
  }

  const assignedRoleNames = assignments.map((a) => a.role_name);

  for (const priorityRole of ROLE_PRIORITY) {
    if (assignedRoleNames.includes(priorityRole)) {
      return ROLE_DASHBOARD_ROUTES[priorityRole] || "/dashboard";
    }
  }

  // Fallback to the first assignment's role route
  const firstRole = assignments[0].role_name;
  return ROLE_DASHBOARD_ROUTES[firstRole] || "/dashboard";
}

/**
 * Resolves user active assignments, locations, and enabled location features
 * via a single JOIN query.
 */
export async function getUserAssignmentsAndFeatures(userId, db = pool) {
  const query = `
    SELECT 
      ua.assignment_id,
      ua.user_id,
      r.role_id,
      r.role_name,
      r.description AS role_description,
      l.location_id,
      l.location_code,
      l.location_name,
      l.location_type,
      l.is_active AS location_active,
      f.feature_id,
      f.feature_code,
      f.feature_name
    FROM user_assignments ua
    JOIN roles r ON ua.role_id = r.role_id
    JOIN locations l ON ua.location_id = l.location_id
    LEFT JOIN location_features lf 
      ON lf.location_id = l.location_id AND lf.is_enabled = TRUE
    LEFT JOIN features f 
      ON lf.feature_id = f.feature_id
    WHERE ua.user_id = $1
      AND ua.is_active = TRUE
      AND l.is_active = TRUE
    ORDER BY ua.assignment_id, f.feature_id;
  `;

  const result = await db.query(query, [userId]);

  const assignmentsMap = new Map();

  for (const row of result.rows) {
    if (!assignmentsMap.has(row.assignment_id)) {
      assignmentsMap.set(row.assignment_id, {
        assignment_id: row.assignment_id,
        role_id: row.role_id,
        role_name: row.role_name,
        role_description: row.role_description,
        location_id: row.location_id,
        location_code: row.location_code,
        location_name: row.location_name,
        location_type: row.location_type,
        enabled_features: [],
      });
    }

    if (row.feature_code) {
      const assignment = assignmentsMap.get(row.assignment_id);
      if (!assignment.enabled_features.includes(row.feature_code)) {
        assignment.enabled_features.push(row.feature_code);
      }
    }
  }

  return Array.from(assignmentsMap.values());
}

/**
 * Authenticate user with username and password, resolve roles/features,
 * log audit entry, and issue signed JWT.
 */
export async function authenticateUser(username, password) {
  if (!username || !password) {
    const error = new Error("Username and password are required");
    error.statusCode = 400;
    throw error;
  }

  // 1. Query user by username
  const userQuery = `
    SELECT user_id, full_name, username, password_hash, account_status
    FROM users
    WHERE username = $1;
  `;
  const userResult = await pool.query(userQuery, [username]);

  if (userResult.rows.length === 0) {
    const error = new Error("Invalid username or password");
    error.statusCode = 401;
    throw error;
  }

  const user = userResult.rows[0];

  // 2. Validate account status
  if (user.account_status !== "ACTIVE") {
    const error = new Error("User account is suspended or inactive");
    error.statusCode = 403;
    throw error;
  }

  // 3. Verify password using bcrypt
  const isPasswordValid = await bcrypt.compare(password, user.password_hash);
  if (!isPasswordValid) {
    const error = new Error("Invalid username or password");
    error.statusCode = 401;
    throw error;
  }

  // 4. Resolve active assignments, locations, and enabled features
  const assignments = await getUserAssignmentsAndFeatures(user.user_id);

  if (assignments.length === 0) {
    const error = new Error("No active branch/role assignment");
    error.statusCode = 403;
    throw error;
  }

  // 5. Determine default dashboard route automatically
  const defaultDashboardRoute = resolveDefaultDashboardRoute(assignments);

  // 6. Record LOGIN_SUCCESS in audit_logs
  try {
    await recordAuditLog(pool, {
      userId: user.user_id,
      action: "LOGIN_SUCCESS",
      entityName: "users",
      entityId: user.user_id.toString(),
      newValues: {
        username: user.username,
        default_dashboard_route: defaultDashboardRoute,
        active_assignments_count: assignments.length,
        logged_in_at: new Date().toISOString(),
      },
    });
  } catch (auditErr) {
    console.error("Failed to write login audit log:", auditErr.message);
  }

  // 7. Issue signed JWT
  const jwtSecret = process.env.JWT_SECRET || "mytaste_secure_jwt_secret_key_2026_rbac";
  const jwtExpiresIn = process.env.JWT_EXPIRES_IN || "24h";

  const tokenPayload = {
    user_id: user.user_id,
    username: user.username,
    assignments: assignments.map((a) => ({
      role_name: a.role_name,
      location_id: a.location_id,
      enabled_features: a.enabled_features,
    })),
  };

  const token = jwt.sign(tokenPayload, jwtSecret, { expiresIn: jwtExpiresIn });

  return {
    token,
    user: {
      user_id: user.user_id,
      username: user.username,
      full_name: user.full_name,
      account_status: user.account_status,
    },
    default_dashboard_route: defaultDashboardRoute,
    assignments,
  };
}

/**
 * Hydrates fresh user session details from the database using user_id
 */
export async function getHydratedSession(userId) {
  const userResult = await pool.query(
    `SELECT user_id, full_name, username, account_status FROM users WHERE user_id = $1`,
    [userId]
  );

  if (userResult.rows.length === 0) {
    const error = new Error("User not found");
    error.statusCode = 404;
    throw error;
  }

  const user = userResult.rows[0];

  if (user.account_status !== "ACTIVE") {
    const error = new Error("User account is suspended or inactive");
    error.statusCode = 403;
    throw error;
  }

  const assignments = await getUserAssignmentsAndFeatures(user.user_id);
  const defaultDashboardRoute = resolveDefaultDashboardRoute(assignments);

  return {
    user: {
      user_id: user.user_id,
      username: user.username,
      full_name: user.full_name,
      account_status: user.account_status,
    },
    default_dashboard_route: defaultDashboardRoute,
    assignments,
  };
}

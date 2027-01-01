import { Router } from "express";
import bcrypt from "bcryptjs";
import pool from "../../../config/db.js";
import { verifyToken, authorizeAccess } from "../../../middleware/auth.js";
import { recordAuditLog } from "../../../shared/utils/auditLogger.js";
import { generatePassword, usernameBase } from "../services/credentials.js";

const router = Router();
router.use(verifyToken, authorizeAccess({ allowedRoles: ["SYSTEM_ADMIN"] }), (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

async function transaction(work) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

const locationsQuery = "SELECT location_id, location_name, location_type, is_active FROM public.locations ORDER BY location_name";

router.get("/dashboard", async (req, res) => {
  const { rows: [summary] } = await pool.query(`
    WITH local_day AS (SELECT (now() AT TIME ZONE 'Asia/Colombo')::date AS today)
    SELECT u.full_name,
      (SELECT count(*)::int FROM public.users WHERE account_status='ACTIVE') AS active_users,
      (SELECT count(*)::int FROM public.locations) AS locations,
      (SELECT count(*)::int FROM public.location_features WHERE is_enabled) AS enabled_features,
      (SELECT count(*)::int FROM public.notification_recipients
       WHERE user_id=u.user_id AND is_read IS NOT TRUE) AS unread,
      (SELECT count(*)::int FROM public.audit_logs
       WHERE occurred_at >= (today::timestamp AT TIME ZONE 'Asia/Colombo')
         AND occurred_at < ((today+1)::timestamp AT TIME ZONE 'Asia/Colombo')) AS audit_today,
      ARRAY(SELECT json_build_object(
        'id', e.audit_id::text, 'action', replace(e.action, '_', ' '),
        'user', coalesce(actor.full_name, 'User #' || e.user_id, 'System'),
        'record', concat_ws(' #', e.entity_name, e.entity_id), 'time', e.occurred_at)
        FROM public.audit_logs e LEFT JOIN public.users actor ON actor.user_id=e.user_id
        ORDER BY e.occurred_at DESC, e.audit_id DESC LIMIT 5) AS recent
    FROM public.users u CROSS JOIN local_day WHERE u.user_id=$1`, [req.user.user_id]);
  res.json(summary);
});

router.get("/notifications", async (req, res) => {
  const { rows } = await pool.query(`
    SELECT r.recipient_id AS id, r.is_read AS read, n.notification_type AS type,
      n.title, n.message AS detail, n.created_at AS date,
      concat_ws(' #', n.reference_type, n.reference_id) AS record
    FROM public.notification_recipients r
    JOIN public.notifications n ON n.notification_id=r.notification_id
    WHERE r.user_id=$1 ORDER BY n.created_at DESC, r.recipient_id DESC`, [req.user.user_id]);
  res.json({ notifications: rows });
});

router.patch("/notifications", async (req, res) => {
  const { id, all } = req.body ?? {};
  validate(all === true ? id == null : validId(id), "Select a notification.");
  const { rows } = await pool.query(`
    UPDATE public.notification_recipients SET is_read=TRUE, read_at=NOW()
    WHERE user_id=$1 AND is_read IS NOT TRUE AND ($2::bigint IS NULL OR recipient_id=$2)
    RETURNING recipient_id`, [req.user.user_id, id ?? null]);
  res.json({ updated: rows.length });
});

router.get("/audit-logs", async (req, res) => {
  const { rows } = await pool.query(`
    SELECT e.audit_id, e.occurred_at, e.action, e.entity_name, e.entity_id,
      e.user_id, u.full_name, a.roles, a.locations
    FROM public.audit_logs e
    LEFT JOIN public.users u ON u.user_id = e.user_id
    LEFT JOIN (
      SELECT ua.user_id,
        string_agg(DISTINCT r.role_name, ', ' ORDER BY r.role_name) AS roles,
        string_agg(DISTINCT l.location_name, ', ' ORDER BY l.location_name) AS locations
      FROM public.user_assignments ua
      LEFT JOIN public.roles r ON r.role_id = ua.role_id
      LEFT JOIN public.locations l ON l.location_id = ua.location_id
      WHERE ua.is_active
      GROUP BY ua.user_id
    ) a ON a.user_id = e.user_id
    ORDER BY e.occurred_at DESC, e.audit_id DESC
  `);
  res.json({ logs: rows });
});

router.get("/users", async (req, res) => {
  const [users, roles, locations] = await Promise.all([
    pool.query(`SELECT u.user_id, u.full_name, u.username, u.account_status,
      a.assignment_id, r.role_id, r.role_name, l.location_id, l.location_name,
      (SELECT max(occurred_at) FROM public.audit_logs WHERE user_id=u.user_id) AS last_activity
      FROM public.users u
      LEFT JOIN public.user_assignments a ON a.user_id=u.user_id AND a.is_active
      LEFT JOIN public.roles r ON r.role_id=a.role_id
      LEFT JOIN public.locations l ON l.location_id=a.location_id
      ORDER BY u.user_id DESC, a.assignment_id`),
    pool.query("SELECT role_id, role_name FROM public.roles ORDER BY role_name"),
    pool.query(locationsQuery),
  ]);
  res.json({ users: users.rows, roles: roles.rows, locations: locations.rows });
});

function validate(condition, message) {
  if (!condition) throw Object.assign(new Error(message), { invalidInput: true });
}

function validId(id) {
  return ["number", "string"].includes(typeof id) && /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));
}

async function saveUser(req, res) {
  const { full_name, role_id, location_id, account_status = "ACTIVE" } = req.body ?? {};
  const editing = req.method === "PATCH";
  validate(typeof full_name === "string" && full_name.trim(), "Enter a full name.");
  validate(validId(role_id) && validId(location_id), "Select a role and location.");
  validate(["ACTIVE", "SUSPENDED"].includes(account_status), "Invalid account status.");
  const assignmentId = req.params.assignmentId ?? req.body?.assignment_id;
  if (editing) {
    if (req.params.userId) validate(validId(req.params.userId), "Invalid user.");
    if (assignmentId != null) validate(validId(assignmentId), "Invalid assignment.");
    validate(req.body.account_status != null, "Select an account status.");
  }

  const name = full_name.trim();
  let password;
  const user = await transaction(async client => {
    const { rows: [choice] } = await client.query(
      `SELECT r.role_name, l.location_name FROM public.roles r CROSS JOIN public.locations l
       WHERE r.role_id=$1 AND l.location_id=$2 AND l.is_active FOR SHARE`, [role_id, location_id]);
    validate(choice, "Select an existing role and active location.");

    let row;
    let oldValues;
    if (editing) {
      const current = await client.query(
        `SELECT u.user_id, u.full_name, u.username, u.account_status, a.assignment_id, a.role_id, a.location_id
         FROM public.users u LEFT JOIN public.user_assignments a ON a.user_id=u.user_id AND a.is_active
         WHERE ($1::integer IS NULL OR u.user_id=$1)
           AND a.assignment_id IS NOT DISTINCT FROM $2::integer FOR UPDATE OF u`,
        [req.params.userId ?? null, assignmentId ?? null]);
      oldValues = current.rows[0];
      validate(oldValues, "User or assignment changed. Refresh the list and try again.");
      if (assignmentId != null) {
        const assignment = await client.query(
          `UPDATE public.user_assignments SET role_id=$1, location_id=$2
           WHERE assignment_id=$3 AND user_id=$4 AND is_active AND role_id=$5`,
          [role_id, location_id, assignmentId, oldValues.user_id, oldValues.role_id]);
        validate(assignment.rowCount, "Assignment changed. Refresh the list and try again.");
      } else {
        const added = await client.query(
          `INSERT INTO public.user_assignments (user_id, role_id, location_id, is_active)
           SELECT $1,$2,$3,TRUE WHERE NOT EXISTS (
             SELECT 1 FROM public.user_assignments WHERE user_id=$1 AND is_active)`,
          [oldValues.user_id, role_id, location_id]);
        validate(added.rowCount, "User already assigned. Refresh the list.");
      }
    }

    if (editing && Number(oldValues.role_id) === Number(role_id)) {
      const updated = await client.query(
        `UPDATE public.users SET full_name=$1, account_status=$2, updated_at=NOW()
         WHERE user_id=$3 RETURNING user_id, full_name, username, account_status`,
        [name, account_status, oldValues.user_id]);
      row = updated.rows[0];
    } else {
      password = generatePassword();
      const hash = await bcrypt.hash(password, 10);
      const base = usernameBase(name, choice.role_name);
      // Serialize creates and role changes competing for the same username prefix.
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [base]);
      const existing = await client.query(
        "SELECT username FROM public.users WHERE username LIKE $1", [base + "%"]);
      const taken = new Set(existing.rows.map(item => item.username));
      for (let i = 1; !row; i++) {
        const username = i === 1 ? base : base + i;
        if (taken.has(username)) continue;
        if (editing) {
          const updated = await client.query(
            `UPDATE public.users SET full_name=$1, account_status=$2, username=$4,
               password_hash=$5, updated_at=NOW()
             WHERE user_id=$3 RETURNING user_id, full_name, username, account_status`,
            [name, account_status, oldValues.user_id, username, hash]);
          row = updated.rows[0];
          validate(row, "User no longer exists.");
          break;
        }
        const inserted = await client.query(
          `INSERT INTO public.users (full_name, username, password_hash, account_status)
           VALUES ($1,$2,$3,$4) ON CONFLICT (username) DO NOTHING
           RETURNING user_id, full_name, username, account_status`,
          [name, username, hash, account_status]);
        row = inserted.rows[0];
      }
    }
    if (!editing) {
      await client.query(
        `INSERT INTO public.user_assignments (user_id, role_id, location_id, is_active)
         VALUES ($1,$2,$3,TRUE)`, [row.user_id, role_id, location_id]);
    }
    const details = { ...row, role_id, location_id, ...choice };
    await recordAuditLog(client, {
      userId: req.user.user_id, action: editing ? "UPDATE" : "CREATE",
      entityName: "users", entityId: row.user_id, oldValues, newValues: details,
    });
    return details;
  });
  res.status(editing ? 200 : 201).json({ user, username: user.username, generated_password: password });
}

router.post("/users", saveUser);
router.patch("/assignments/:assignmentId", saveUser);
router.patch("/users/:userId", saveUser);

router.delete("/users/:userId", async (req, res) => {
  const id = req.params.userId;
  validate(validId(id), "Invalid user.");
  validate(Number(id) !== Number(req.user.user_id), "You cannot delete your own account.");
  await transaction(async client => {
    const { rows: [user] } = await client.query(
      "SELECT user_id, username, full_name, account_status FROM public.users WHERE user_id=$1 FOR UPDATE",
      [id]);
    validate(user, "User no longer exists. Refresh the list.");
    const assignments = await client.query(
      "DELETE FROM public.user_assignments WHERE user_id=$1 RETURNING assignment_id, role_id, location_id, is_active",
      [id]);
    await client.query("DELETE FROM public.users WHERE user_id=$1", [id]);
    await recordAuditLog(client, {
      userId: req.user.user_id, action: "DELETE", entityName: "users", entityId: id,
      oldValues: { ...user, assignments: assignments.rows },
    });
  });
  res.json({ deleted: true });
});

router.get("/location-features", async (req, res) => {
  const [locations, features, settings] = await Promise.all([
    pool.query(locationsQuery),
    pool.query("SELECT feature_id, feature_code, feature_name FROM public.features ORDER BY feature_id"),
    pool.query("SELECT location_id, feature_id, is_enabled FROM public.location_features"),
  ]);
  res.json({ locations: locations.rows, features: features.rows, settings: settings.rows });
});

router.patch("/location-features", async (req, res) => {
  const { location_id, feature_id, is_enabled } = req.body ?? {};
  validate(validId(location_id) && validId(feature_id) && typeof is_enabled === "boolean",
    "Select a location, feature and enabled state.");
  const setting = await transaction(async client => {
    const { rows: [row] } = await client.query(
      `INSERT INTO public.location_features (location_id, feature_id, is_enabled)
       SELECT l.location_id, f.feature_id, $3::boolean FROM public.locations l CROSS JOIN public.features f
       WHERE l.location_id=$1 AND f.feature_id=$2
         AND (NOT $3::boolean OR f.feature_code <> 'CANTEEN_CREDIT' OR l.location_type='CANTEEN')
       ON CONFLICT (location_id, feature_id) DO UPDATE SET is_enabled = EXCLUDED.is_enabled
       RETURNING location_id, feature_id, is_enabled`, [location_id, feature_id, is_enabled]);
    validate(row, "Invalid selection. Canteen credit requires a canteen location.");
    await recordAuditLog(client, {
      userId: req.user.user_id, action: "UPDATE", entityName: "location_features",
      entityId: location_id + ":" + feature_id, newValues: row,
    });
    return row;
  });
  res.json(setting);
});

router.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.invalidInput) return res.status(400).json({ message: error.message });
  if (req.method === "DELETE" && error.code === "23503") {
    return res.status(409).json({
      message: "This account has linked records and cannot be deleted. Use Edit to turn off Active account instead.",
    });
  }
  if (error.code === "23505") return res.status(409).json({ message: "Assignment already exists." });
  if (["22001", "22003", "23503"].includes(error.code)) {
    return res.status(400).json({ message: "Check the supplied values." });
  }
  res.status(500).json({ message: "Could not complete the administration request." });
});

export default router;

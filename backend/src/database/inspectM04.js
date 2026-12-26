import pool from "../config/db.js";

async function inspect() {
  try {
    const tables = await pool.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name"
    );
    console.log("Tables:", tables.rows.map((r) => r.table_name));

    const users = await pool.query(
      "SELECT user_id, username, full_name, account_status, password_hash FROM users"
    );
    console.log("Users:", users.rows);

    const roles = await pool.query("SELECT * FROM roles ORDER BY role_id");
    console.log("Roles:", roles.rows);

    const locations = await pool.query("SELECT * FROM locations ORDER BY location_id");
    console.log("Locations:", locations.rows);

    const features = await pool.query("SELECT * FROM features ORDER BY feature_id");
    console.log("Features:", features.rows);

    const assignments = await pool.query(`
      SELECT ua.assignment_id, ua.user_id, u.username, r.role_name, l.location_code, ua.is_active
      FROM user_assignments ua
      JOIN users u ON ua.user_id = u.user_id
      JOIN roles r ON ua.role_id = r.role_id
      JOIN locations l ON ua.location_id = l.location_id
      ORDER BY ua.assignment_id
    `);
    console.log("Assignments:", assignments.rows);

    const locFeatures = await pool.query(`
      SELECT lf.location_feature_id, l.location_code, f.feature_code, lf.is_enabled
      FROM location_features lf
      JOIN locations l ON lf.location_id = l.location_id
      JOIN features f ON lf.feature_id = f.feature_id
      ORDER BY lf.location_feature_id
    `);
    console.log("Location Features:", locFeatures.rows);
  } catch (error) {
    console.error("Inspection error:", error);
  } finally {
    await pool.end();
  }
}

inspect();

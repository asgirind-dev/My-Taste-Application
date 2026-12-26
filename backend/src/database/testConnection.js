import pool from "../config/db.js";

export async function testDatabaseConnection(retries = 3, delayMs = 1500) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const result = await pool.query(`
        SELECT
          current_database() AS database_name,
          current_user AS database_user,
          NOW() AS server_time
      `);

      console.log("Neon PostgreSQL connected successfully!");
      console.log("Database:", result.rows[0].database_name);
      console.log("User:", result.rows[0].database_user);
      console.log("Server Time:", result.rows[0].server_time);

      return true;
    } catch (error) {
      console.warn(`Database connection attempt ${attempt}/${retries} failed:`, error.message);
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, delayMs));
      } else {
        console.error("Neon PostgreSQL connection failed after retries:", error.message);
        return false;
      }
    }
  }
}

// Only auto-run if executed directly as the entry point
const isDirectRun = process.argv[1] && process.argv[1].replace(/\\/g, "/").endsWith("src/database/testConnection.js");
if (isDirectRun) {
  testDatabaseConnection().finally(() => pool.end());
}

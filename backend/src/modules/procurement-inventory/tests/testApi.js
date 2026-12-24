import { once } from "node:events";

export async function startTestApi(databaseUrl = "postgresql://test:test@127.0.0.1:1/test") {
  // Override even a configured URL so a broken mock cannot access the real database.
  process.env.DATABASE_URL = databaseUrl;
  const { default: pool } = await import("../../../config/db.js");
  const { default: app } = await import("../../../app.js");
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/api/v1/procurement-inventory`;

  return {
    pool,
    async request(path, method = "GET", body, headers = {}) {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    },
    async close() {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      await pool.end();
    },
  };
}

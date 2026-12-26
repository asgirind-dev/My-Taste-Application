import app from "../app.js";
import pool from "../config/db.js";

async function testHttpEndpoints() {
  console.log("=== Testing Express HTTP Endpoints ===");

  const server = app.listen(0);
  const port = server.address().port;
  const baseUrl = `http://localhost:${port}`;

  try {
    // 1. Test POST /api/auth/login
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "mytaste2026" }),
    });
    const loginData = await loginRes.json();
    console.log("POST /api/auth/login status:", loginRes.status);
    if (loginRes.status !== 200 || !loginData.token) {
      throw new Error("POST /api/auth/login failed");
    }
    console.log("  ✓ Token received:", loginData.token.slice(0, 25) + "...");
    console.log("  ✓ Default dashboard route:", loginData.default_dashboard_route);

    // 2. Test GET /api/auth/me
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${loginData.token}`,
      },
    });
    const meData = await meRes.json();
    console.log("GET /api/auth/me status:", meRes.status);
    if (meRes.status !== 200 || meData.user.username !== "admin") {
      throw new Error("GET /api/auth/me failed");
    }
    console.log("  ✓ Hydrated user:", meData.user.username);

    // 3. Test POST /api/v1/auth/login (module route compatibility)
    const v1LoginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "himashi.pos", password: "mytaste2026" }),
    });
    const v1LoginData = await v1LoginRes.json();
    console.log("POST /api/v1/auth/login status:", v1LoginRes.status);
    if (v1LoginRes.status !== 200 || v1LoginData.default_dashboard_route !== "/dashboard/pos") {
      throw new Error("POST /api/v1/auth/login failed");
    }
    console.log("  ✓ Cashier route:", v1LoginData.default_dashboard_route);

    // 4. Test GET /api/v1/auth/me
    const v1MeRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${v1LoginData.token}`,
      },
    });
    const v1MeData = await v1MeRes.json();
    console.log("GET /api/v1/auth/me status:", v1MeRes.status);
    if (v1MeRes.status !== 200 || v1MeData.user.username !== "himashi.pos") {
      throw new Error("GET /api/v1/auth/me failed");
    }
    console.log("  ✓ Hydrated cashier:", v1MeData.user.username);

    // 5. Test invalid credentials
    const badLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "wrong" }),
    });
    console.log("POST /api/auth/login bad password status:", badLoginRes.status);
    if (badLoginRes.status !== 401) {
      throw new Error("Expected 401 on bad password");
    }
    console.log("  ✓ 401 returned on invalid password");

    console.log("\n=== All HTTP Endpoint Tests Succeeded! ===");
  } finally {
    server.close();
    await pool.end();
  }
}

testHttpEndpoints().catch((err) => {
  console.error("HTTP test error:", err);
  process.exit(1);
});

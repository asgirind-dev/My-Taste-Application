import pool from "../config/db.js";
import { authenticateUser, getHydratedSession } from "../modules/administration/services/authService.js";
import { verifyToken, authorizeAccess } from "../middleware/auth.js";

async function runTests() {
  console.log("=== Starting M04 Auth & RBAC Backend Tests ===");
  let passed = 0;
  let failed = 0;

  function assert(condition, message) {
    if (condition) {
      console.log(`  ✓ PASS: ${message}`);
      passed++;
    } else {
      console.error(`  ✗ FAIL: ${message}`);
      failed++;
    }
  }

  try {
    // 1. Missing credentials
    try {
      await authenticateUser("", "");
      assert(false, "Should reject empty credentials");
    } catch (err) {
      assert(err.statusCode === 400, "Rejects empty credentials with 400");
    }

    // 2. Non-existent user
    try {
      await authenticateUser("nonexistent_user_xyz", "password");
      assert(false, "Should reject nonexistent user");
    } catch (err) {
      assert(err.statusCode === 401, "Rejects nonexistent user with 401");
    }

    // 3. Wrong password
    try {
      await authenticateUser("admin", "wrong_password");
      assert(false, "Should reject wrong password");
    } catch (err) {
      assert(err.statusCode === 401, "Rejects wrong password with 401");
    }

    // 4. Suspended user (kasun.suspended)
    try {
      await authenticateUser("kasun.suspended", "mytaste2026");
      assert(false, "Should reject suspended user");
    } catch (err) {
      assert(err.statusCode === 403, "Rejects suspended user with 403 Forbidden");
    }

    // 5. Successful login for SYSTEM_ADMIN (admin)
    const adminAuth = await authenticateUser("admin", "mytaste2026");
    assert(adminAuth && adminAuth.token, "admin receives a signed JWT token");
    assert(adminAuth.user.username === "admin", "admin user object returned correctly");
    assert(adminAuth.default_dashboard_route === "/dashboard/admin", "admin receives /dashboard/admin route");
    assert(adminAuth.assignments.length > 0, "admin has active assignments");
    assert(
      adminAuth.assignments.some((a) => a.role_name === "SYSTEM_ADMIN"),
      "admin has SYSTEM_ADMIN role"
    );

    // 6. Successful login for POS_CASHIER (himashi.pos)
    const cashierAuth = await authenticateUser("himashi.pos", "mytaste2026");
    assert(cashierAuth && cashierAuth.token, "cashier receives a signed JWT token");
    assert(cashierAuth.default_dashboard_route === "/dashboard/pos", "cashier receives /dashboard/pos route");
    assert(
      cashierAuth.assignments.some((a) => a.role_name === "POS_CASHIER"),
      "cashier has POS_CASHIER role"
    );

    // 7. Successful login for HEAD_BAKER (batheesha)
    const bakerAuth = await authenticateUser("batheesha", "mytaste2026");
    assert(bakerAuth.default_dashboard_route === "/dashboard/bakery", "baker receives /dashboard/bakery route");

    // 8. Successful login for PROCUREMENT_OFFICER (asgiri)
    const procurementAuth = await authenticateUser("asgiri", "mytaste2026");
    assert(
      procurementAuth.default_dashboard_route === "/dashboard/procurement",
      "procurement officer receives /dashboard/procurement route"
    );

    // 9. Successful login for INVENTORY_CONTROLLER / BRANCH_MANAGER (chamod)
    const chamodAuth = await authenticateUser("chamod", "mytaste2026");
    assert(
      chamodAuth.default_dashboard_route === "/dashboard/inventory",
      "inventory controller receives /dashboard/inventory route"
    );

    // 10. Audit log check for login
    const auditRes = await pool.query(
      `SELECT * FROM audit_logs WHERE action = 'LOGIN_SUCCESS' AND entity_name = 'users' ORDER BY occurred_at DESC LIMIT 1`
    );
    assert(auditRes.rows.length > 0, "LOGIN_SUCCESS logged in audit_logs");
    assert(auditRes.rows[0].entity_id === String(chamodAuth.user.user_id), "Audit log matches recent login user");

    // 11. Session hydration (getHydratedSession)
    const hydratedAdmin = await getHydratedSession(adminAuth.user.user_id);
    assert(hydratedAdmin.user.username === "admin", "Session hydration returns admin user");
    assert(
      hydratedAdmin.default_dashboard_route === "/dashboard/admin",
      "Session hydration preserves dashboard route"
    );

    // 12. Middleware Tests (authorizeAccess)
    // Helper to run middleware
    const runMiddleware = (middleware, req) =>
      new Promise((resolve) => {
        const res = {
          statusCode: 200,
          status(code) {
            this.statusCode = code;
            return this;
          },
          json(payload) {
            this.body = payload;
            resolve({ ok: false, status: this.statusCode, body: payload });
          },
        };
        const next = () => resolve({ ok: true, status: 200, req });
        middleware(req, res, next);
      });

    // Case 1: himashi.pos calling POS_SALES at location 3 (RES-01) -> Expected: 200 OK
    const midValid = authorizeAccess({
      allowedRoles: ["POS_CASHIER"],
      requiredFeature: "POS_SALES",
    });
    const res1 = await runMiddleware(midValid, {
      user: { user_id: cashierAuth.user.user_id },
      headers: { "x-location-id": "3" },
    });
    assert(res1.ok, "himashi.pos calling POS_SALES at location 3 is ALLOWED (200)");

    // Case 2: himashi.pos calling POS_VOID_APPROVAL at location 5 (CAN-01, where feature is disabled) -> Expected: 403
    const midVoid = authorizeAccess({
      allowedRoles: ["POS_CASHIER"],
      requiredFeature: "POS_VOID_APPROVAL",
    });
    const res2 = await runMiddleware(midVoid, {
      user: { user_id: cashierAuth.user.user_id },
      headers: { "x-location-id": "5" },
    });
    assert(!res2.ok && res2.status === 403, "himashi.pos calling disabled POS_VOID_APPROVAL at location 5 is FORBIDDEN (403)");

    // Case 3: himashi.pos calling POS_SALES at unassigned location 1 (WH-01) -> Expected: 403
    const res3 = await runMiddleware(midValid, {
      user: { user_id: cashierAuth.user.user_id },
      headers: { "x-location-id": "1" },
    });
    assert(!res3.ok && res3.status === 403, "himashi.pos calling POS_SALES at unassigned location 1 is FORBIDDEN (403)");

    // Case 4: Inactive branch location (e.g. location 6) -> Expected: 403
    const res4 = await runMiddleware(midValid, {
      user: { user_id: cashierAuth.user.user_id },
      headers: { "x-location-id": "6" },
    });
    assert(!res4.ok && res4.status === 403, "Calling endpoint at inactive branch 6 is FORBIDDEN (403)");

    // Case 5: Suspended user -> Expected: 403
    const res5 = await runMiddleware(midValid, {
      user: { user_id: 8 }, // kasun.suspended
      headers: { "x-location-id": "3" },
    });
    assert(!res5.ok && res5.status === 403, "Suspended user accessing endpoint is FORBIDDEN (403)");

    // Case 6: SYSTEM_ADMIN bypass -> Expected: 200 OK
    const midAdmin = authorizeAccess({
      allowedRoles: ["SYSTEM_ADMIN"],
      requiredFeature: "PROCUREMENT_GRN",
    });
    const res6 = await runMiddleware(midAdmin, {
      user: { user_id: adminAuth.user.user_id },
      headers: { "x-location-id": "3" },
    });
    assert(res6.ok, "SYSTEM_ADMIN bypasses branch feature restriction for admin (200 OK)");

    console.log(`\n=== Test Results: ${passed} Passed, ${failed} Failed ===`);
    if (failed > 0) process.exit(1);
  } catch (err) {
    console.error("Test execution exception:", err);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

runTests();

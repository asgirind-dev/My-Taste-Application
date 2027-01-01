import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

test("admin endpoints use protected transactions and one-time credentials", async t => {
  process.env.DATABASE_URL = "postgres://localhost/test";
  process.env.JWT_SECRET = "local-test-only";
  const { default: router } = await import("../modules/administration/routes/adminRoutes.js");
  const { default: pool } = await import("../config/db.js");
  let role = "SYSTEM_ADMIN";
  let failAudit = false;
  let linked = false;
  const calls = [];
  let setting;
  t.mock.method(pool, "query", async (sql, args) => {
    if (sql.includes("WITH local_day")) {
      assert.deepEqual(args, [1]);
      return { rows: [{ unread: 0, audit_today: 4, recent: [] }] };
    }
    if (sql.includes("UPDATE public.notification_recipients")) {
      assert.match(sql, /WHERE user_id=\$1/);
      assert.equal(args[0], 1);
      return { rows: args[1] === "7" ? [{ recipient_id: "7" }] : [] };
    }
    if (sql.includes("account_status") && sql.includes("WHERE u.user_id")) {
      return { rows: [{ account_status: "ACTIVE", role_name: role }] };
    }
    return { rows: sql.includes("public.location_features") ? [setting] : [] };
  });
  t.mock.method(pool, "connect", async () => ({
    release() { calls.push(["release"]); },
    async query(sql, args) {
      calls.push(args ? [sql, args] : [sql]);
      if (sql.includes("FOR UPDATE")) return { rows: [{ user_id: 8, assignment_id: 5, role_id: 2 }] };
      if (sql.includes("UPDATE public.user_assignments")) return { rowCount: 1 };
      if (sql.includes("UPDATE public.users")) {
        return { rows: [{ user_id: args[2], full_name: args[0], account_status: args[1], username: args[3] ?? "ana.original" }] };
      }
      if (linked && sql.includes("DELETE FROM public.users")) {
        throw Object.assign(new Error("linked"), { code: "23503" });
      }
      if (sql.includes("FOR SHARE")) return { rows: [{ role_name: "CASHIER" }] };
      if (sql.includes("LIKE")) return { rows: [{ username: "ana.cashier" }] };
      if (sql.includes("INSERT INTO public.users")) {
        if (args[1] === "ana.cashier2") return { rows: [] };
        return { rows: [{ user_id: 8, username: args[1], account_status: args[3] }] };
      }
      if (sql.includes("INSERT INTO public.location_features")) {
        assert.match(sql, /ON CONFLICT \(location_id, feature_id\) DO UPDATE/);
        setting = { location_id: args[0], feature_id: args[1], is_enabled: args[2] };
        return { rows: [setting] };
      }
      if (sql.includes("audit_logs") && failAudit) throw new Error("audit failed");
      return { rows: [{}] };
    },
  }));
  const server = express().use(express.json()).use(router).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise(resolve => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  const token = jwt.sign({ user_id: 1 }, process.env.JWT_SECRET);
  const request = (path, method, body) => fetch(base + path, {
    method, body: JSON.stringify(body),
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
  });
  assert.equal((await fetch(base + "/location-features")).status, 401);
  role = "CASHIER";
  assert.equal((await request("/location-features", "GET")).status, 403);
  assert.equal((await request("/audit-logs", "GET")).status, 403);
  assert.equal((await request("/dashboard", "GET")).status, 403);
  assert.equal((await request("/notifications", "PATCH", { all: true })).status, 403);
  role = "SYSTEM_ADMIN";
  assert.deepEqual(await (await request("/dashboard", "GET")).json(), { unread: 0, audit_today: 4, recent: [] });
  assert.deepEqual(await (await request("/notifications", "GET")).json(), { notifications: [] });
  assert.equal((await request("/notifications", "PATCH", {})).status, 400);
  assert.deepEqual(await (await request("/notifications", "PATCH", { id: "7", user_id: 2 })).json(), { updated: 1 });
  assert.deepEqual(await (await request("/notifications", "PATCH", { all: true })).json(), { updated: 0 });
  assert.deepEqual(await (await request("/audit-logs", "GET")).json(), { logs: [] });
  const input = { full_name: "Ána Doe", role_id: 2, location_id: 3, account_status: "SUSPENDED" };
  const response = await request("/users", "POST", input);
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.equal(result.username, "ana.cashier3");
  assert.equal(result.user.account_status, "SUSPENDED");
  assert.equal(result.generated_password.length, 16);
  for (const pattern of [/[A-Z]/, /[a-z]/, /\d/, /[^a-z0-9]/i]) assert.match(result.generated_password, pattern);
  const hash = calls.find(([sql]) => sql.includes("INSERT INTO public.users"))[1][2];
  assert.match(hash, /^\$2b\$10\$/);
  assert.ok(await bcrypt.compare(result.generated_password, hash));
  assert.ok(!JSON.stringify(result).includes(hash));
  assert.ok(!JSON.stringify(calls).includes(result.generated_password));
  assert.equal(calls[0][0], "BEGIN");
  assert.match(calls.at(-4)[0], /user_assignments/);
  assert.match(calls.at(-3)[0], /audit_logs/);
  assert.ok(!JSON.stringify(calls.at(-3)).includes(hash));
  assert.deepEqual(calls.slice(-2), [["COMMIT"], ["release"]]);
  failAudit = true;
  assert.equal((await request("/users", "POST", input)).status, 500);
  assert.deepEqual(calls.slice(-2), [["ROLLBACK"], ["release"]]);
  failAudit = false;
  const edit = await request("/users/8", "PATCH", { ...input, assignment_id: 5, role_id: 4 });
  assert.equal(edit.status, 200);
  const edited = await edit.json();
  assert.equal(edited.user.role_id, 4);
  assert.equal(edited.username, "ana.cashier2");
  const update = calls.at(-4);
  assert.match(update[0], /password_hash/);
  assert.match(update[1][4], /^\$2b\$10\$/);
  assert.ok(await bcrypt.compare(edited.generated_password, update[1][4]));
  assert.ok(!JSON.stringify(calls).includes(edited.generated_password));
  assert.ok(!JSON.stringify(edited).includes(update[1][4]));
  assert.ok(!JSON.stringify(calls.at(-3)).includes(update[1][4]));
  assert.deepEqual(calls.at(-3)[1].slice(1, 4), ["UPDATE", "users", "8"]);
  const same = await request("/users/8", "PATCH", { ...input, assignment_id: 5, location_id: 7 });
  assert.equal(same.status, 200);
  assert.equal((await same.json()).generated_password, undefined);
  assert.doesNotMatch(calls.at(-4)[0], /password_hash/);
  failAudit = true;
  assert.equal((await request("/assignments/5", "PATCH", { ...input, role_id: 4 })).status, 500);
  assert.deepEqual(calls.slice(-2), [["ROLLBACK"], ["release"]]);
  failAudit = false;
  assert.equal((await request("/users/1", "DELETE")).status, 400);
  linked = true;
  assert.equal((await request("/users/8", "DELETE")).status, 409);
  assert.deepEqual(calls.slice(-2), [["ROLLBACK"], ["release"]]);
  linked = false;
  assert.equal((await request("/users/8", "DELETE")).status, 200);
  assert.match(calls.at(-5)[0], /DELETE FROM public.user_assignments/);
  assert.deepEqual(calls.at(-3)[1].slice(1, 4), ["DELETE", "users", "8"]);
  assert.deepEqual(calls.slice(-2), [["COMMIT"], ["release"]]);
  const change = { location_id: 3, feature_id: 4, is_enabled: true };
  for (const is_enabled of [true, false]) {
    const edit = { ...change, is_enabled };
    const response = await request("/location-features", "PATCH", edit);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), edit);
    assert.deepEqual(calls.slice(-2), [["COMMIT"], ["release"]]);
    assert.deepEqual((await (await request("/location-features", "GET")).json()).settings, [edit]);
  }
  assert.equal((await request("/location-features", "PATCH", { ...change, is_enabled: "false" })).status, 400);
  failAudit = true;
  assert.equal((await request("/location-features", "PATCH", change)).status, 500);
  assert.deepEqual(calls.slice(-2), [["ROLLBACK"], ["release"]]);
});

# Module M04: System Administration & Role-Based Access Control (RBAC) — Backend Implementation Guide

> **Target Agent / Developer Context:** Use this specification to implement the authentication, Role-Based Access Control (RBAC), location-scoping, audit logging, and notification pipelines for the **My Taste** ERP & POS system.
> **Database:** PostgreSQL 17 (Neon Serverless)
> **Module Owner:** Dulani (M04 System Administration & Access Control)

---

## 1. Architectural Overview & Core Security Model

The **My Taste** system enforces **Location-Scoped Role-Based Access Control (RBAC)** combined with **Location-Level Feature Flags**. 

A user is **NOT** granted global permissions simply by holding a role. An action is permitted **only if all 4 security layers pass**:

1. **Account Validity (`users`):** `users.account_status = 'ACTIVE'`
2. **Location Validity (`locations`):** `locations.is_active = TRUE` for the target branch/warehouse/bakery/canteen.
3. **Active Assignment (`user_assignments`):** An active mapping exists (`is_active = TRUE`) linking `(user_id, role_id, location_id)`.
4. **Feature Flag Enabled (`location_features` + `features`):** The required module feature (`feature_code`) is explicitly enabled (`is_enabled = TRUE`) at that `location_id`.

> **System Admin Bypass Rule:** Users holding the role `SYSTEM_ADMIN` (`role_id = 1`) may bypass location-level feature restrictions for administrative endpoints (`/api/admin/*`), provided `users.account_status = 'ACTIVE'`.

---

## 2. Database Schema Reference (M04 Tables)

Ensure all backend queries strictly match these exact PostgreSQL 17 column names and constraints:

### Core Identity & Access Tables
* **`roles`**: `role_id` (PK), `role_name` (UNIQUE), `description`
* **`users`**: `user_id` (PK), `full_name`, `username` (UNIQUE), `password_hash`, `account_status` (`'ACTIVE'`, `'SUSPENDED'`, `'INACTIVE'`), `created_at`, `updated_at`
* **`locations`**: `location_id` (PK), `location_code` (UNIQUE), `location_name`, `location_type` (`'WAREHOUSE'`, `'BAKERY'`, `'RETAIL_BRANCH'`, `'CANTEEN'`), `is_active` (BOOLEAN)
* **`user_assignments`**: `assignment_id` (PK), `user_id` (FK), `role_id` (FK), `location_id` (FK), `is_active` (BOOLEAN), `assigned_at`
  * *Constraint:* Partial unique index `uq_user_assignments_active` on `(user_id, role_id, location_id) WHERE is_active = TRUE`. Never delete old assignments; set `is_active = FALSE` to preserve history.
* **`features`**: `feature_id` (PK), `feature_code` (UNIQUE), `feature_name`, `description`
* **`location_features`**: `location_feature_id` (PK), `location_id` (FK), `feature_id` (FK), `is_enabled` (BOOLEAN), `UNIQUE(location_id, feature_id)`

### Governance & Communication Tables
* **`audit_logs`**: `audit_id` (PK), `user_id` (FK), `action`, `entity_name`, `entity_id` (VARCHAR), `old_values_json` (JSONB), `new_values_json` (JSONB), `occurred_at`
* **`notifications`**: `notification_id` (PK), `notification_type`, `title`, `message`, `reference_type`, `reference_id` (INT), `created_at`
* **`notification_recipients`**: `recipient_id` (PK), `notification_id` (FK), `user_id` (FK), `is_read` (BOOLEAN), `read_at` (TIMESTAMPTZ NOT NULL)
  * *Schema Note:* `read_at` is `NOT NULL` in the current DDL. Pass `now()` when inserting unread records (`is_read = FALSE`) and update `read_at = now()` when marking `is_read = TRUE`.

---

## 3. Standard Roles & Feature Codes Matrix

### System Roles (`roles.role_name`)
| `role_id` | `role_name` | Primary Module Scope |
| :--- | :--- | :--- |
| `1` | `SYSTEM_ADMIN` | M04 — Full system administration, user/role/branch management |
| `2` | `PROCUREMENT_OFFICER` | M01 — Suppliers, purchase orders, goods receipts, central stock |
| `3` | `HEAD_BAKER` | M02 — Daily bakery production plans & batch outputs |
| `4` | `INVENTORY_CONTROLLER` | M01/M03 — Stock requests, transfers, adjustments, wastage approvals |
| `5` | `BRANCH_MANAGER` | M03/M05 — Branch operations, sale void approvals, branch oversight |
| `6` | `POS_CASHIER` | M05/M06 — POS terminal checkout, payments, void requests |
| `7` | `CANTEEN_COORDINATOR` | M06 — Employee canteen credit limits, periods, accounts |

### Feature Codes (`features.feature_code`)
| `feature_id` | `feature_code` | Protected Operations |
| :--- | :--- | :--- |
| `1` | `PROCUREMENT_GRN` | Creating POs, logging & confirming Goods Receipts |
| `2` | `BAKERY_PRODUCTION` | Creating production plans & recording production batches |
| `3` | `STOCK_TRANSFERS` | Requesting, approving, dispatching, & receiving inter-branch stock |
| `4` | `POS_SALES` | Creating POS sales & recording sale payments |
| `5` | `POS_VOID_APPROVAL` | Requesting, reviewing, & executing POS sale voids |
| `6` | `CANTEEN_CREDIT` | Processing employee credit deductions & managing credit periods |
| `7` | `STOCK_ADJUSTMENTS` | Requesting & approving inventory stock adjustments |

---

## 4. Backend Middleware & Authorization Pipeline

Implement a **3-step middleware chain** for all protected routes:

### Step 1: `authenticateJWT`
* Extract Bearer token from `Authorization` header.
* Verify signature and expiration.
* Attach `req.user = { user_id, username }` to the request context.

### Step 2: `resolveLocationContext`
* Read target `location_id` from request header `X-Location-Id` (or route param `:locationId` / request body `location_id`).
* Reject with `400 Bad Request` if `location_id` is missing on location-scoped endpoints.

### Step 3: `authorize({ allowedRoles: string[], requiredFeature?: string })`
Execute a single parameterized PostgreSQL query against Neon to validate all 4 security layers in real time (avoiding stale JWT permission claims):

```sql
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
```

**Authorization Decision Logic:**
1. If no row is returned $\rightarrow$ `403 Forbidden` (`"No active role assignment at this location"`).
2. If `account_status !== 'ACTIVE'` $\rightarrow$ `403 Forbidden` (`"User account is suspended or inactive"`).
3. If `location_active !== TRUE` $\rightarrow$ `403 Forbidden` (`"Target location is currently inactive"`).
4. If `allowedRoles.length > 0` and `!allowedRoles.includes(role_name)` (and `role_name !== 'SYSTEM_ADMIN'`) $\rightarrow$ `403 Forbidden` (`"Insufficient role privileges"`).
5. If `requiredFeature` is specified and `feature_enabled !== TRUE` (and `role_name !== 'SYSTEM_ADMIN'`) $\rightarrow$ `403 Forbidden` (`"Feature is disabled for this branch"`).

---

## 5. Required M04 REST API Endpoints

Implement the following endpoints under `/api/v1`:

### A. Authentication & Session Context
* `POST /auth/login`
  * Verify `username` and bcrypt `password_hash`.
  * Block login if `users.account_status !== 'ACTIVE'` (`403 Forbidden`).
  * Return `{ token, user, assignments }` where `assignments` contains all active `(location_id, location_name, role_name, enabled_features[])` for the user.
* `GET /auth/me/permissions`
  * Requires `authenticateJWT`.
  * Returns the full live permission matrix for the authenticated user across all assigned locations.

### B. User & Role Management (`SYSTEM_ADMIN` only)
* `GET /admin/users` — List users with their active role assignments and locations.
* `POST /admin/users` — Hash password with bcrypt, insert into `users`, write `audit_logs` (`action: 'CREATE'`).
* `PATCH /admin/users/:userId/status` — Update `account_status` (`ACTIVE`/`SUSPENDED`), write `old_values_json` & `new_values_json` to `audit_logs`, and trigger a `USER_SECURITY` notification.
* `POST /admin/assignments` — Assign or reassign a user's role at a location using an **atomic transaction** (deactivate previous active assignment if reassigning $\rightarrow$ insert new assignment $\rightarrow$ log to `audit_logs` $\rightarrow$ notify user).
* `DELETE /admin/assignments/:assignmentId` — Soft-revoke assignment (`UPDATE user_assignments SET is_active = FALSE`), write `audit_logs`.

### C. Locations & Feature Flags (`SYSTEM_ADMIN` only)
* `GET /admin/locations` — List all locations with their enabled/disabled `location_features`.
* `POST /admin/locations` — Create a new location and initialize default `location_features` rows (`is_enabled = FALSE`), write `audit_logs`.
* `PATCH /admin/locations/:locationId/features/:featureId` — Toggle `location_features.is_enabled` (`UPSERT`), record before/after JSON snapshot in `audit_logs`, and notify active `BRANCH_MANAGER` users assigned to that location.

### D. Audit Logs & Notifications
* `GET /admin/audit-logs` — Paginated filterable query (`entity_name`, `user_id`, `action`, `from_date`, `to_date`). Read-only; **never expose `PUT`/`PATCH`/`DELETE` endpoints for `audit_logs`**.
* `GET /notifications` — Fetch notifications for `req.user.user_id` joined with `notification_recipients` ordered by `created_at DESC`.
* `PATCH /notifications/:recipientId/read` — Mark notification as read (`SET is_read = TRUE, read_at = now() WHERE recipient_id = $1 AND user_id = $2`).

---

## 6. Mandatory Transaction & Audit Helper Pattern

Every state-changing M04 operation **must** wrap its data mutation, `audit_logs` insert, and optional `notifications` dispatch inside a single `BEGIN ... COMMIT` database transaction.

### Reusable Audit Log Helper Specification
```javascript
/**
 * Must be called using the active transaction client (`tx`), never a separate pool connection.
 */
async function recordAuditLog(tx, { userId, action, entityName, entityId, oldValues, newValues }) {
  const query = `
    INSERT INTO audit_logs (
      user_id, action, entity_name, entity_id, old_values_json, new_values_json
    )
    VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)
    RETURNING audit_id;
  `;
  await tx.query(query, [
    userId,
    action,
    entityName,
    String(entityId),
    oldValues ? JSON.stringify(oldValues) : null,
    newValues ? JSON.stringify(newValues) : null,
  ]);
}
```

---

## 7. Verification Checklist for Backend Testing

Before handing off RBAC middleware to teammates (`M01`–`M06`), verify these 6 test cases:
1. **Valid Access:** `himashi.pos` (`user_id = 5`) calling a `POS_SALES` endpoint with `X-Location-Id: 3` (Colombo Flagship) $\rightarrow$ **200 OK**.
2. **Feature Disabled at Branch:** `himashi.pos` (`user_id = 5`) calling a `POS_VOID_APPROVAL` endpoint with `X-Location-Id: 4` (Kandy Express, where `feature_id = 5` is `FALSE`) $\rightarrow$ **403 Forbidden**.
3. **Unassigned Location:** `himashi.pos` (`user_id = 5`) calling a `POS_SALES` endpoint with `X-Location-Id: 1` (Central Warehouse) $\rightarrow$ **403 Forbidden**.
4. **Inactive Branch:** Any user calling an endpoint with `X-Location-Id: 6` (Galle Seasonal Kiosk, `is_active = FALSE`) $\rightarrow$ **403 Forbidden**.
5. **Suspended User:** `kasun.suspended` (`user_id = 8`) attempting login or API call $\rightarrow$ **403 Forbidden**.
6. **Audit Trail Integrity:** Reassigning a role via `POST /admin/assignments` creates an entry in `audit_logs` with non-null `new_values_json` and a row in `notification_recipients`.

---

## 8. Implementation Files & Connecting Structure Reference

The full working architecture and topology documentation is available at [docs/architecture/m04_rbac_connecting_structure.md](file:///c:/project/My-Taste-Application/docs/architecture/m04_rbac_connecting_structure.md).

### Code File Map
- **Database Connection Pool:** [backend/src/config/db.js](file:///c:/project/My-Taste-Application/backend/src/config/db.js) (configured with SSL & IPv4 DNS resolution for Neon).
- **Authentication Service:** [backend/src/modules/administration/services/authService.js](file:///c:/project/My-Taste-Application/backend/src/modules/administration/services/authService.js) (automatic role mapping, bcrypt check, parameterized query).
- **Audit Logger Helper:** [backend/src/shared/utils/auditLogger.js](file:///c:/project/My-Taste-Application/backend/src/shared/utils/auditLogger.js) (writes structured audit rows).
- **RBAC & Feature Guard Middleware:** [backend/src/middleware/auth.js](file:///c:/project/My-Taste-Application/backend/src/middleware/auth.js) (`verifyToken` and `authorizeAccess`).
- **Auth Controller & Endpoints:** [backend/src/modules/administration/controllers/authController.js](file:///c:/project/My-Taste-Application/backend/src/modules/administration/controllers/authController.js) and [authRoutes.js](file:///c:/project/My-Taste-Application/backend/src/modules/administration/routes/authRoutes.js).
- **Frontend Login & Session Hydration:** [frontend/src/components/layout/SignIn.jsx](file:///c:/project/My-Taste-Application/frontend/src/components/layout/SignIn.jsx) and [frontend/src/contexts/DemoStateContext.jsx](file:///c:/project/My-Taste-Application/frontend/src/contexts/DemoStateContext.jsx).
- **Role Routing Matrix:** [frontend/src/app/router/AppRouter.jsx](file:///c:/project/My-Taste-Application/frontend/src/app/router/AppRouter.jsx) and [frontend/src/utils/constants.js](file:///c:/project/My-Taste-Application/frontend/src/utils/constants.js).
- **Automated Verification Suites:** [backend/src/tests/auth.test.js](file:///c:/project/My-Taste-Application/backend/src/tests/auth.test.js) (25 test cases) and [backend/src/tests/http.test.js](file:///c:/project/My-Taste-Application/backend/src/tests/http.test.js).
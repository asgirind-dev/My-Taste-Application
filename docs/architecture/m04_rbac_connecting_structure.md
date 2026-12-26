# Module M04: System Administration & RBAC — Working & Connecting Structure

> **System:** "My Taste" Enterprise ERP & POS System  
> **Module:** M04 — System Administration & Role-Based Access Control (RBAC)  
> **Database:** PostgreSQL 17 (Neon Serverless, AWS `ap-southeast-1`)  
> **Frontend:** React 19, React Router v7, Vite, Vanilla CSS  
> **Backend:** Node.js (ES Modules), Express 5, `pg` (Connection Pooling), `jsonwebtoken`, `bcryptjs`

---

## 1. Architectural Overview & Core Security Philosophy

The **My Taste** Enterprise System enforces **Location-Scoped Role-Based Access Control (RBAC)** coupled with **Location-Level Dynamic Feature Flags**.

### Core Principle: Automated Role-Based Login
- Users authenticate using **ONLY** their `username` and `password`.
- There are **no role selector buttons, radio buttons, or branch dropdowns** on the login screen.
- Upon successful authentication, the backend dynamically resolves the user's active role(s), assigned location(s), and enabled branch features directly from the database and returns the exact role dashboard route (`default_dashboard_route`).

```
                    ┌──────────────────────────────────────────────┐
                    │               User Credentials               │
                    │         (username + plaintext password)      │
                    └──────────────────────┬───────────────────────┘
                                           │
                                           ▼
                    ┌──────────────────────────────────────────────┐
                    │              POST /api/auth/login            │
                    │    1. Verify user exists & status = ACTIVE   │
                    │    2. Verify bcrypt password hash            │
                    │    3. Query active assignments & features    │
                    │    4. Determine default dashboard route      │
                    │    5. Log LOGIN_SUCCESS into audit_logs      │
                    │    6. Generate signed JWT token              │
                    └──────────────────────┬───────────────────────┘
                                           │
                        ┌──────────────────┴──────────────────┐
                        │                                     │
                        ▼                                     ▼
          ┌───────────────────────────┐         ┌───────────────────────────┐
          │      Frontend State       │         │      Browser Routing      │
          │  - Token in localStorage  │         │  Navigates automatically  │
          │  - User info hydrated     │         │  to default role route:   │
          │  - Active role & branch   │         │  /dashboard/<role>        │
          └───────────────────────────┘         └───────────────────────────┘
```

---

## 2. End-to-End Connecting Structure

The diagram below illustrates how all layers of the system connect—from the React client down to the PostgreSQL tables.

```mermaid
flowchart TD
    subgraph Client["Frontend Client (React 19 + Vite)"]
        UI_Login["SignIn.jsx<br/>(Clean username/password form)"]
        UI_Context["DemoStateContext.jsx<br/>(Token & session hydration)"]
        UI_Router["AppRouter.jsx<br/>(Role-specific dashboard routes)"]
        UI_Layout["MainLayout, Topbar, Sidebar<br/>(Dynamic role & branch badges)"]
        
        UI_Login -->|1. Submit credentials| UI_Context
        UI_Context -->|2. Store token & user| UI_Router
        UI_Router -->|3. Render shell| UI_Layout
    end

    subgraph API["HTTP / REST API Gateway (Express 5)"]
        EP_Auth["/api/auth/login<br/>/api/v1/auth/login"]
        EP_Me["/api/auth/me<br/>(Session hydration)"]
        EP_Protected["/api/v1/:module/*<br/>(Protected business operations)"]
        
        MW_Token["verifyToken Middleware<br/>(JWT signature & expiration)"]
        MW_Guard["authorizeAccess Middleware<br/>(4-Layer live database check)"]
    end

    subgraph Service["Backend Services & Utilities"]
        SVC_Auth["authService.js<br/>(authenticateUser, getUserAssignmentsAndFeatures)"]
        SVC_Audit["auditLogger.js<br/>(recordAuditLog helper)"]
        DB_Pool["config/db.js<br/>(pg.Pool with SSL & IPv4 DNS resolver)"]
    end

    subgraph DB["Neon PostgreSQL 17 Database"]
        T_Users[("users<br/>(user_id, account_status, password_hash)")]
        T_Roles[("roles<br/>(role_id, role_name)")]
        T_Locations[("locations<br/>(location_id, is_active)")]
        T_Assignments[("user_assignments<br/>(user_id, role_id, location_id, is_active)")]
        T_Features[("features<br/>(feature_id, feature_code)")]
        T_LocFeatures[("location_features<br/>(location_id, feature_id, is_enabled)")]
        T_Audit[("audit_logs<br/>(audit_id, user_id, action, new_values_json)")]
    end

    UI_Login -->|"POST /api/auth/login"| EP_Auth
    UI_Context -->|"GET /api/auth/me (Bearer Token)"| EP_Me
    UI_Layout -->|"API calls with X-Location-Id"| EP_Protected

    EP_Auth --> SVC_Auth
    EP_Me --> MW_Token --> SVC_Auth
    EP_Protected --> MW_Token --> MW_Guard

    SVC_Auth --> DB_Pool
    MW_Guard --> DB_Pool
    SVC_Auth --> SVC_Audit --> DB_Pool

    DB_Pool <-->|"SSL (sslmode=require)"| T_Users
    DB_Pool <--> T_Roles
    DB_Pool <--> T_Locations
    DB_Pool <--> T_Assignments
    DB_Pool <--> T_Features
    DB_Pool <--> T_LocFeatures
    DB_Pool <--> T_Audit
```

---

## 3. The 4-Layer Security Gate Pipeline

Every protected endpoint in the application passes through the **4-Layer Authorization Chain** enforced in real time by [auth.js](file:///c:/project/My-Taste-Application/backend/src/middleware/auth.js):

| Layer | Checked Condition | Database Table | Failure Outcome |
| :--- | :--- | :--- | :--- |
| **Layer 1** | Account is active | `users.account_status = 'ACTIVE'` | `403 Forbidden` (`"User account is suspended or inactive"`) |
| **Layer 2** | Branch/Location is active | `locations.is_active = TRUE` | `403 Forbidden` (`"Target location is currently inactive"`) |
| **Layer 3** | User assigned to branch | `user_assignments.is_active = TRUE` | `403 Forbidden` (`"No active role assignment at this location"`) |
| **Layer 4** | Feature flag enabled at branch | `location_features.is_enabled = TRUE` | `403 Forbidden` (`"Feature is disabled for this branch"`) |

### System Admin Bypass Rule
If the user holds the role `SYSTEM_ADMIN`, administrative operations bypass location-level feature restrictions, provided their user account remains `'ACTIVE'`.

```mermaid
sequenceDiagram
    autonumber
    actor User as Client (Himashi / Cashier)
    participant API as Express API (/api/v1/pos-sales/orders)
    participant MW as authorizeAccess Middleware
    participant Neon as Neon PostgreSQL

    User->>API: POST /orders (Header: Authorization + X-Location-Id: 3)
    API->>MW: Invoke verifyToken & authorizeAccess
    MW->>Neon: Parameterized JOIN query (user_id, location_id=3, feature='POS_SALES')
    Neon-->>MW: { account_status: 'ACTIVE', location_active: true, role_name: 'POS_CASHIER', feature_enabled: true }
    Note over MW: All 4 Security Layers Pass
    MW->>API: next()
    API-->>User: 200 OK (Order Created)
```

---

## 4. Role-to-Dashboard Routing Matrix

Upon login, [authService.js](file:///c:/project/My-Taste-Application/backend/src/modules/administration/services/authService.js) determines the primary route based on the highest-priority active assignment:

| System Role (`roles.role_name`) | Target Dashboard Route | Target Frontend Component |
| :--- | :--- | :--- |
| `SYSTEM_ADMIN` | `/dashboard/admin` | `<AdminDashboardPage />` |
| `PROCUREMENT_OFFICER` | `/dashboard/procurement` | `<StockDashboardPage />` |
| `HEAD_BAKER` | `/dashboard/bakery` | `<BakeryDashboardPage />` |
| `INVENTORY_CONTROLLER` | `/dashboard/inventory` | `<StockDashboardPage />` |
| `BRANCH_MANAGER` | `/dashboard/branch-manager` | `<BranchDashboardPage />` |
| `POS_CASHIER` | `/dashboard/pos` | `<CashierDashboardPage />` |
| `CANTEEN_COORDINATOR` | `/dashboard/canteen` | `<EmployeeCreditPage />` |

---

## 5. Database Connection Layer ([db.js](file:///c:/project/My-Taste-Application/backend/src/config/db.js))

### Connection Pooling & SSL Configuration
- Uses `pg.Pool` with SSL mode `sslmode=require` via environment variables.
- Configured connection limits:
  - `max`: `10` simultaneous clients
  - `idleTimeoutMillis`: `30000` (30 seconds)
  - `connectionTimeoutMillis`: `15000` (15 seconds, accommodating Neon serverless wake-up)

### IPv4 DNS Resolution Optimization
On Windows systems, AWS/Neon endpoints publish both IPv6 (AAAA) and IPv4 (A) records. When the local network has incomplete IPv6 routing, default Node.js connections encounter connection timeouts or `ECONNRESET`. The pool implements a custom DNS lookup callback:
```javascript
lookup: (hostname, options, callback) => {
  return dns.lookup(hostname, { ...options, family: 4 }, callback);
}
```
This forces instant, sub-second IPv4 socket establishment with Neon's AWS pooler.

---

## 6. Frontend Integration & State Hydration

### 1. Login Form ([SignIn.jsx](file:///c:/project/My-Taste-Application/frontend/src/components/layout/SignIn.jsx))
- Clean, focused UI requiring only **Username** and **Password**.
- Submitting invokes `loginUser(username, password)` in [api.js](file:///c:/project/My-Taste-Application/frontend/src/services/api.js).
- Calls `signIn(response)` on the context which sets `localStorage.setItem("token", token)` and triggers `navigate(response.default_dashboard_route)`.

### 2. Session Context ([DemoStateContext.jsx](file:///c:/project/My-Taste-Application/frontend/src/contexts/DemoStateContext.jsx))
- On initial mount, reads `token` from `localStorage`.
- Calls `GET /api/auth/me` to hydrate the user profile, active role, location, and permission matrix.
- If the token is invalid or expired, automatically clears storage and redirects to `/signin`.

### 3. Route Protection ([AppRouter.jsx](file:///c:/project/My-Taste-Application/frontend/src/app/router/AppRouter.jsx))
- Explicit routes defined for `/dashboard/admin`, `/dashboard/procurement`, `/dashboard/bakery`, `/dashboard/inventory`, `/dashboard/branch-manager`, `/dashboard/pos`, and `/dashboard/canteen`.
- Navigating to `/` or `/dashboard` automatically renders the appropriate role dashboard based on the authenticated user's credentials.

---

## 7. Verification & Testing Reference

### Running Backend Unit & RBAC Tests
```powershell
cd backend
npm test
# Runs src/tests/auth.test.js (25 automated test cases)
```
Covers:
- Password verification via `bcrypt`
- Account suspension rejection (`kasun.suspended` -> `403 Forbidden`)
- Route calculation across all standard roles
- Audit log entry verification for `LOGIN_SUCCESS`
- Live 4-layer authorization middleware checks across active/inactive locations and features

### Running HTTP Endpoint Integration Tests
```powershell
cd backend
node src/tests/http.test.js
```
Covers:
- `POST /api/auth/login` (Status 200, JWT generation, default dashboard route)
- `GET /api/auth/me` (Session hydration from Bearer token)
- `POST /api/v1/auth/login` (Shared module compatibility)
- `GET /api/v1/auth/me` (Hydrated cashier payload)

### Building the Frontend
```powershell
cd frontend
node node_modules/vite/bin/vite.js build
```
Builds production-ready bundles with 0 ESLint errors and 0 syntax warnings.

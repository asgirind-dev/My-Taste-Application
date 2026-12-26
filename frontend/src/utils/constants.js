export const locations = [
  "Central Warehouse",
  "Main Bakery",
  "Downtown Restaurant",
  "Riverside Restaurant",
  "Araliya Factory Canteen",
];

export const roles = [
  "SYSTEM_ADMIN",
  "PROCUREMENT_OFFICER",
  "HEAD_BAKER",
  "INVENTORY_CONTROLLER",
  "BRANCH_MANAGER",
  "POS_CASHIER",
  "CANTEEN_COORDINATOR",
  "Administrator",
  "Stock Keeper",
  "Bakery Supervisor",
  "Branch Manager",
  "Cashier",
];

export const roleRoutes = {
  SYSTEM_ADMIN: ["dashboard", "settings", "credit", "reports", "notifications", "ledger", "audit", "receiving"],
  Administrator: ["dashboard", "settings", "credit", "reports", "notifications", "ledger", "audit"],
  PROCUREMENT_OFFICER: ["dashboard", "suppliers", "purchases", "receiving", "invoices", "distribution", "reports", "notifications"],
  "Stock Keeper": ["dashboard", "suppliers", "purchases", "invoices", "distribution", "reports", "notifications"],
  HEAD_BAKER: ["dashboard", "production", "distribution", "reports", "notifications"],
  "Bakery Supervisor": ["dashboard", "production", "distribution", "reports", "notifications"],
 
  "Branch Manager": ["dashboard", "distribution", "voids", "shifts", "reports", "notifications"],
  Cashier: ["dashboard", "pos", "voids", "shifts", "notifications"],
  INVENTORY_CONTROLLER: ["dashboard", "distribution", "suppliers", "reports", "notifications"],
  BRANCH_MANAGER: ["dashboard", "distribution", "voids", "reports", "notifications"],
  "Branch Manager": ["dashboard", "distribution", "voids", "reports", "notifications"],
  POS_CASHIER: ["dashboard", "pos", "voids", "notifications"],
  Cashier: ["dashboard", "pos", "voids", "notifications"],
  CANTEEN_COORDINATOR: ["dashboard", "credit", "ledger", "notifications"],
  "Canteen Coordinator": ["dashboard", "credit", "ledger", "notifications"],
 
};

export const roleLocation = {
  SYSTEM_ADMIN: "All locations",
  Administrator: "All locations",
  PROCUREMENT_OFFICER: "Central Warehouse",
  "Stock Keeper": "Central Warehouse",
  HEAD_BAKER: "Main Bakery",
  "Bakery Supervisor": "Main Bakery",
  INVENTORY_CONTROLLER: "Central Warehouse",
  BRANCH_MANAGER: "Downtown Restaurant",
  "Branch Manager": "Downtown Restaurant",
  POS_CASHIER: "Araliya Factory Canteen",
  Cashier: "Araliya Factory Canteen",
  CANTEEN_COORDINATOR: "Araliya Factory Canteen",
  "Canteen Coordinator": "Araliya Factory Canteen",
};

export const navMeta = {
  dashboard: { label: "Overview", icon: "dashboard" },
  suppliers: { label: "Suppliers & Items", icon: "users" },
  purchases: { label: "Purchasing", icon: "cart" },
  receiving: { label: "Goods Receiving", icon: "truck" },
  invoices: { label: "Invoices & Payments", icon: "file" },
  production: { label: "Bakery Production", icon: "store" },
  distribution: { label: "Stock Distribution", icon: "truck" },
  pos: { label: "Point of Sale", icon: "cart" },
  voids: { label: "Void Requests", icon: "file" },
  shifts: { label: "Shifts", icon: "credit" },
  credit: { label: "Employee Credit", icon: "credit" },
  reports: { label: "Reports & Analytics", icon: "report" },
  notifications: { label: "Notifications", icon: "bell" },
  ledger: { label: "Credit Ledger", icon: "file" },
  audit: { label: "Audit Logs", icon: "file" },
  settings: { label: "Configuration", icon: "settings" },
};

export const routeToPath = {
  dashboard: "/",
  settings: "/settings",
  credit: "/credit",
  reports: "/reports",
  notifications: "/notifications",
  ledger: "/ledger",
  audit: "/audit",
  suppliers: "/suppliers",
  purchases: "/purchases",
  receiving: "/goods-receipts",
  invoices: "/invoices",
  distribution: "/distribution",
  production: "/production",
  pos: "/pos",
  voids: "/voids",
  shifts: "/shifts",
};

export const pathToRoute = Object.fromEntries(
  Object.entries(routeToPath).map(([k, v]) => [v, k])
);

import { createServer } from "node:http";
import { readFile, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { once } from "node:events";

// Runs in the page before the app loads. Every API request is served by fixtures.
function testBrowser() {
  localStorage.setItem("mytaste-demo-v2", JSON.stringify({
    inventory: { "Central Warehouse": { "Fixture bakery balance": 2, "Fixture meal balance": 1 } },
    items: [
      { name: "Fixture bakery balance", type: "Bakery product", threshold: 18, unit: "pcs" },
      { name: "Fixture meal balance", type: "Prepared meal", threshold: 25, unit: "pcs" },
    ],
    purchases: [], invoices: [], requests: [], notifications: [],
  }));
  const makeItem = (item_id, item_name, item_type, threshold, is_active = true) => ({
    item_id, item_name, item_type, threshold, minimum_quantity: threshold, is_active,
    item_code: "TEST-" + item_id, category_id: 1, category: "Bakery Products", unit_id: 1, unit: "kg",
  });
  const records = [
    makeItem(1, "Fixture flour", "RAW_MATERIAL", "0.00"),
    makeItem(2, "Fixture bread", "BAKERY_PRODUCT", "18.00"),
    makeItem(3, "Fixture meal", "PREPARED_MEAL", "25.00"),
    makeItem(4, "Fixture beverage", "BEVERAGE", null),
    makeItem(5, "Fixture juice", "BEVERAGE", 12),
    makeItem(6, "Fixture inactive raw", "RAW_MATERIAL", null, false),
    makeItem(7, "Fixture cleaner", "CLEANING_SUPPLY", null),
  ];
  const makeSupplier = (supplier_id, supplier_name, contact_number, is_active = true) => ({
    supplier_id, supplier_name, contact_number, is_active,
  });
  const suppliers = [
    makeSupplier(1, "Fixture supplier", "077-330-0700"),
    makeSupplier(2, "Fixture landline", "0094112345678", false),
    makeSupplier(3, "Fixture foreign", "+1 (212) 555-0199"),
    makeSupplier(4, "Fixture empty", null),
    makeSupplier(5, "Fixture legacy", { toString: null }),
  ];
  const writes = [];
  const supplierWrites = [];
  const mappings = new Map([[1, [
    { item_id: 3, item_description: "Historical meals", is_active: true },
    { item_id: 5, item_description: "Legacy juice", unit_cost: null, is_active: false },
    { item_id: 6, item_description: "Historical supply", is_active: false },
  ]]]);
  const revisions = new Map();
  const eligible = (item) => !["BAKERY_PRODUCT", "PREPARED_MEAL"].includes(item.item_type);
  const savedItems = (id) => (mappings.get(id) ?? []).map((mapping) => {
    const item = records.find((entry) => entry.item_id === mapping.item_id);
    return {
      ...item, ...mapping, supplier_item_id: mapping.item_id,
      item_is_active: item.is_active, item_is_eligible: eligible(item),
    };
  });
  const snapshot = (supplier) => ({
    supplier, items: savedItems(supplier.supplier_id),
    supplied_items_revision: String(revisions.get(supplier.supplier_id) ?? 0).padStart(64, "0"),
  });
  function saveMappings(id, items) {
    const retained = new Map((mappings.get(id) ?? []).map((mapping) => [mapping.item_id, { ...mapping, is_active: false }]));
    for (const mapping of items) retained.set(mapping.item_id, { ...mapping, is_active: true });
    mappings.set(id, [...retained.values()]);
    revisions.set(id, (revisions.get(id) ?? 0) + 1);
  }
  const duplicateMessage = "A supplier with this name and contact number or email already exists.";
  const warehouse = { location_id: 42, location_name: "Central Warehouse", location_code: "WH-01" };
  const user = { user_id: 8, username: "browser-fixture", full_name: "Fixture Recorder" };
  const assignments = [{ ...warehouse, role_name: "PROCUREMENT_OFFICER", enabled_features: ["PROCUREMENT_GRN"] }];
  const session = { success: true, token: "test-session", user, assignments, default_dashboard_route: "/dashboard/procurement" };
  const purchaseRecords = [{
    ...warehouse, purchase_id: 1, reference_no: "PO-2026-000001", supplier_id: 1,
    supplier_name: "Fixture supplier", purchase_date: "2026-12-10", created_at: "2026-12-10T10:00:00Z",
    warehouse_name: warehouse.location_name, recorded_by_name: user.full_name, status: "RECEIVED",
    total_items: 1, total_amount: "20.00", items: [],
    delivery_progress: { completed_lines: 1, total_lines: 1 }, capabilities: {},
  }];
  const purchaseWrites = [];
  let rejectPurchase = false;
  let confirmAnswer = true;
  const confirmations = [];
  window.confirm = (message) => { confirmations.push(message); return confirmAnswer; };

  async function purchasing(path, query, options) {
    assert(options.headers.Authorization === "Bearer test-session", "Purchase request lacks the session token");
    const target = path[0];
    const method = options.method ?? "GET";
    let data;
    if (target === "options") data = { warehouse, suppliers, capabilities: { create: true } };
    else if (target === "stats") {
      const count = (status) => purchaseRecords.filter((entry) => entry.status === status).length;
      data = {
        total_purchases: purchaseRecords.length, pending_deliveries: count("ORDERED"),
        partially_received: count("PARTIALLY_RECEIVED"), fully_received: count("RECEIVED"),
      };
    } else if (target === "suppliers") {
      data = savedItems(Number(path[1])).filter((entry) => entry.is_active && entry.item_is_active && entry.item_is_eligible);
    } else if (method === "GET" && !target) {
      const search = query.get("search")?.toLowerCase() ?? "";
      const matches = purchaseRecords.filter((entry) =>
        (entry.reference_no + entry.supplier_name.toLowerCase()).toLowerCase().includes(search)
        && (!query.has("status") || entry.status === query.get("status"))
        && (!query.has("supplier_id") || entry.supplier_id === Number(query.get("supplier_id")))
        && (!query.has("date_from") || entry.purchase_date >= query.get("date_from"))
        && (!query.has("date_to") || entry.purchase_date <= query.get("date_to")));
      const page = Number(query.get("page") ?? 1);
      data = { purchases: matches.slice(page - 1, page), total: matches.length, page, limit: 1 };
    } else if (method === "GET") data = purchaseRecords.find((entry) => entry.purchase_id === Number(target));
    else {
      const body = options.body ? JSON.parse(options.body) : {};
      purchaseWrites.push({ method, body, target, action: path[1] });
      await new Promise((resolve) => setTimeout(resolve, 50));
      if (rejectPurchase) {
        rejectPurchase = false;
        return Response.json({ message: "Review the purchase line.", errors: { "items.0.unit_cost": "Fixture cost error." } }, { status: 400 });
      }
      const purchase = target
        ? purchaseRecords.find((entry) => entry.purchase_id === Number(target))
        : { ...purchaseRecords[0], purchase_id: purchaseRecords.length + 1, reference_no: "PO-2026-00000" + (purchaseRecords.length + 1) };
      if (body.items) {
        Object.assign(purchase, body);
        purchase.supplier_name = suppliers.find((supplier) => supplier.supplier_id === body.supplier_id).supplier_name;
        purchase.items = body.items.map((line, index) => ({
          ...records.find((entry) => entry.item_id === line.item_id), ...line,
          purchase_item_id: index + 1, line_total: (Number(line.quantity) * Number(line.unit_cost) / Number(line.pricing_quantity)).toFixed(2),
          confirmed_received_quantity: "0", unconfirmed_received_quantity: "0",
          remaining_quantity: line.quantity,
        }));
        purchase.total_items = purchase.items.length;
        purchase.total_amount = purchase.items.reduce((sum, item) => sum + Number(item.line_total), 0).toFixed(2);
        purchase.delivery_progress = { completed_lines: 0, total_lines: purchase.total_items };
      }
      if (path[1] === "order") purchase.status = "ORDERED";
      if (path[1] === "cancel") purchase.status = "CANCELLED";
      purchase.revision = String(purchaseWrites.length).padStart(64, "0");
      const draft = purchase.status === "DRAFT";
      purchase.capabilities = { edit: draft, order: draft, cancel: draft || purchase.status === "ORDERED", receive_in_future: purchase.status === "ORDERED" };
      if (!target) purchaseRecords.unshift(purchase);
      data = purchase;
    }
    return Response.json({ success: true, data });
  }
  const confirmationsSent = [];
  let confirmed;
  let order;
  async function receiving(path, options) {
    assert(options.headers.Authorization === "Bearer test-session", "GRN authorization");
    const success = (data) => Response.json({ success: true, data });
    if (path.at(-1) === "history") return success(confirmed ? [confirmed] : []);
    if (path[0] === "stats") return success({ confirmed: 123, awaiting: 1, partial: 0, rejected: 0 });
    if (path[0] === "purchases") return success(path[1] ? order : [order]);
    if (path[0] === "confirm") {
      const body = JSON.parse(options.body);
      confirmationsSent.push(body);
      await new Promise((resolve) => setTimeout(resolve, 60));
      if (confirmationsSent.length === 1) {
        order = { ...order, status: "PARTIALLY_RECEIVED", revision: "b".repeat(64),
          items: [{ ...order.items[0], remaining_quantity: "8.00", confirmed_received_quantity: "2.00" }] };
        return Response.json({ message: "Receiving quantities changed.", code: "GRN_CHANGED", errors: { current: order } }, { status: 409 });
      }
      if (confirmationsSent.length === 2) {
        confirmed = { ...order, goods_receipt_id: 5, receipt_reference: "GRN-TEST-5", status: "CONFIRMED",
          items: [{ ...order.items[0], ...body.items[0], accepted_quantity: "4.00" }], movements: ["77"],
          received_at: body.received_at, confirmed_at: body.received_at, received_by_name: user.full_name,
          confirmed_by_name: user.full_name, has_rejections: true, item_count: 1 };
        throw new TypeError("Response lost");
      }
      return success(confirmed);
    }
    if (path[0] === "83") return success({ receipt_reference:"GRN-MOCK-83", supplier_name:"Fixture supplier",
      warehouse_name:"Central Warehouse", status:"CONFIRMED", movements:["9007199254740993"], items:[],
      received_at:overview.retrieved_at, confirmed_at:overview.retrieved_at, received_by_name:"Alex", confirmed_by_name:"Alex" });
    if (path[0]) return success(confirmed);
    await new Promise((resolve) => setTimeout(resolve, 80));
    return success({ receipts: confirmed ? [confirmed] : [], limit: 20, total: confirmed ? 1 : 0 });
  }
  const balances = [
    ["Fixture bakery balance", "2.00", "pcs", null, "IN_STOCK", "NOT_APPLICABLE"],
    ["Fixture meal balance", "1.00", "pcs", null, "IN_STOCK", "NOT_APPLICABLE"],
    ["Rice flour", "0.00", "kg", "25.00", "OUT_OF_STOCK"],
    ["Granulated sugar", "12.50", "kg", "12.50", "LOW_STOCK"],
    ["Whole milk", "8.25", "L", "10.00", "LOW_STOCK"],
    ["Recycled paper packaging rolls", "5120.50", "pcs", null, "IN_STOCK", "NOT_CONFIGURED"],
    ["Sunflower oil", "9.00", "L", "0.00", "IN_STOCK"],
  ].map(([item_name, quantity_on_hand, unit, minimum_quantity, stock_status, threshold_state = "CONFIGURED"], i) => ({
    item_id: i + 1, item_code: "WH-" + (i + 1), item_name, quantity_on_hand, unit, minimum_quantity,
    stock_status, threshold_state, is_active: i !== 6, shortfall: i === 3 ? "0.00" : i === 4 ? "1.75" : null,
  }));
  const overview = {
    warehouse, retrieved_at: new Date().toISOString(), items: balances, alerts: balances.slice(2, 5),
    warnings: [balances[5]], stats: { inventory_items: 7, in_stock: 4, low_stock: 2, out_of_stock: 1,
      missing_records: 2, threshold_warnings: 1, stock_alerts: 3 },
  };
  let inventoryResponse = () => Response.json({ success: true, data: overview });
  const queries = [];
  let overviewCalls = 0;
  let detailsFailure = true;
  let stale;
  let noBalances = false;
  let shrunk = false;
  const stock = balances.map((row) => ({ ...row, unit_abbreviation: row.unit, has_stock_balance: true,
    category_name: "Test category", item_type: "RAW_MATERIAL", unit_name: "Litres", difference_from_minimum: "-1.75" }));
  const missing = { ...stock[0], item_id: 8, item_code: "WH-8", item_name: "Missing balance",
    quantity_on_hand: null, stock_status: "NO_BALANCE_RECORDED", has_stock_balance: false };
  const movementQueries = [];
  let summaries = 0, failedDetail = false, late;
  function movementResponse(address, signal) {
    const reply = data => Response.json({ data: { warehouse, retrieved_at:overview.retrieved_at, ...data } });
    const endpoint = address.pathname.split("/").at(-1);
    if (endpoint === "summary") {
      summaries++;
      return reply({ summary:{total:11,incoming:11,outgoing:0,invalid_count:0},
        movement_types:["PURCHASE_RECEIPT","OPENING_BALANCE","FUTURE_TYPE"], reference_types:["GOODS_RECEIPT","OPENING_BALANCE",null] });
    }
    const allowed = session.default_dashboard_route !== "/dashboard/inventory";
    const rows = Array.from({length:11},(_,index) => ({
      ...stock[4], movement_id:String(9007199254740993n-BigInt(index)), quantity_change:"1250.50",
      direction:"INCOMING", item_is_active:true, item_name:index===2?"Very long packaging material name for shelf storage":"Whole milk",
      created_at:"2026-12-01T18:30:00Z", performed_by_name:"Alex Morgan",
      movement_type:index===2?"FUTURE_TYPE":index<2?"PURCHASE_RECEIPT":"OPENING_BALANCE",
      reference_type:index===2?null:index<2?"GOODS_RECEIPT":"OPENING_BALANCE",
      reference_state:index===2?"NO_TYPE":index===1?"UNRESOLVED":index===0?"RESOLVED":"OPENING_BALANCE",
      reference_id:index<2?83:null, receipt_reference:!index && allowed?"GRN-MOCK-83":null, can_view_receipt:!index && allowed,
    }));
    if (endpoint !== "movements") {
      if (!failedDetail) {
        failedDetail = true;
        return new Promise(resolve => setTimeout(() => resolve(Response.json({}, {status:503})),100));
      }
      return reply({ movement:rows.find(m=>m.movement_id===endpoint) });
    }
    const q = Object.fromEntries(address.searchParams);
    movementQueries.push(q);
    const page = Number(q.page), limit = Number(q.limit);
    const total = q.direction === "OUTGOING" || q.item_id && q.item_id !== "5" ? 0 : rows.length;
    const response = reply({ movements:total ? rows.slice((page-1)*limit,page*limit) : [],
      pagination:{ page,limit,total,total_pages:Math.ceil(total/limit),has_next:page*limit<total,has_previous:page>1 } });
    if (q.search === "late") return new Promise(resolve => { late = { signal, finish:()=>resolve(response) }; });
    return response;
  }
  function browse(address, signal) {
    if (address.pathname.includes("/movements")) return movementResponse(address,signal);
    const base = { warehouse, retrieved_at: overview.retrieved_at };
    const reply = (data) => Response.json({ success: true, data: { ...base, ...data } });
    if (address.pathname.endsWith("/options")) return reply({ categories: [{ category_id: 1, category_name: "Test category" }] });
    if (!address.pathname.endsWith("/items")) {
      if (detailsFailure) {
        detailsFailure = false;
        return new Promise(resolve => setTimeout(() => resolve(Response.json({}, { status: 503 })), 100));
      }
      return reply({ item: [...stock, missing].find(i => address.pathname.endsWith("/" + i.item_id)) });
    }
    const q = Object.fromEntries(address.searchParams);
    queries.push(q);
    const page = Number(q.page);
    const limit = Number(q.limit);
    let items = noBalances ? [] : q.stock_status === "NO_BALANCE_RECORDED" ? [missing] : stock;
    if (q.search) items = items.filter(i => i.item_name.toLowerCase().includes(q.search.toLowerCase()));
    const total = q.sort === "stock_priority" && !noBalances && !shrunk ? 11 : items.length;
    if (total === 11) items = [...items, ...[11,12,13,14].map(item_id => ({ ...stock[0], item_id, item_name: "Extra " + item_id }))];
    const response = reply({ items: items.slice((page - 1) * limit, page * limit),
      pagination: { page, limit, total, total_pages: Math.ceil(total / limit), has_previous: page > 1, has_next: page * limit < total } });
    if (q.search === "Rice") return new Promise(resolve => { stale = { signal, finish: () => resolve(response) }; });
    return response;
  }
  let purchaseStatsCalls = 0;
  window.fetch = async (url, options) => {
    const address = new URL(url, location.href);
    const path = address.pathname.split("/").filter(Boolean);
    if (path.includes("auth")) return Response.json(session);
    const collection = path.at(path.indexOf("procurement-inventory") + 1);
    if (collection === "inventory") {
      assert(options.headers.Authorization === "Bearer test-session", "Inventory request");
      if (path.at(-1) !== "overview") return browse(address, options.signal);
      overviewCalls++;
      return inventoryResponse();
    }
    if (collection === "purchases" && path.at(-1) === "stats") purchaseStatsCalls++;
    if (collection === "goods-receipts") return receiving(path.slice(path.indexOf(collection) + 1), options);
    const id = Number(path[path.indexOf(collection) + 1]);
    let data;
    if (collection === "purchases") return purchasing(path.slice(path.indexOf("purchases") + 1), address.searchParams, options);
    if (collection === "suppliers") {
      const method = options?.method ?? "GET";
      const supplier = suppliers.find((entry) => entry.supplier_id === id);
      if (method === "GET" && id) data = snapshot(supplier);
      else if (method === "GET") {
        data = suppliers.map((entry) => {
          const active = savedItems(entry.supplier_id).filter((item) => item.is_active);
          const available = active.filter((item) => item.item_is_active && item.item_is_eligible);
          return {
            ...entry, supplied_items_summary: {
              active_count: active.length, available_count: available.length,
              item_types: [...new Set(available.map((item) => item.item_type))],
            },
          };
        });
      } else if (method === "PATCH") {
        supplier.is_active = path.at(-1) === "activate";
        data = supplier;
      } else {
        const payload = JSON.parse(options.body);
        assert(options.headers.Authorization === "Bearer test-session", "Missing price write authorization");
        supplierWrites.push(payload);
        if (method === "POST") {
          if (suppliers.some((entry) => entry.supplier_name === payload.supplier_name)) {
            return Response.json({ message: duplicateMessage }, { status: 409 });
          }
          data = makeSupplier(suppliers.length + 1, payload.supplier_name, payload.contact_number);
          suppliers.push(data);
          saveMappings(data.supplier_id, payload.supplied_items);
        } else {
          if (payload.supplied_items_revision !== snapshot(supplier).supplied_items_revision) {
            return Response.json({ message: "Stale revision" }, { status: 409 });
          }
          const { supplied_items, supplied_items_revision: _revision, ...contact } = payload;
          if (path.at(-1) !== "items") Object.assign(supplier, contact);
          saveMappings(id, supplied_items);
          data = path.at(-1) === "items" ? snapshot(supplier) : supplier;
        }
      }
    }
    if (collection === "categories") data = [{ category_id: 1, category_name: "Bakery Products" }];
    if (collection === "units") data = [{ unit_id: 1, unit_name: "Kilogram", abbreviation: "kg" }];
    if (collection === "items") {
      const index = records.findIndex((item) => item.item_id === id);
      const method = options?.method ?? "GET";
      if (method === "GET") data = id ? records[index] : records;
      else {
        const payload = options.body ? JSON.parse(options.body) : null;
        writes.push({ method, payload });
        if (method === "PATCH") records[index].is_active = path.at(-1) === "activate";
        if (method === "PUT") {
          Object.assign(records[index], payload);
          if (Object.hasOwn(payload, "minimum_quantity")) records[index].threshold = payload.minimum_quantity;
        }
        if (method === "POST") {
          data = makeItem(records.length + 1, payload.item_name, payload.item_type, payload.minimum_quantity ?? null);
          records.push(data);
        } else data = records[index];
      }
    }
    return Response.json({ success: true, data });
  };

  const result = document.createElement("pre");
  result.id = "browser-test-result";
  document.documentElement.append(result);
  const assert = (test, failure) => { if (!test) throw new Error(failure); };
  const wait = async (lookup, description) => {
    for (let retry = 0; retry < 100; retry += 1) {
      const found = lookup();
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error("Timed out waiting for " + description + " at " + location.pathname +
      (dialog() ? " (" + dialog().textContent.trim().slice(0, 420) + ")" : ""));
  };
  const button = (label, root = document) => [...root.querySelectorAll("button")].find((node) => node.textContent.trim() === label);
  const click = async (label, root = document) => (await wait(() => button(label, root), label)).click();
  const tab = (label) => [...document.querySelectorAll(".tabs button")].find((node) => node.textContent.trim().startsWith(label));
  const row = (name) => [...document.querySelectorAll("tbody tr")].find((node) => node.cells[0].textContent.includes(name));
  const dialog = () => document.querySelector('[role="dialog"]');
  const field = (label) => [...(dialog()?.querySelectorAll("label") ?? [])]
    .find((node) => node.textContent.startsWith(label))?.querySelector("input, select, textarea");
  const threshold = () => field("Minimum threshold");
  const change = (element, value) => {
    const prototype = Object.getPrototypeOf(element);
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(element, value);
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  };
  const close = () => wait(() => !dialog(), "dialog to close");
  const contact = (name) => row(name)?.cells[1].textContent;
  const includes = (root, text) => root?.textContent.includes(text);
  const option = (label, text) => [...(field(label)?.options ?? [])].find((entry) => entry.textContent.includes(text));
  const action = async (name, label) => {
    const supplierRow = await wait(() => row(name), name);
    supplierRow.querySelector("summary").click();
    await click(label, supplierRow);
  };
  const itemButton = (name) => dialog()?.querySelector(`[aria-label="${name}"]`);
  async function selectItem(type, item) {
    const typeOption = await wait(() => option("Item Type", type), type);
    change(field("Item Type"), typeOption.value);
    const itemOption = await wait(() => option("Specific Item", item), item);
    change(field("Specific Item"), itemOption.value);
  }

  async function checkSuppliers() {
    const dash = String.fromCharCode(8212);
    await wait(() => row("Fixture supplier"), "Supplier table");
    assert(contact("Fixture supplier") === "+94 77 330 0700", "Mobile display was not formatted");
    const contactCell = row("Fixture supplier").cells[1];
    assert(getComputedStyle(contactCell).whiteSpace === "nowrap", "Contact number can wrap");
    assert(getComputedStyle(contactCell.closest(".table-wrap")).overflowX === "auto", "Supplier table lost horizontal scrolling");
    assert(contact("Fixture landline") === "+94 11 234 5678", "Landline display was not formatted");
    assert(contact("Fixture foreign") === "+1 (212) 555-0199", "Foreign number was changed");
    assert(contact("Fixture empty") === dash && contact("Fixture legacy") === dash, "Contact placeholder was lost");
    assert(includes(row("Fixture supplier"), "Unavailable"), "Unavailable summary is missing");
    assert(includes(row("Fixture empty"), "Not assigned"), "Empty summary is missing");
    await click("Unavailable", row("Fixture supplier"));
    await wait(() => includes(dialog(), "Historical meals"), "Historical details");
    assert(includes(dialog(), "Not configured"), "Missing price shown as zero");
    assert(includes(dialog(), "Ineligible for external purchasing"), "Ineligible item status is missing");
    assert(includes(dialog(), "Inactive Item Master item"), "Inactive Item Master status is missing");
    const closeButton = dialog().querySelector('[aria-label="Close"]');
    const detailsRegion = dialog().querySelector('[aria-label="Saved mappings"]');
    assert(document.activeElement === closeButton, "Details dialog did not receive focus");
    closeButton.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }));
    assert(document.activeElement === detailsRegion, "Details dialog did not contain keyboard focus");
    detailsRegion.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await close();
    await action("Fixture supplier", "Manage Supplied Items");
    await wait(() => includes(dialog(), "Inactive mappings"), "Historical mappings");
    assert(!itemButton("Reactivate Fixture inactive raw"), "Inactive item can be reactivated");
    assert(itemButton("Remove Fixture meal"), "Unavailable active mapping cannot be removed");
    assert(!field("Contact number"), "Manage showed supplier contact controls");
    itemButton("Reactivate Fixture juice").click();
    await click("Save changes", dialog());
    await wait(() => includes(dialog(), "non-negative cost"), "Reactivation requires a price");
    change(itemButton("Price for quantity for Fixture juice"), "39.95");
    await click("Save changes", dialog());
    await close();
    assert(supplierWrites.at(-1).supplied_items.find((i) => i.item_id === 5).unit_cost === "39.95", "Missing price was not saved");
    await action("Fixture supplier", "Manage Supplied Items");
    await wait(() => itemButton("Remove Fixture juice"), "Reopened management form");
    await click("Cancel", dialog());
    await close();
    const search = document.querySelector('input[placeholder^="Search suppliers"]');
    const status = document.querySelector('[aria-label="Filter suppliers by status"]');
    for (const query of ["077-330-0700", "+94 77 330 0700"]) {
      change(search, query);
      await wait(() => !row("Fixture landline"), "Phone search results");
      assert(row("Fixture supplier"), "Phone search lost the matching supplier");
    }
    change(status, "inactive");
    await wait(() => !row("Fixture supplier"), "Status filter combined with search");
    change(search, "");
    await wait(() => row("Fixture landline"), "Inactive supplier");
    assert(!row("Fixture supplier"), "Status filter showed an active supplier");
    change(status, "all");

    await click("Add supplier");
    await wait(() => field("Contact number"), "Supplier form");
    change(field("Supplier / business name"), "New fixture supplier");
    change(field("Contact number"), "077-123-4567");
    assert(field("Specific Item").disabled, "Item selection enabled before choosing a type");
    await click("Create supplier", dialog());
    await wait(() => includes(dialog(), "Add at least one supplied item"), "Minimum assignment validation");
    await selectItem("Raw Materials", "Fixture flour");
    assert(!option("Item Type", "Bakery") && !option("Item Type", "Prepared"), "Excluded types were selectable");
    assert(!option("Specific Item", "Fixture inactive raw"), "Inactive item was selectable");
    await click("Create supplier", dialog());
    await wait(() => includes(dialog(), "unfinished item"), "Unfinished selection warning");
    change(field("Item Type"), option("Item Type", "Beverages").value);
    assert(field("Specific Item").value === "", "Type change did not reset the item");
    await selectItem("Raw Materials", "Fixture flour");
    assert(field("Measurement Unit").readOnly && field("Measurement Unit").value === "kg", "Incorrect pricing unit");
    assert(field("Pricing Quantity").value === "1", "Missing default pricing quantity");
    change(field("Pricing Quantity"), "0");
    await click("Add to Supplied Items", dialog());
    await wait(() => includes(dialog(), "pricing quantity greater"), "Positive pricing quantity");
    change(field("Pricing Quantity"), "5");
    for (const price of ["", "-1", "0.001", "abc"]) {
      change(field("Price for Quantity"), price);
      await click("Add to Supplied Items", dialog());
      await wait(() => includes(dialog(), "non-negative cost"), "Supplier price validation");
    }
    change(field("Price for Quantity"), "250.00");
    change(field("Item Description"), "  Flour bags  ");
    await click("Add to Supplied Items", dialog());
    change(field("Item Type"), option("Item Type", "Raw Materials").value);
    assert(!option("Specific Item", "Fixture flour"), "Duplicate item remained selectable");
    await selectItem("Beverages", "Fixture beverage");
    change(field("Price for Quantity"), "0");
    await click("Add to Supplied Items", dialog());
    change(itemButton("Description for Fixture beverage"), " 500 ml\n 24 per case ");
    await click("Create supplier", dialog());
    await close();
    await wait(() => contact("New fixture supplier") === "+94 77 123 4567", "Created number display");
    assert(supplierWrites.at(-1).contact_number === "0771234567", "Create sent the display format");
    assert(supplierWrites.at(-1).supplied_items.length === 2, "Create lost an assignment");
    assert(supplierWrites.at(-1).supplied_items[1].item_description === "500 ml\n 24 per case", "Description formatting was lost");
    const newRow = row("New fixture supplier");
    assert(includes(newRow, "2 items") && includes(newRow, "Beverages, Raw Materials"), "Summary was inaccurate");

    await click("2 items", newRow);
    await wait(() => includes(dialog(), "250.00 / 5 kg") && /LKR\s0\.00 \/ 1 kg/.test(dialog().textContent), "Registered price details");
    dialog().querySelector('[aria-label="Close"]').click();
    await close();
    await action("New fixture supplier", "Edit");
    await wait(() => field("Contact number"), "Supplier Edit form");
    assert(field("Contact number").value === "0771234567", "Edit used the table display value");
    assert(itemButton("Description for Fixture flour").value === "Flour bags", "Saved assignment did not load");
    assert(itemButton("Price for quantity for Fixture flour").value === "250.00", "Edit lost price");
    assert(itemButton("Pricing quantity for Fixture flour (kg)").value === "5", "Edit lost quantity");
    change(itemButton("Pricing quantity for Fixture beverage (kg)"), "0.5");
    change(itemButton("Price for quantity for Fixture beverage"), "12.50");
    change(field("Contact number"), "011 987 6543");
    itemButton("Remove Fixture flour").click();
    await click("Save changes", dialog());
    await close();
    await wait(() => contact("New fixture supplier") === "+94 11 987 6543", "Updated number display");
    assert(supplierWrites.at(-1).contact_number === "0119876543", "Edit sent the display format");
    assert(supplierWrites.at(-1).supplied_items.length === 1, "Removed item was still active");

    await action("New fixture supplier", "Manage Supplied Items");
    await wait(() => itemButton("Reactivate Fixture flour"), "Removed mapping");
    itemButton("Reactivate Fixture flour").click();
    await wait(() => itemButton("Description for Fixture flour")?.value === "Flour bags", "Restored description");
    assert(itemButton("Price for quantity for Fixture flour").value === "250.00", "Reactivation lost price");
    assert(itemButton("Price for quantity for Fixture beverage").value === "12.50", "Edit did not save price");
    assert(itemButton("Pricing quantity for Fixture flour (kg)").value === "5", "Reactivation lost basis");
    assert(itemButton("Pricing quantity for Fixture beverage (kg)").value === "0.5", "Edit lost fractional basis");
    change(itemButton("Pricing quantity for Fixture flour (kg)"), "25");
    assert(includes(dialog(), "250.00 / 25 kg"), "Revised quotation missing");
    change(itemButton("Price for quantity for Fixture flour"), "245");
    records.push(makeItem(8, "Fixture new cleaner", "CLEANING_SUPPLY", null));
    await click("Refresh available items", dialog());
    await selectItem("Cleaning Supplies", "Fixture new cleaner");
    change(field("Price for Quantity"), "25");
    await click("Add to Supplied Items", dialog());
    await click("Save changes", dialog());
    await close();
    assert(supplierWrites.at(-1).supplied_items.find((i) => i.item_id === 1).pricing_quantity === "25", "Manage lost quantity");
    assert(!Object.hasOwn(supplierWrites.at(-1), "contact_number"), "Manage sent contact information");
    await wait(() => includes(row("New fixture supplier"), "3 items"), "Updated mapping summary");
    assert(contact("New fixture supplier") === "+94 11 987 6543", "Manage changed contact information");
    for (const label of ["Deactivate", "Activate"]) {
      await action("New fixture supplier", label);
      await wait(() => includes(row("New fixture supplier"), label === "Deactivate" ? "Inactive" : "Active"), "Supplier status action");
      assert(includes(row("New fixture supplier"), "3 items"), "Status action lost supplied item summary");
    }

    await click("Add supplier");
    await wait(() => field("Contact number"), "Duplicate supplier form");
    change(field("Supplier / business name"), "New fixture supplier");
    change(field("Contact number"), "+94119876543");
    await selectItem("Beverages", "Fixture juice");
    change(field("Price for Quantity"), "10");
    await click("Add to Supplied Items", dialog());
    await click("Create supplier", dialog());
    await wait(() => dialog()?.textContent.includes(duplicateMessage), "Duplicate validation message");
    await click("Cancel", dialog());
    await close();
  }

  function checkThresholdTooltip(name, type) {
    const cell = row(name).cells[4];
    const trigger = cell.querySelector("button");
    const tooltip = document.getElementById(trigger.getAttribute("aria-describedby"));
    assert(cell.innerText.trim() === "N/A", "Excluded threshold was shown");
    assert(getComputedStyle(trigger.parentElement).color === "rgb(97, 97, 97)", "N/A is not muted");
    assert(tooltip.getAttribute("role") === "tooltip", "Info button has no accessible tooltip");
    assert(tooltip.textContent.trim() === `Minimum stock thresholds are not applicable to ${type}.`, "Wrong threshold explanation");
    assert(!tooltip.matches(":popover-open"), "Tooltip was initially open");
    trigger.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    assert(tooltip.matches(":popover-open"), "Mouse hover did not open the tooltip");
    trigger.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" }));
    assert(!tooltip.matches(":popover-open"), "Pointer exit did not close the tooltip");
    const tableWrap = cell.closest(".table-wrap");
    const triggerBounds = trigger.getBoundingClientRect();
    const previousScroll = tableWrap.scrollTop;
    tableWrap.style.maxHeight = `${triggerBounds.height + 4}px`;
    tableWrap.scrollTop = previousScroll + triggerBounds.top - tableWrap.getBoundingClientRect().top - 2;
    trigger.focus({ preventScroll: true });
    assert(tooltip.matches(":popover-open"), "Keyboard focus did not open the tooltip");
    const popupBounds = tooltip.getBoundingClientRect();
    const buttonBounds = trigger.getBoundingClientRect();
    assert(Math.min(Math.abs(popupBounds.top - buttonBounds.bottom), Math.abs(popupBounds.bottom - buttonBounds.top)) < 2,
      "Tooltip is not anchored to the info button");
    const popupCenterY = popupBounds.y + popupBounds.height / 2;
    const tableBounds = tableWrap.getBoundingClientRect();
    assert(popupCenterY < tableBounds.top || popupCenterY > tableBounds.bottom, "Tooltip clipping check did not cross the table edge");
    assert(document.elementFromPoint(popupBounds.x + popupBounds.width / 2, popupCenterY) === tooltip,
      "Tooltip is obscured");
    trigger.blur();
    tableWrap.style.maxHeight = "";
    tableWrap.scrollTop = previousScroll;
    assert(!tooltip.matches(":popover-open"), "Keyboard blur did not close the tooltip");
    trigger.click();
    assert(tooltip.matches(":popover-open"), "Tap activation did not open the tooltip");
    tooltip.hidePopover();
  }

  async function checkQuotationOverride() {
    change(field("Specific item"), "101");
    await click("Add item", dialog());
    const card = await wait(() => itemButton("Chilli Flakes"), "Chilli Flakes line");
    const order = () => field("Order Quantity (g)");
    const price = () => field("Actual Purchase Price");
    const basis = () => field("Pricing Quantity");
    const amount = () => field("Line Total");
    const summary = () => dialog().querySelector(".total-bar");
    const locked = () => price().readOnly && basis().readOnly && amount().readOnly && !order().readOnly;
    assert(locked() && includes(card, "250.00 / 100 g"), "Registered quotation was not locked");
    change(order(), "500");
    assert(amount().value.includes("1,250.00"), "Incorrect initial line total");
    await click("Override Quotation", card);
    assert(!price().readOnly && !basis().readOnly && amount().readOnly, "Editing did not unlock only quotation fields");
    assert(basis().value === "100.00", "Override lost original decimal text");
    for (const raw of ["", "5000.", "5000.50"]) {
      change(basis(), raw);
      assert(basis().value === raw, "Reformatted editable quantity");
    }
    assert(field("Actual Purchase Price (LKR) for 5,000.5 g"), "Missing grouped pricing quantity");
    change(basis(), "100.00");
    change(price(), "230");
    assert(field("Line Total (Preview)").value.includes("1,150.00") && includes(summary(), "1,250.00"), "Preview leaked into applied total");
    assert(includes(card, "250.00 / 100 g") && includes(dialog(), "Apply or cancel all quotation changes"), "Missing edit guidance");
    assert(button("Save draft", dialog()).disabled && button("Place order", dialog()).disabled, "Submission buttons enabled during override");
    dialog().querySelector("form").requestSubmit();
    await click("Place order", dialog());
    assert(!purchaseWrites.length, "Submission handler accepted an unresolved override");
    await click("Apply Quotation", card);
    assert(locked() && includes(summary(), "1,150.00") && /-LKR\s100\.00/.test(card.textContent), "Applied comparison failed");
    await click("Override Quotation", card);
    change(price(), "210");
    assert(amount().value.includes("1,050.00"), "Second preview failed");
    await click("Cancel", card);
    assert(locked() && price().value === "230" && amount().value.includes("1,150.00"), "Cancel lost the applied price");
    await click("Use Registered Price", card);
    assert(locked() && order().value === "500" && amount().value.includes("1,250.00") && !button("Use Registered Price", card), "Registered reset failed");
    await click("Override Quotation", card);
    change(order(), "100");
    change(basis(), "20");
    assert(field("Actual Purchase Price (LKR) for 20 g"), "Temporary basis missing from label");
    await click("Cancel", card);
    assert(order().value === "100" && basis().value === "100", "Cancel changed the order quantity");
    await click("Override Quotation", card);
    for (const value of ["0", "-1", "1.001", "1e2"]) {
      change(basis(), value);
      assert(button("Apply Quotation", card).disabled && basis().getAttribute("aria-invalid") === "true", "Bad basis allowed");
    }
    change(basis(), "1");
    for (const value of ["", "-1", "NaN", "2.333", "999999999999.99"]) {
      change(price(), value);
      assert(button("Apply Quotation", card).disabled && price().getAttribute("aria-invalid") === "true", "Bad price or overflow allowed");
    }
    change(price(), "0");
    await click("Apply Quotation", card);
    assert(locked() && amount().value.endsWith("0.00"), "Explicit zero override failed");
    await click("Override Quotation", card);
    change(price(), "42");
    await click("Use Registered Price", card);
    assert(locked() && price().value === "250.00" && basis().value === "100", "Reset retained temporary terms");
    assert(!purchaseWrites.length, "Local override wrote to API");
    itemButton("Remove Chilli Flakes").click();
    await wait(() => !itemButton("Chilli Flakes"), "Removed quotation");
  }

  async function checkPurchasing() {
    records.push({ ...makeItem(101, "Chilli Flakes", "RAW_MATERIAL", null), unit: "g" });
    const supplier = suppliers.find((entry) => entry.supplier_name === "New fixture supplier");
    saveMappings(3, [{ item_id: 1, pricing_quantity: "100.00", unit_cost: "0.00" }]);
    saveMappings(supplier.supplier_id, [
      { item_id: 101, pricing_quantity: "100.00", unit_cost: "250.00" },
      { item_id: 1, item_description: "Flour sacks", pricing_quantity: "5.00", unit_cost: "700.00" },
      { item_id: 4, item_description: "Water case", pricing_quantity: "3.00", unit_cost: null },
      { item_id: 2, item_description: "Excluded bread" },
      { item_id: 3, item_description: "Excluded meal" },
      { item_id: 6, item_description: "Inactive catalog entry" },
    ]);
    await click("Purchasing");
    await wait(() => row("PO-2026-000001"), "API purchase row");
    assert(document.body.textContent.includes("Fully received"), "Dashboard statistics missing");
    await click("New purchase");
    assert(field("Warehouse").readOnly && field("Warehouse").value === "Central Warehouse", "Warehouse is editable or missing");
    assert(field("Recorded by").value === user.full_name, "Recorder did not load");
    assert(!option("Supplier", "Fixture landline"), "An inactive supplier can be selected");
    change(field("Search suppliers"), "New fixture");
    assert(!option("Supplier", "Fixture empty"), "Supplier search did not filter");
    change(field("Supplier"), String(supplier.supplier_id));
    await wait(() => option("Specific item", "Fixture flour"), "Supplier's eligible flour");
    assert(!option("Specific item", "Fixture bread") && !option("Specific item", "Fixture meal") && !option("Specific item", "Fixture inactive raw"), "An excluded item can be selected");
    await checkQuotationOverride();
    change(field("Item type"), "BEVERAGE");
    assert(!option("Specific item", "Fixture flour"), "Item type did not filter");
    change(field("Item type"), "");
    change(field("Search items"), "TEST-1");
    change(field("Specific item"), "1");
    await click("Add item", dialog());
    assert(includes(dialog(), "Flour sacks") && field("Order Quantity (kg)"), "Unit or supplier description missing");
    assert(field("Actual Purchase Price").value === "700.00" && field("Line Total").value.includes("140.00"), "Below-basis preview failed");
    assert(!option("Specific item", "Fixture flour"), "Duplicate item remained selectable");
    change(field("Search items"), "");
    change(field("Specific item"), "4");
    await click("Add item", dialog());
    assert(includes(dialog(), "Water case"), "Second item was not added");
    const beverage = itemButton("Fixture beverage");
    const flour = itemButton("Fixture flour");
    const manual = beverage.querySelectorAll("input")[2];
    assert(manual.value === "" && !manual.readOnly && includes(beverage, "Not configured"), "Missing price defaulted");
    assert(field("Actual Purchase Price").readOnly && !button("Use Registered Price", beverage), "Manual entry unlocked flour or allowed reset");
    await click("Cancel", beverage);
    await click("Save draft", dialog());
    assert(!purchaseWrites.length && manual.readOnly, "Empty actual cost submitted");
    await click("Enter Quotation", beverage);
    change(manual, "15");
    await click("Override Quotation", flour);
    change(field("Actual Purchase Price"), "650");
    await click("Apply Quotation", beverage);
    assert(manual.readOnly && !field("Actual Purchase Price").readOnly && includes(dialog().querySelector(".total-bar"), "145.00"), "Cross-line apply");
    await click("Override Quotation", beverage);
    change(manual, "10");
    await click("Cancel", flour);
    assert(manual.value === "10" && !manual.readOnly && button("Save draft", dialog()).disabled, "Cross-line cancel");
    await click("Override Quotation", flour);
    change(field("Actual Purchase Price"), "680");
    itemButton("Remove Fixture beverage").click();
    await wait(() => !includes(dialog(), "Water case"), "Removed item");
    assert(field("Actual Purchase Price").value === "680" && !field("Actual Purchase Price").readOnly, "Removal lost another edit");
    await click("Cancel", flour);
    assert(!button("Save draft", dialog()).disabled, "Removed edit still blocks saving");
    await click("Override Quotation", flour);
    change(field("Search suppliers"), "");
    confirmAnswer = false;
    change(field("Supplier"), "4");
    assert(field("Supplier").value === String(supplier.supplier_id) && field("Order Quantity (kg)"), "Supplier change discarded lines without consent");
    assert(!field("Pricing Quantity").readOnly, "Declined supplier change lost editing session");
    confirmAnswer = true;
    change(field("Supplier"), "4");
    await wait(() => includes(dialog(), "has no eligible items"), "Supplier empty state");
    assert(!field("Order Quantity (kg)"), "Supplier switch did not clear old lines");
    change(field("Supplier"), "3");
    await wait(() => option("Specific item", "Fixture flour"), "Second supplier's flour");
    change(field("Specific item"), "1");
    await click("Add item", dialog());
    assert(field("Actual Purchase Price").value === "0.00" && field("Pricing Quantity").value === "100", "Explicit zero or supplier switch failed");
    assert(field("Actual Purchase Price").readOnly, "Supplier switch leaked editing state");
    await click("Override Quotation", dialog());
    change(field("Actual Purchase Price"), "1");
    await click("Apply Quotation", dialog());
    await click("Use Registered Price", dialog());
    assert(field("Actual Purchase Price").value === "0.00", "Registered zero was not restored");
    change(field("Supplier"), String(supplier.supplier_id));
    await wait(() => option("Specific item", "Fixture flour"), "Flour after supplier change");
    change(field("Specific item"), "1");
    await click("Add item", dialog());
    change(field("Order Quantity (kg)"), "12");
    assert(field("Line Total").value.includes("1,680.00"), "Nonmultiple preview failed");
    await click("Override Quotation", dialog());
    change(field("Actual Purchase Price"), "650");
    assert(field("Line Total").value.includes("1,560.00"), "Override preview failed");
    change(field("Pricing Quantity"), "2");
    await click("Apply Quotation", dialog());
    await wait(() => includes(dialog(), "differs from"), "Price difference");
    await click("Use Registered Price", dialog());
    assert(field("Actual Purchase Price").value === "700.00" && field("Pricing Quantity").value === "5", "Restore price failed");
    change(field("Order Quantity (kg)"), "10");
    await click("Override Quotation", dialog());
    change(field("Actual Purchase Price (LKR)"), "3.50");
    await click("Apply Quotation", dialog());
    saveMappings(supplier.supplier_id, [{ item_id: 1, pricing_quantity: "10", unit_cost: "260.00" }]);
    await click("Refresh available items", dialog());
    await wait(() => includes(dialog(), "260.00 / 10 kg"), "Updated price comparison");
    assert(field("Actual Purchase Price").value === "3.50", "Refresh replaced user cost");
    assert(field("Line Total").value.includes("7.00") && dialog().querySelector(".total-bar").textContent.includes("7.00"), "Preview amount is wrong");
    confirmAnswer = false;
    await click("Cancel", dialog());
    assert(field("Line Total"), "Unsaved purchase was discarded");
    const priorSidebarConfirmation = confirmations.length;
    await click("Suppliers & Items");
    await wait(() => confirmations.length > priorSidebarConfirmation, "Blocked sidebar navigation");
    assert(field("Line Total"), "Sidebar navigation discarded the unsaved purchase");
    await click("Sign out");
    assert(localStorage.getItem("token") === "test-session" && field("Line Total"), "Sign-out discarded the unsaved purchase");
    const previousConfirmationCount = confirmations.length;
    history.back();
    await wait(() => confirmations.length > previousConfirmationCount && location.pathname === "/purchases", "Cancelled browser back");
    assert(field("Order Quantity (kg)")?.value === "10", "Browser back discarded the unsaved purchase");
    await click("Place order", dialog());
    assert(!purchaseWrites.length && confirmations.at(-1).includes("cannot be edited"), "Order confirmation was skipped");
    confirmAnswer = true;
    rejectPurchase = true;
    const submit = button("Save draft", dialog());
    submit.click();
    submit.click();
    await wait(() => includes(dialog(), "Fixture cost error."), "Field API error");
    assert(purchaseWrites.length === 1, "Duplicate draft request");
    const [submitted] = purchaseWrites[0].body.items;
    assert(Object.keys(submitted).sort().join() === "item_id,pricing_quantity,quantity,unit_cost"
      && submitted.quantity === "10" && submitted.pricing_quantity === "5.00" && submitted.unit_cost === "3.50", "Locked quotation payload changed");
    await click("Save draft", dialog());
    await wait(() => includes(dialog(), "PO-2026-000002") && button("Edit draft", dialog()), "Draft detail");
    assert(includes(dialog(), "Fixture Recorder") && includes(dialog(), "7.00"), "Saved detail missing amount or recorder");
    saveMappings(supplier.supplier_id, [{ item_id: 1, pricing_quantity: "7", unit_cost: "280.00" }]);
    await click("Edit draft", dialog());
    await wait(() => field("Actual Purchase Price (LKR)")?.value === "3.50" && button("Save draft", dialog())?.disabled === false, "Editable draft line");
    assert(field("Pricing Quantity").value === "5" && includes(dialog(), "280.00 / 7 kg") && includes(dialog(), "differs from"), "Draft price comparison missing");
    assert(field("Actual Purchase Price").readOnly && field("Pricing Quantity").readOnly, "Draft quotation unlocked");
    saveMappings(supplier.supplier_id, [{ item_id: 1, pricing_quantity: "7", unit_cost: null }]);
    await click("Cancel", dialog());
    await click("Edit draft", dialog());
    await wait(() => includes(dialog(), "Not configured"), "Unpriced draft supplier");
    assert(field("Actual Purchase Price").readOnly && field("Line Total").value.includes("7.00"), "Missing registered price changed draft");
    await click("Override Quotation", dialog());
    change(field("Actual Purchase Price (LKR)"), "4.25");
    confirmAnswer = false;
    dialog().querySelector('[aria-label="Close"]').click();
    await wait(() => confirmations.at(-1)?.includes("Discard unsaved"), "Temporary edit close warning");
    assert(field("Actual Purchase Price").value === "4.25", "Close lost temporary draft price");
    confirmAnswer = true;
    await click("Apply Quotation", dialog());
    await click("Save draft", dialog());
    await wait(() => includes(dialog(), "8.50") && button("Edit draft", dialog()), "Updated detail");
    assert(purchaseWrites.at(-1).method === "PUT" && purchaseWrites.at(-1).body.revision, "Draft revision was not submitted");
    await click("Place order", dialog());
    await wait(() => includes(dialog(), "Ordered") && includes(dialog(), "No confirmed receipts yet"), "Order placed");
    assert(includes(dialog(), "4.25 / 5 kg") && includes(dialog(), "8.50") && !includes(dialog(), "280.00"), "Order lost stored cost");
    assert(!button("Override Quotation", dialog()) && !button("Apply Quotation", dialog()), "Order exposed quotation controls");
    assert(!button("Edit draft", dialog()) && !button("Place order", dialog()), "Ordered actions stayed enabled");
    confirmAnswer = false;
    await click("Cancel purchase", dialog());
    assert(purchaseWrites.at(-1).action === "order", "Cancellation lacked confirmation");
    confirmAnswer = true;
    await click("Cancel purchase", dialog());
    await wait(() => includes(dialog(), "Cancelled") && !button("Cancel purchase", dialog()), "Purchase cancelled");
    await click("Close details", dialog());
    const search = document.querySelector('input[placeholder="Reference or supplier"]');
    change(search, "pur-absent");
    await wait(() => document.body.textContent.includes("No purchases match"), "Empty search");
    await click("Clear filters");
    await wait(() => row("PO-2026-000002"), "Cleared search");
    await click("Next");
    await wait(() => row("PO-2026-000001"), "Pagination");
    const status = [...document.querySelectorAll("label")].find((label) => label.textContent.startsWith("Status")).querySelector("select");
    change(status, "CANCELLED");
    await wait(() => row("PO-2026-000002"), "Status filter");
    assert(!row("PO-2026-000001"), "Status filter retained the wrong order");
    const filter = (label) => [...document.querySelectorAll("label")].find((entry) => entry.textContent.startsWith(label)).querySelector("input, select");
    change(filter("Supplier"), "1");
    await wait(() => document.body.textContent.includes("No purchases match"), "Supplier filter");
    await click("Clear filters");
    await wait(() => row("PO-2026-000002"), "Reset purchase filters");
    change(filter("Purchase date from"), "2099-01-01");
    await wait(() => document.body.textContent.includes("No purchases match"), "Purchase date filter");
    await click("Clear filters");
  }

  async function checkReceiving() {
    order = { ...purchaseRecords.find((p) => p.purchase_id === 1), total_lines: 1, outstanding_lines: 1,
      status: "ORDERED", revision: "a".repeat(64), items: [{ ...records[0], purchase_item_id: 1,
        quantity: "10.00", remaining_quantity: "10.00", confirmed_received_quantity: "0" }] };
    await click("Goods Receiving");
    await wait(() => includes(document.body, "Loading receipts"), "receipt loading");
    await wait(() => includes(document.body, "No receipts found"), "empty receipt dashboard");
    assert(includes(document.body, "123"), "Missing receipt statistics");
    await click("New Goods Receipt");
    await click("Inspect delivery");
    await wait(() => field("Delivered"), "delivery lines");
    await click("Receive All Outstanding");
    await wait(() => field("Delivered")?.value === "10.00", "receive all");
    await click("Review Goods Receipt");
    await wait(() => includes(dialog(), "Expected order status · Received"), "full delivery");
    const preview = (text) => [...dialog().querySelectorAll("p")].some((p) => p.textContent.trim() === text);
    assert(preview("Delivered 10"), "Delivery review retained trailing zeros");
    await click("Back to Edit");
    await wait(() => field("Delivered")?.value === "10.00", "preserved delivery");
    confirmAnswer = false;
    await click("Cancel", dialog());
    assert(field("Delivered") && confirmations.at(-1).includes("Discard"), "Discard protection");
    confirmAnswer = true;
    change(field("Delivered"), "11");
    await wait(() => includes(dialog(), "excess") && button("Review Goods Receipt").disabled, "over-acceptance");
    change(field("Delivered"), "5.00");
    change(field("Rejected"), "5");
    change(await wait(() => field("Rejection reason"), "conditional reason"), "DAMAGED_GOODS");
    await wait(() => !button("Review Goods Receipt").disabled, "valid rejection");
    await click("Review Goods Receipt");
    await wait(() => includes(dialog(), "no stock will be added"), "full rejection");
    await click("Back to Edit");
    change(await wait(() => field("Rejected"), "edit rejection"), "1.00");
    await wait(() => preview("Accepted 4") && preview("Remaining 6"), "partial quantities");
    await click("Review Goods Receipt");
    await click("Confirm Goods Receipt");
    await wait(() => includes(dialog(), "Receiving quantities changed") && preview("Remaining 4"), "stale revision");
    await click("Review Goods Receipt");
    const confirm = await wait(() => button("Confirm Goods Receipt"), "second confirmation");
    confirm.click();
    confirm.click();
    await wait(() => button("Retry confirmation"), "uncertain outcome");
    assert(confirmationsSent.length === 2 && button("Back to Edit").disabled, "Duplicate submission");
    const receiptLine = confirmationsSent[1].items[0];
    assert(receiptLine.delivered_quantity === "5.00" && receiptLine.rejected_quantity === "1.00", "Receipt payload changed");
    await click("Retry confirmation");
    await wait(() => includes(dialog(), "GRN-TEST-5") && includes(dialog(), "#77"), "confirmed receipt");
    assert(!field("Delivered") && JSON.stringify(confirmationsSent[1]) === JSON.stringify(confirmationsSent[2]), "Unsafe retry or editable receipt");
    assert(dialog().getBoundingClientRect().width <= innerWidth, "Receipt exceeds viewport");
    await click("View purchase " + order.reference_no);
    await wait(() => dialog()?.querySelector("summary")?.textContent.includes("GRN-TEST-5"), "purchase history");
    dialog().querySelector("summary").click();
    assert(includes(dialog(), "Damaged goods"), "Rejection history");
    await click("Close details");
    await wait(() => row("GRN-TEST-5"), "refreshed receipt list");
  }

  async function signIn() {
    await wait(() => document.querySelector('input[name="username"]'), "Sign-in form");
    change(document.querySelector('input[name="username"]'), user.username);
    change(document.querySelector('input[name="password"]'), "fixture-password");
    await click("Sign In");
  }

  const inventoryTab = "Central Inventory";
  const historyTabName = "Stock Movement History";
  const requestCounts = () => [overviewCalls, purchaseStatsCalls, queries.length, summaries, movementQueries.length].join();

  async function selectedTab(name) {
    const active = await wait(() => tab(name)?.getAttribute("aria-selected") === "true" && tab(name), name);
    const panel = document.getElementById(active.getAttribute("aria-controls"));
    const bar = active.parentElement;
    assert(panel.getClientRects().length && panel.getAttribute("aria-labelledby") === active.id, "Tab panel visibility");
    assert(bar.scrollWidth <= bar.clientWidth && document.documentElement.scrollWidth <= innerWidth, "Overview tab overflow");
    assert([...bar.children].every(node => node === active ||
      (node.tabIndex === -1 && !document.getElementById(node.getAttribute("aria-controls")).getClientRects().length)),
      "Inactive panel visible");
    return panel;
  }

  async function switchTab(name) {
    tab(name).click();
    return selectedTab(name);
  }

  async function checkMovements(root) {
    const card = root.querySelector(".movement-history");
    await wait(() => includes(card,"1–10 of 11 movements"),"initial movement history");
    if (innerWidth <= 620) {
      const cells=card.querySelector("tbody tr").cells;
      assert(cells[0].clientWidth>100 && cells[1].clientWidth>100,"Mobile history item or date too narrow");
    }
    assert(summaries === 1 && movementQueries.length === 1, "Duplicate first history requests");
    const initial = [overviewCalls,queries.length,summaries].join();
    const last = () => movementQueries.at(-1);
    const set = (key,value) => change(card.querySelector('[name="'+key+'"]'),value);
    const input = card.querySelector("input[type=search]");
    assert(includes(card,"+1,250.5 L") && includes(card,"Future Type") && includes(card,"Unresolved receipt"),"Movement labels");
    assert(includes(card,"Incoming 11") && includes(card,"Outgoing 0") && includes(card,"Alex Morgan"),"Movement summary");
    const before = movementQueries.length;
    change(input,"l");
    await new Promise(resolve=>setTimeout(resolve,40));
    change(input,"late");
    await wait(()=>late,"delayed search");
    assert(movementQueries.length===before+1,"History debounce");
    change(input," milk ");
    await wait(()=>last().search==="milk" && includes(card,"Alex Morgan"),"movement search");
    assert(late.signal.aborted,"Cancel obsolete movement request");
    const beforeSwitch = requestCounts();
    await switchTab(inventoryTab);
    await switchTab(historyTabName);
    assert(input.value === " milk " && input.isConnected && beforeSwitch === requestCounts(), "History search lost");
    late.finish();
    change(input,"");
    await wait(()=>!last().search,"clear movement search");
    set("direction","OUTGOING");
    await wait(()=>includes(card,"No outgoing movements"),"empty outgoing history");
    card.querySelector("summary").click();
    for (const [key,value] of Object.entries({direction:"INCOMING",movement_type:"FUTURE_TYPE",
      reference_type:"missing",from_date:"2026-12-02",to_date:"2026-12-03",movement_sort:"oldest"})) {
      set(key,value);
      await wait(()=>key==="reference_type"?last().missing_reference_type==="true":
        last()[key==="movement_sort"?"sort":key]===value,key);
    }
    assert(last().direction==="INCOMING" && last().from_date && last().movement_type,"combined movement filters");
    assert(document.documentElement.scrollWidth<=innerWidth,"movement filter overflow");
    set("to_date","2026-11-30");
    await wait(()=>includes(card,"From date must"),"date validation");
    await click("Reset filters",card);
    card.querySelector("summary").click();
    await wait(()=>last().sort==="newest" && !last().from_date && includes(card,"1–10 of 11"),"history reset");
    await click("Next",card);
    await wait(()=>includes(card,"11–11 of 11"),"movement page");
    const onPageTwo = requestCounts();
    window.history.back();
    await selectedTab(inventoryTab);
    window.history.forward();
    await selectedTab(historyTabName);
    assert(includes(card, "11–11 of 11") && onPageTwo === requestCounts(), "Back/Forward reloaded movement page");
    set("limit","25");
    await wait(()=>includes(card,"1–11 of 11") && last().page==="1","movement size");
    assert(initial===[overviewCalls,queries.length,summaries].join(),"Movement filters disturbed inventory or summary");
    const trigger=card.querySelector("tbody button");
    trigger.click();
    await wait(()=>includes(dialog(),"Loading movement"),"movement loading");
    await click("Retry movement");
    await wait(()=>includes(dialog(),"9007199254740993"),"movement BIGINT");
    assert(dialog().scrollWidth<=dialog().clientWidth,"movement dialog overflow");
    await click("View Goods Receipt");
    await wait(()=>dialog()?.ariaLabel==="GRN-MOCK-83","authorized GRN");
    assert(document.querySelectorAll('[role="dialog"]').length===1,"Nested receipt");
    dialog().querySelector("button").click();
    await wait(()=>dialog()?.ariaLabel==="Movement details","return to movement");
    document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));
    await close();
    assert(document.activeElement===trigger,"Movement focus restoration");
    await click("Reset filters",card);
    await wait(()=>last().limit==="10","reset movement page size");
  }

  async function checkOverview() {
    let release;
    const success = inventoryResponse;
    inventoryResponse = () => new Promise((resolve) => { release = resolve; });
    await signIn();
    await wait(() => release && includes(document.body, "Loading inventory"), "initial inventory loading");
    assert(!row("Fixture bakery balance"), "Seeded data appeared while loading");
    release(Response.json({}, { status: 500 }));
    await wait(() => button("Retry"), "inventory error");
    assert(!includes(document.body, "No low-stock"), "Failed inventory looked healthy");
    for (const [code, text] of [["PURCHASE_WAREHOUSE_UNAVAILABLE", "warehouse configuration"],
      ["INVENTORY_DATA_INVALID", "cannot be verified"]]) {
      inventoryResponse = () => Response.json({ code }, { status: 503 });
      await click("Retry");
      await wait(() => includes(document.body, text), code);
    }
    inventoryResponse = success;
    await click("Retry");
    await wait(() => row("Whole milk"), "inventory retry");
    const root = document.querySelector(".m01-overview");
    const counts = () => [...root.querySelectorAll(".stat-card strong")].map((node) => node.textContent);
    assert(counts().slice(0, 4).join() === "7,4,2,1", "Inventory counts");
    assert(includes(root, "2 registered items") && includes(root, "Missing minimums"), "Missing stock indicators");
    assert(includes(root, "At minimum stock level") && includes(root, "1.75 L below minimum"), "Shortfalls");
    assert(includes(row("Sunflower oil"), "Inactive") && includes(row("Sunflower oil"), "0 L"), "Inactive or zero minimum");
    assert(includes(row("Recycled paper packaging rolls"), "5,120.5 pcs"), "Grouped stock quantity");
    assert(document.documentElement.scrollWidth <= innerWidth, "Overview exceeds viewport");
    assert(includes(root.querySelector(".alert-row"), "Out of stock"), "Alert priority");
    assert(includes(root.querySelector(".alert-row:last-child"), "No minimum"), "Warning separate from stock alerts");
    await selectedTab(inventoryTab);
    assert(!summaries && !movementQueries.length && !root.querySelector(".movement-history"), "History loaded eagerly");
    const beforeHistory = [overviewCalls, queries.length, purchaseStatsCalls].join();
    tab(inventoryTab).focus();
    tab(inventoryTab).dispatchEvent(new KeyboardEvent("keydown", { key:"ArrowRight", bubbles:true }));
    await selectedTab(historyTabName);
    assert(document.activeElement === tab(historyTabName) && location.search === "?tab=movements", "Keyboard tab navigation");
    await checkMovements(root);
    await switchTab(inventoryTab);
    assert(!location.search && beforeHistory === [overviewCalls, queries.length, purchaseStatsCalls].join(), "Inventory reloaded");
    const initial = overviewCalls;
    const search = root.querySelector('input[type="search"]');
    const set = (name, value) => change(root.querySelector('[name="' + name + '"]'), value);
    const last = () => queries.at(-1);
    const pause = () => new Promise(resolve => setTimeout(resolve, 60));
    const start = queries.length;
    change(search, "Ri");
    await pause();
    change(search, "Rice");
    await wait(() => stale, "debounced request");
    assert(queries.length === start + 1, "Search was not debounced");
    change(search, " milk ");
    await wait(() => row("Whole milk") && !row("Rice flour"), "search milk");
    assert(stale.signal.aborted, "Obsolete search not aborted");
    const milkCounts = requestCounts();
    await switchTab(historyTabName);
    await switchTab(inventoryTab);
    assert(search.value === " milk " && row("Whole milk") && milkCounts === requestCounts(), "Inventory search lost");
    stale.finish();
    await pause();
    assert(!row("Rice flour"), "Obsolete response won");
    change(search, "zzz");
    await wait(() => includes(root, "No matching items"), "empty search");
    change(search, "");
    await wait(() => row("Rice flour"), "clear search");
    root.querySelector("summary").click();
    for (const [key, value] of Object.entries({ category_id: "1", item_type: "RAW_MATERIAL", activation: "ACTIVE",
      threshold_state: "CONFIGURED", stock_status: "LOW_STOCK" })) {
      set(key, value);
      await wait(() => last()[key] === value, key);
    }
    await switchTab(historyTabName);
    await switchTab(inventoryTab);
    assert(includes(root, "5 active") && last().category_id === "1", "Combined filters");
    assert(document.documentElement.scrollWidth <= innerWidth, "Filters overflow");
    root.querySelector("summary").click();
    await click("Reset filters", root);
    await wait(() => last().activation === "DEFAULT" && !last().category_id, "reset");
    set("sort", "stock_priority");
    await wait(() => includes(root, "1–10 of 11 items"), "priority sort");
    await click("Next", root.querySelector(".grid-main"));
    await wait(() => row("Extra 14") && includes(root, "11–11 of 11 items"), "page two");
    set("limit", "25");
    await wait(() => includes(root, "1–11 of 11 items") && last().page === "1", "page size reset");
    set("limit", "10");
    await wait(() => includes(root, "1–10 of 11 items"), "ten rows");
    await click("Next", root.querySelector(".grid-main"));
    await wait(() => last().page === "2" && row("Extra 14"), "next");
    const pageCounts = requestCounts();
    await switchTab(historyTabName);
    await switchTab(inventoryTab);
    assert(row("Extra 14") && last().page === "2" && pageCounts === requestCounts(), "Inventory pagination lost");
    shrunk = true;
    await click("Refresh", root);
    await wait(() => last().page === "1" && includes(root, "1–7 of 7 items"), "recover after page removed");
    assert(last().sort === "stock_priority", "Refresh lost sorting");
    shrunk = false;
    set("sort", "item_code_desc");
    await wait(() => last().sort === "item_code_desc", "code sort");
    set("sort", "stock_priority");
    await wait(() => includes(root, "1–10 of 11 items"), "restored data");
    await click("Next", root.querySelector(".grid-main"));
    await wait(() => last().page === "2" && row("Extra 14"), "next after refresh");
    root.querySelector(".inventory-note button").click();
    await wait(() => row("Missing balance") && last().page === "1", "missing shortcut");
    assert(includes(row("Missing balance"), "—") && includes(row("Missing balance"), "N/A"), "Missing display");
    await click("Reset filters", root);
    await wait(() => row("Whole milk"), "reset missing");
    const trigger = row("Whole milk").querySelector("button");
    trigger.click();
    await wait(() => includes(dialog(), "Loading item details"), "details loading");
    await click("Retry details");
    await wait(() => includes(dialog(), "1.75 L below minimum"), "details retry");
    assert(dialog().scrollWidth <= dialog().clientWidth, "Details overflow");
    assert(dialog().contains(document.activeElement), "Modal lost focus after retry");
    await click("Movement History",dialog());
    await wait(()=>includes(dialog(),"1–10 of 11 movements"),"item movement history");
    assert(movementQueries.at(-1).item_id==="5","Item ID");
    await click("Next",dialog());
    await wait(()=>includes(dialog(),"11–11 of 11"),"item history pagination");
    const historyTab=dialog().querySelector('[aria-selected="true"]');
    historyTab.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowLeft",bubbles:true}));
    await wait(()=>dialog().querySelector('[aria-selected="true"]').textContent==="Overview","Overview tab");
    document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await close();
    assert(document.activeElement === trigger, "Details focus return");
    row("Rice flour").querySelector("button").click();
    await wait(()=>includes(dialog(),"Rice flour"),"switched inventory item");
    await click("Movement History",dialog());
    await wait(()=>includes(dialog(),"No recorded movements for this item"),"empty item history");
    assert(movementQueries.at(-1).item_id==="3","previous item leaked");
    dialog().querySelector("button").click();
    await close();
    assert(overviewCalls === initial + 1 && counts()[0] === "7", "Browsing changed statistics");
    const refresh = button("Refresh", root);
    await switchTab(historyTabName);
    const movementCard=root.querySelector(".movement-history");
    change(movementCard.querySelector('[name="movement_sort"]'),"oldest");
    await wait(()=>movementQueries.at(-1).sort==="oldest","movement sort before refresh");
    const priorMovementCalls=movementQueries.length;
    const priorSummaries=summaries;
    refresh.focus();
    assert(document.activeElement === refresh && root.querySelector(".table-wrap").tabIndex === 0, "Keyboard access");
    const stamp = root.querySelector(".page-header p").textContent;
    inventoryResponse = () => { throw new TypeError("offline"); };
    refresh.click();
    await wait(() => includes(root, "may be outdated"), "refresh error");
    await wait(()=>summaries>priorSummaries && movementQueries.length>priorMovementCalls,"movement refresh");
    assert(movementQueries.at(-1).sort==="oldest","movement sort lost during refresh");
    assert(summaries === priorSummaries + 1 && movementQueries.length === priorMovementCalls + 1, "Duplicate movement refresh");
    await switchTab(inventoryTab);
    assert(row("Whole milk") && stamp === root.querySelector(".page-header p").textContent, "Last snapshot lost");
    noBalances = true;
    inventoryResponse = () => Response.json({ data: { ...overview, items: [], alerts: [], warnings: [],
      stats: Object.fromEntries(Object.keys(overview.stats).map((key) => [key, 0])) } });
    await click("Retry");
    await wait(() => includes(root, "No recorded inventory") && includes(root, "No low-stock"), "empty inventory");
    noBalances = false;
    inventoryResponse = () => new Promise((resolve) => { release = resolve; });
    release = null;
    await click("Refresh");
    await wait(() => release && button("Refreshing…")?.disabled, "refresh lock");
    await click("Item Master", root);
    await wait(() => tab("Item master")?.classList.contains("active"), "Item Master shortcut");
    inventoryResponse = success;
    await click("Overview");
    await wait(() => row("Whole milk"), "refresh on return");
    release(Response.json({}, { status: 403 }));
    await click("Stock Purchasing", document.querySelector(".quick-actions"));
    await wait(() => location.pathname === "/purchases", "purchasing shortcut");
    await click("Overview");
    await wait(() => row("Whole milk"), "return from purchasing");
    await click("Goods Receiving", document.querySelector(".quick-actions"));
    await wait(() => location.pathname === "/goods-receipts", "receiving shortcut");
    await click("Sign out");
    const previous = purchaseStatsCalls;
    session.assignments = [{ ...warehouse, role_name: "INVENTORY_CONTROLLER", enabled_features: ["STOCK_TRANSFERS"] }];
    session.default_dashboard_route = "/dashboard/inventory";
    await signIn();
    await wait(() => row("Whole milk"), "controller inventory");
    await switchTab(historyTabName);
    const controllerCard=document.querySelector(".movement-history");
    await click("View",controllerCard);
    await wait(()=>includes(dialog(),"Restricted"),"restricted GRN");
    assert(!button("View Goods Receipt") && !includes(dialog(),"GRN-MOCK-83"),"GRN leaked");
    dialog().querySelector("button").click();
    await close();
    assert(!button("Stock Purchasing") && !button("Goods Receiving") && previous === purchaseStatsCalls,
      "Controller received procurement controls or requests");
    assert([...document.querySelectorAll(".stat-card strong")].slice(-2).every((el) => el.textContent === "—"),
      "Restricted purchasing counts must be unavailable");
    for (const [status, message] of [[403, "do not have access"], [401, "session has expired"]]) {
      inventoryResponse = () => Response.json({}, { status });
      await click(status === 403 ? "Refresh" : "Retry");
      await wait(() => includes(document.body, message), "inventory access error " + status);
      assert(!row("Whole milk") && !button("Supplier Management"), "Restricted inventory remained visible");
    }
    inventoryResponse = success;
    await click("Sign out");
    session.assignments = assignments;
    session.default_dashboard_route = "/dashboard/procurement";
    await signIn();
  }

  async function check() {
    if (sessionStorage.getItem("verify-history-reload")) {
      sessionStorage.removeItem("verify-history-reload");
      const panel = await selectedTab(historyTabName);
      await wait(() => includes(panel, "1–10 of 11 movements"), "history after reload");
      assert(location.search === "?tab=movements" && summaries === 1 && movementQueries.length === 1 &&
        !queries.length && overviewCalls === 1, "Wrong requests after reload");
      result.textContent = "PASS";
      return;
    }
    await checkOverview();
    for (const name of ["Fixture bakery balance", "Fixture meal balance"]) {
      const balance = await wait(() => row(name), name);
      assert(balance.cells[1].textContent.includes("pcs"), "Inventory balance row was lost");
      assert(balance.cells[2].textContent.trim() === "N/A", "Inventory table showed a legacy threshold");
      assert(balance.cells[3].textContent.trim() !== "Low stock", "Inventory table used a legacy threshold");
    }
    await click("Supplier Management");
    await checkSuppliers();
    (await wait(() => tab("Item master"), "Item master tab")).click();
    await wait(() => row("Fixture meal"), "Item table");
    checkThresholdTooltip("Fixture bread", "Bakery Products");
    checkThresholdTooltip("Fixture meal", "Prepared Meals");
    assert(row("Fixture flour").cells[4].textContent === "0", "Configured zero was lost");
    assert(row("Fixture beverage").cells[4].textContent === "Not Configured", "Missing threshold was lost: " + row("Fixture beverage").cells[4].textContent);
    assert(row("Fixture juice").cells[4].textContent === "12", "Configured beverage threshold was lost");
    assert(!button("Thresholds"), "Legacy action is present");

    await click("Add item");
    await wait(threshold, "Initial Add threshold");
    change(threshold(), "-1");
    await wait(() => threshold()?.validity.rangeUnderflow, "Threshold validation");
    change(field("Item type"), "BAKERY_PRODUCT");
    await wait(() => !threshold(), "Bakery threshold hidden");
    assert(!dialog().textContent.includes("Minimum threshold"), "Bakery label remained");
    change(field("Item type"), "PREPARED_MEAL");
    await wait(() => field("Item type")?.value === "PREPARED_MEAL", "Prepared Meal selected");
    assert(!threshold(), "Prepared Meal threshold remained");
    change(field("Item type"), "BEVERAGE");
    await wait(threshold, "Beverage threshold shown");
    assert(threshold().value === "", "Stale Add threshold was restored");
    change(threshold(), "-2");
    change(field("Item type"), "BAKERY_PRODUCT");
    await wait(() => !threshold(), "Bakery threshold hidden again");
    change(field("Sub-category code"), "BRD");
    change(field("Item name"), "New fixture bread");
    change(field("Unit"), "1");
    await click("Create item", dialog());
    await close();
    assert(!Object.hasOwn(writes.at(-1).payload, "minimum_quantity"), "Hidden Add value was submitted");

    for (const name of ["Fixture bread", "Fixture meal"]) {
      await click("Edit", await wait(() => row(name), name));
      await wait(() => field("Item name"), "Edit details");
      assert(!threshold(), "Excluded Edit showed legacy threshold");
      change(field("Item name"), name + " updated");
      await click("Save changes", dialog());
      await close();
      assert(!Object.hasOwn(writes.at(-1).payload, "minimum_quantity"), "Hidden Edit value was submitted");
    }
    await click("Edit", await wait(() => row("Fixture flour"), "Flour row"));
    await wait(threshold, "Raw Material Edit threshold");
    assert(threshold().value === "0.00", "Saved Edit threshold did not load");
    change(threshold(), "5");
    await click("Save changes", dialog());
    await close();
    assert(writes.at(-1).payload.minimum_quantity === "5", "Raw Material threshold was not submitted");
    for (const action of ["Deactivate", "Activate"]) {
      await click(action, await wait(() => row("Fixture flour"), "Flour row"));
      await wait(dialog, "Status dialog");
      await click(action, dialog());
      await close();
      assert(writes.at(-1).method === "PATCH", "Status action did not submit");
    }
    tab("Suppliers").click();
    await wait(() => row("Fixture supplier"), "Supplier tab restored");
    await checkPurchasing();
    await checkReceiving();
    await click("Overview");
    await selectedTab(inventoryTab);
    const panel = await switchTab(historyTabName);
    await wait(() => includes(panel, "1–10 of 11 movements"), "history on return");
    sessionStorage.setItem("verify-history-reload", "yes");
    location.reload();
  }
  check().catch((error) => { result.textContent = "FAIL " + error.message; });
}

// Run after npm run build. BROWSER_PATH can point to Edge or another Chromium browser.
const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const html = (await readFile(join(dist, "index.html"), "utf8")).replace("<head>", "<head><script>(" + testBrowser.toString() + ")()</script>");
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  try {
    if (/^\/assets\/[\w.-]+$/.test(pathname)) {
      const mime = extname(pathname) === ".js" ? "text/javascript" : "text/css";
      const asset = await readFile(join(dist, pathname));
      res.writeHead(200, { "Content-Type": mime }).end(asset);
    } else {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": "style-src 'self' 'unsafe-inline'",
      });
      res.end(html);
    }
  } catch {
    res.writeHead(404).end();
  }
});
const tempRoot = await realpath(tmpdir());
const profile = await mkdtemp(join(tempRoot, "item-master-edge-"));
const browser = process.env.BROWSER_PATH ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
let timer;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const child = spawn(browser, [
    "--headless=new", "--disable-gpu", "--disable-background-networking", "--no-first-run",
    "--user-data-dir=" + profile, "--dump-dom", "--virtual-time-budget=20000",
    "--window-size=" + (process.env.TEST_WINDOW_SIZE ?? "1350,900"),
    "http://127.0.0.1:" + server.address().port + "/signin",
  ], { windowsHide: true });
  let output = "";
  let errors = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { errors += chunk; });
  timer = setTimeout(() => child.kill(), 25000);
  const [code] = await once(child, "close");
  const outcome = output.match(/<pre id="browser-test-result">(.*?)<\/pre>/)?.[1];
  console.log(outcome === "PASS" ? "Sign-in, Central Inventory, Item Master, Supplier Management, Stock Purchasing and Goods Receiving browser checks passed." : outcome || "Edge exited " + code + " without a result. " + errors.slice(0, 900));
  process.exitCode = outcome === "PASS" ? 0 : 1;
} finally {
  clearTimeout(timer);
  server.close();
  const resolvedProfile = await realpath(profile);
  if (dirname(resolvedProfile) === tempRoot && resolvedProfile === profile) {
    await rm(resolvedProfile, { recursive: true, force: true, maxRetries: 3 });
  }
}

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
  window.fetch = async (url, options) => {
    const path = new URL(url, location.href).pathname.split("/").filter(Boolean);
    const collection = path.at(path.indexOf("procurement-inventory") + 1);
    const id = Number(path[path.indexOf(collection) + 1]);
    let data;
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
    throw new Error("Timed out waiting for " + description + " at " + location.pathname);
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
    change(field("Item Description"), "  Flour bags  ");
    await click("Add to Supplied Items", dialog());
    change(field("Item Type"), option("Item Type", "Raw Materials").value);
    assert(!option("Specific Item", "Fixture flour"), "Duplicate item remained selectable");
    await selectItem("Beverages", "Fixture beverage");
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

    await action("New fixture supplier", "Edit");
    await wait(() => field("Contact number"), "Supplier Edit form");
    assert(field("Contact number").value === "0771234567", "Edit used the table display value");
    assert(itemButton("Description for Fixture flour").value === "Flour bags", "Saved assignment did not load");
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
    records.push(makeItem(8, "Fixture new cleaner", "CLEANING_SUPPLY", null));
    await click("Refresh available items", dialog());
    await selectItem("Cleaning Supplies", "Fixture new cleaner");
    await click("Add to Supplied Items", dialog());
    await click("Save changes", dialog());
    await close();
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

  async function check() {
    (await wait(() => [...document.querySelectorAll(".demo-roles button")]
      .find((node) => node.querySelector("b")?.textContent === "Stock Keeper"), "Stock Keeper role")).click();
    await click("Enter as Stock Keeper");
    for (const name of ["Fixture bakery balance", "Fixture meal balance"]) {
      const balance = await wait(() => row(name), name);
      assert(balance.cells[1].textContent.includes("pcs"), "Inventory balance row was lost");
      assert(balance.cells[2].textContent.trim() === "N/A", "Inventory table showed a legacy threshold");
      assert(balance.cells[3].textContent.trim() !== "Low stock", "Inventory table used a legacy threshold");
    }
    await click("Suppliers & Items");
    await checkSuppliers();
    (await wait(() => tab("Item master"), "Item master tab")).click();
    await wait(() => row("Fixture meal"), "Item table");
    checkThresholdTooltip("Fixture bread", "Bakery Products");
    checkThresholdTooltip("Fixture meal", "Prepared Meals");
    assert(row("Fixture flour").cells[4].textContent === "0.00", "Configured zero was lost");
    assert(row("Fixture beverage").cells[4].textContent === String.fromCharCode(8212), "Missing threshold was lost: " + row("Fixture beverage").cells[4].textContent);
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
    result.textContent = "PASS";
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
    "--user-data-dir=" + profile, "--dump-dom", "--virtual-time-budget=12500",
    "http://127.0.0.1:" + server.address().port + "/signin",
  ], { windowsHide: true });
  let output = "";
  let errors = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { errors += chunk; });
  timer = setTimeout(() => child.kill(), 25000);
  const [code] = await once(child, "close");
  const outcome = output.match(/<pre id="browser-test-result">(.*?)<\/pre>/)?.[1];
  console.log(outcome === "PASS" ? "Item Master and Supplier Management browser checks passed." : outcome || "Edge exited " + code + " without a result. " + errors.slice(0, 900));
  process.exitCode = outcome === "PASS" ? 0 : 1;
} finally {
  clearTimeout(timer);
  server.close();
  const resolvedProfile = await realpath(profile);
  if (dirname(resolvedProfile) === tempRoot && resolvedProfile === profile) {
    await rm(resolvedProfile, { recursive: true, force: true, maxRetries: 3 });
  }
}

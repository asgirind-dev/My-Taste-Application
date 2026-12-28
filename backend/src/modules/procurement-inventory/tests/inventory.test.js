import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { startTestApi } from "./testApi.js";

// Supply a disposable local copy of the existing purchaseFixture.sql database.
// Fixture rows roll back together. No schema changes.
const url = process.env.INVENTORY_TEST_DATABASE_URL;
const integration = (name, run) => test(name, { skip: !url }, run);
const path = "/inventory/overview";
const secret = randomUUID();
const auth = (user_id) => ({ Authorization: "Bearer " + jwt.sign({ user_id }, secret) });
let api, client;
const sql = (query, values) => client.query(query, values);
const read = (actor = 8) => api.request(path, "GET", undefined, auth(actor));

before(async () => {
  if (url) {
    assert.match(url, /^postgresql:\/\/[a-z0-9_]+(?::[\w-]+)?@127\.0\.0\.1:\d+\/inventory_[a-z0-9_]+_test(?:\?sslmode=disable)?$/i);
    assert.notEqual(url, process.env.DATABASE_URL);
  }
  process.env.JWT_SECRET = secret;
  api = await startTestApi(url);
  if (!url) return;
  client = await api.pool.connect();
  const { rows: [db] } = await sql("SELECT current_database() AS name,host(inet_server_addr()) AS host");
  assert.equal(db.host, "127.0.0.1");
  assert.equal(db.name, new URL(url).pathname.slice(1));
  await sql("BEGIN");
  await sql(`INSERT INTO users VALUES (31,'Inactive assignment','ACTIVE'),(32,'Other role','ACTIVE');
    INSERT INTO roles VALUES (31,'Stock Keeper');
    INSERT INTO user_assignments VALUES (31,1,42,false),(32,31,42,true);
    INSERT INTO features VALUES (31,'STOCK_TRANSFERS'),(32,'STOCK_ADJUSTMENTS');
    INSERT INTO location_features VALUES (55,32,true)`);
  // Pin the HTTP handler and M04 middleware to the fixture transaction.
  api.pool.query = sql;
  assert.equal((await sql("SELECT location_id FROM locations WHERE location_code='WH-01'")).rows[0].location_id, 42);
});

after(async () => {
  if (client) {
    await sql("ROLLBACK");
    client.release();
  }
  await api?.close();
});

test("requires authenticated identity and has no write route", async () => {
  assert.equal((await api.request(path)).status, 401);
  assert.equal((await read(0)).status, 401);
  assert.equal((await api.request(path, "POST", {}, auth(8))).status, 404);
});

integration("warehouse assignment, active account, admin bypass and role-specific features", async () => {
  await sql("SAVEPOINT disabled_feature");
  await sql("INSERT INTO location_features VALUES (42,31,false)");
  for (const id of [9, 11, 12, 31, 32]) assert.equal((await read(id)).status, 403);
  assert.equal((await read(10)).status, 200);
  await sql("ROLLBACK TO disabled_feature");
  for (const feature of [31, 32]) {
    await sql("SAVEPOINT access_case");
    await sql("INSERT INTO location_features VALUES (42,$1,true)", [feature]);
    const response = await read(11);
    assert.equal(response.status, 200);
    assert.equal(response.body.data.stats.pending_deliveries, undefined);
    assert.equal((await api.request("/purchases/stats", "GET", undefined, auth(11))).status, 403);
    await sql("ROLLBACK TO access_case");
  }
});

integration("exact decimal classification, inactive stock, exclusions and warehouse boundaries", async () => {
  await sql("SAVEPOINT classification");
  const before = (await read()).body.data.stats;
  await sql(`INSERT INTO items (item_id,category_id,unit_id,item_code,item_name,item_type,is_active)
    SELECT -n,1,1,'CASE-'||n,'!0'||n,
      CASE n WHEN 6 THEN 'BAKERY_PRODUCT' WHEN 7 THEN 'PREPARED_MEAL' ELSE 'RAW_MATERIAL' END,
      n NOT IN (8,9) FROM generate_series(1,10) n;
    INSERT INTO stock_balances (stock_balance_id,location_id,item_id,quantity_on_hand)
    SELECT -n,42,-n,qty FROM (VALUES (1,1.02),(2,1.00),(3,1.01),(4,0),(5,0.01),(6,1),(7,0),(8,2),(9,0)) v(n,qty);
    INSERT INTO stock_balances (stock_balance_id,location_id,item_id,quantity_on_hand) VALUES (-10,55,-10,7);
    INSERT INTO stock_thresholds (threshold_id,location_id,item_id,minimum_quantity)
    SELECT -n,42,-n,CASE n WHEN 5 THEN 0 ELSE 1.01 END FROM generate_series(1,7) n;
    INSERT INTO stock_thresholds (threshold_id,location_id,item_id,minimum_quantity) VALUES (-8,55,-8,9)`);
  const response = await api.request(path + "?locationId=55", "GET", undefined, { ...auth(8), "x-location-id": "55" });
  assert.equal(response.status, 200);
  const { stats, warehouse, items, alerts, warnings, retrieved_at } = response.body.data;
  assert.equal(warehouse.location_code, "WH-01");
  assert.ok(Number.isFinite(Date.parse(retrieved_at)));
  for (const [key, change] of Object.entries({ inventory_items: 8, in_stock: 4, low_stock: 2,
    out_of_stock: 2, missing_records: 1, threshold_warnings: 1, stock_alerts: 4 })) {
    assert.equal(stats[key], before[key] + change, key);
  }
  assert.equal(stats.inventory_items, stats.in_stock + stats.low_stock + stats.out_of_stock);
  assert.equal(items.length, 8);
  const item = (n) => items.find((row) => row.item_id === -n);
  assert.equal(item(1).stock_status, "IN_STOCK");
  assert.equal(item(2).shortfall, "0.01");
  assert.equal(item(3).shortfall, "0.00");
  assert.equal(item(4).stock_status, "OUT_OF_STOCK");
  assert.equal(item(5).minimum_quantity, "0.00");
  assert.equal(item(5).threshold_state, "CONFIGURED");
  for (const n of [6,7]) {
    assert.equal(item(n).threshold_state, "NOT_APPLICABLE");
    assert.equal(item(n).minimum_quantity, null);
  }
  assert.equal(item(6).stock_status, "IN_STOCK");
  assert.equal(item(7).stock_status, "OUT_OF_STOCK");
  assert.equal(item(8).is_active, false);
  assert.equal(item(8).threshold_state, "NOT_CONFIGURED");
  assert.equal(warnings[0].item_id, -8);
  assert.deepEqual(alerts.slice(0,2).map((row) => row.item_id), [-4,-7]);
  assert.ok(alerts.length <= 5 && warnings.length <= 3);
  assert.deepEqual((await read()).body.data.items, items);
  await sql("ROLLBACK TO classification");
});

const get = (suffix, actor = 8) => api.request("/inventory/" + suffix, "GET", undefined, auth(actor));
async function data(suffix) {
  const result = await get(suffix);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body.data;
}

integration("all browsing routes enforce the same warehouse and role-feature checks", async () => {
  for (const endpoint of ["items", "options", "items/1"]) {
    assert.equal((await api.request("/inventory/" + endpoint)).status, 401);
    for (const actor of [9, 11, 12, 31, 32]) assert.equal((await get(endpoint, actor)).status, 403);
    for (const actor of [8, 10]) assert.equal((await get(endpoint, actor)).status, 200);
    await sql("SAVEPOINT enabled");
    await sql("INSERT INTO location_features VALUES (42,32,true)");
    assert.equal((await get(endpoint, 11)).status, 200);
    await sql("ROLLBACK TO enabled");
  }
  assert.equal((await data("options")).categories[0].category_id, 1);
  await sql("SAVEPOINT disabled_grn");
  await sql("UPDATE location_features SET is_enabled=false WHERE location_id=42 AND feature_id=1");
  for (const suffix of ["overview", "items", "items/1", "options"]) assert.equal((await get(suffix)).status, 403);
  await sql("ROLLBACK TO disabled_grn");
});

integration("reject malformed inventory criteria and item identifiers", async () => {
  for (const query of ["sort=qty", "sort=1;select", "category_id=-1", "page=0", "page=1.5", "limit=11",
    "page=-1", "page=1&page=2", "item_type=UNKNOWN", "activation=X", "threshold_state=X",
    "stock_status=X", "location_id=55", "search=%00", "search=" + "a".repeat(256)]) {
    assert.equal((await get("items?" + query)).status, 400, query);
  }
  for (const id of ["abc", "0", "-1", "2147483648"]) assert.equal((await get("items/" + id)).status, 400);
  assert.equal((await get("items/99999")).status, 404);
});

integration("literal search, combined filters and exact details including missing records", async () => {
  await sql("SAVEPOINT browse");
  await sql(`INSERT INTO items (item_id,category_id,unit_id,item_code,item_name,item_type,is_active)
    SELECT n,1,1,'TEST-'||n,'Sample '||n||'%_','RAW_MATERIAL',n<104 FROM generate_series(101,106) n;
    INSERT INTO stock_balances (location_id,item_id,quantity_on_hand)
      VALUES (42,101,1.11),(42,102,0),(55,103,700),(42,104,3),(42,105,0),(42,6,0);
    INSERT INTO stock_thresholds (location_id,item_id,minimum_quantity)
      VALUES (42,101,1.12),(42,102,0),(42,103,2),(42,6,30)`);
  const snapshot = async () => (await sql("SELECT * FROM stock_balances ORDER BY item_id,location_id")).rows
    .concat((await sql("SELECT * FROM stock_thresholds ORDER BY item_id,location_id")).rows);
  const before = await snapshot();
  const ids = async (filters = "", search = "sample") => (await data("items?search=" +
    encodeURIComponent(search) + "&" + filters)).items.map((i) => i.item_id);
  for (const search of ["Sample 101%_", "  tEsT-101 ", "101%", "101%_"]) {
    assert.deepEqual(await ids("", search), [101]);
  }
  assert.deepEqual(await ids("", "%_"), [101,102,104]);
  assert.deepEqual(await ids("", "' OR 1=1 --"), []);
  assert.deepEqual(await ids(), [101,102,104]);
  assert.deepEqual(await ids("stock_status=ALL"), [101,102,103,104]);
  assert.deepEqual(await ids("stock_status=NO_BALANCE_RECORDED"), [103]);
  assert.deepEqual(await ids("activation=INACTIVE&stock_status=ALL"), [104,105,106]);
  assert.deepEqual(await ids("activation=INACTIVE&stock_status=NO_BALANCE_RECORDED"), [106]);
  assert.deepEqual(await ids("activation=ALL&stock_status=OUT_OF_STOCK"), [102,105]);
  assert.deepEqual(await ids("activation=ACTIVE&stock_status=LOW_STOCK&category_id=1&item_type=RAW_MATERIAL&threshold_state=CONFIGURED"), [101]);
  assert.deepEqual(await ids("threshold_state=NOT_CONFIGURED"), [104]);
  assert.deepEqual(await ids("threshold_state=NOT_APPLICABLE", "Bread"), [6]);
  const list = await data("items?search=sample&activation=ALL&stock_status=ALL&sort=stock_priority");
  assert.deepEqual(list.items.map(i => i.item_id), [102,105,101,103,106,104]);
  for (const row of list.items) {
    const { difference_from_minimum, ...item } = (await data("items/" + row.item_id)).item;
    assert.deepEqual(item, row);
    assert.equal(difference_from_minimum, ({101:"-0.01",102:"0.00"})[row.item_id] ?? null);
  }
  assert.equal((await data("items/103")).item.quantity_on_hand, null);
  assert.equal((await data("items/6")).item.minimum_quantity, null);
  const stats = (await read()).body.data.stats;
  for (const status of ["IN_STOCK", "LOW_STOCK", "OUT_OF_STOCK"]) {
    assert.equal((await data("items?stock_status=" + status)).pagination.total, stats[status.toLowerCase()]);
  }
  assert.deepEqual(await snapshot(), before);
  await sql("ROLLBACK TO browse");
});

integration("stable sort, empty pages and matching totals", async () => {
  await sql("SAVEPOINT pages");
  await sql(`INSERT INTO items (item_id,category_id,unit_id,item_code,item_name,item_type)
    SELECT n,1,1,'PAGE-'||n,CASE WHEN n=123 THEN 'Zulu' ELSE 'Alpha' END,'RAW_MATERIAL'
    FROM generate_series(101,123) n;
    INSERT INTO stock_balances (location_id,item_id,quantity_on_hand,updated_at)
    SELECT 42,n,1,now()-n*interval '1 day' FROM generate_series(101,122) n`);
  const page = (query) => data("items?search=PAGE-&stock_status=ALL&" + query);
  for (const [sort, first] of Object.entries({item_code_asc:101,item_code_desc:123,item_name_asc:101,
    item_name_desc:123,updated_asc:122,updated_desc:101})) {
    const {items} = await page("limit=25&sort=" + sort);
    assert.equal(items[0].item_id, first);
    if (sort.startsWith("updated")) assert.equal(items.at(-1).item_id, 123);
  }
  const ids = [];
  for (const n of [1,2,3,4]) {
    const { items, pagination } = await page("page=" + n);
    assert.equal(pagination.total, 23);
    assert.equal(pagination.limit, 10);
    assert.equal(pagination.total_pages, 3);
    assert.equal(items.length, [10,10,3,0][n-1]);
    ids.push(...items.map(i => i.item_id));
  }
  assert.deepEqual(ids, Array.from({length:23}, (_,i) => i+101));
  assert.equal((await page("limit=50")).items.length, 23);
  assert.equal((await page("category_id=999")).pagination.total, 0);
  await sql("ROLLBACK TO pages");
});

integration("invalid numeric data prevents totals even outside the preview", async () => {
  await sql(`INSERT INTO items (item_id,category_id,unit_id,item_code,item_name,item_type)
    VALUES (-11,1,1,'BAD','ZZZ','RAW_MATERIAL');
    INSERT INTO stock_balances (stock_balance_id,location_id,item_id,quantity_on_hand) VALUES (-11,42,-11,'NaN')`);
  const response = await read();
  assert.equal((await get("items")).status, 503);
  await sql("UPDATE stock_thresholds SET minimum_quantity='NaN' WHERE item_id=1");
  assert.equal((await get("items/1")).status, 503);
  assert.equal(response.status, 503);
  assert.equal(response.body.code, "INVENTORY_DATA_INVALID");
  assert.equal(response.body.data, undefined);
});

const history = (query = "") => data("movements?" + query);
const movement = async (id, actor = 8) => {
  const result = await get("movements/" + id, actor);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body.data.movement;
};

integration("movement visibility, feature checks and warehouse resolution", async () => {
  await sql("SAVEPOINT access_history");
  await sql(`INSERT INTO locations(location_id,location_name,location_code,location_type)
    VALUES (60,'Other warehouse','WH-02','WAREHOUSE'),(61,'Bakery','BAK-01','BAKERY');
    INSERT INTO stock_movements(movement_id,location_id,item_id,performed_by,movement_type,quantity_change)
    VALUES (503,60,1,8,'OTHER_WH',1),(504,61,1,8,'BAKERY_ONLY',1)`);
  await sql(`INSERT INTO stock_movements(movement_id,location_id,item_id,performed_by,movement_type,quantity_change)
    VALUES (501,42,1,12,'NEW_TYPE',1),(502,55,1,8,'OTHER',1)`);
  for (const suffix of ["movements", "movements/summary", "movements/501", "movements?item_id=1"]) {
    assert.equal((await api.request("/inventory/"+suffix)).status, 401);
    for (const id of [9,11,12,31,32]) assert.equal((await get(suffix,id)).status,403);
    for (const id of [8,10]) assert.equal((await get(suffix,id)).status,200);
  }
  await sql("INSERT INTO location_features VALUES (42,31,true)");
  assert.equal((await movement("501",11)).performed_by_name,"Suspended User");
  for (const id of [502,503,504,999]) assert.equal((await get("movements/"+id)).status,404);
  assert.equal((await history()).pagination.total,1);
  assert.deepEqual((await data("movements/summary")).movement_types,["NEW_TYPE"]);
  await sql("UPDATE location_features SET is_enabled=false WHERE location_id=42 AND feature_id=1");
  assert.equal((await get("movements")).status,403);
  await sql("UPDATE locations SET is_active=false WHERE location_id=42");
  assert.equal((await get("movements")).status,503);
  await sql("ROLLBACK TO access_history");
});

integration("movement validation rejects malformed IDs, dates, duplicate keys and unsafe sorting", async () => {
  for (const id of ["0","-5","1.1","9223372036854775808","1e3","abc"]) {
    assert.equal((await get("movements/"+id)).status,400);
  }
  for (const query of ["sort=quantity","page=-2","page=1.5","limit=5","direction=INVALID","item_id=0",
    "location_id=55","from_date=2026-02-29","to_date=2026-1-1","from_date=2026-01-02&to_date=2026-01-01",
    "search=a&search=b","reference_type=X&missing_reference_type=true","movement_type="+"x".repeat(256)]) {
    assert.equal((await get("movements?"+query)).status,400,query);
  }
});

integration("exact movement values, dynamic metadata, signed directions and Colombo midnight", async () => {
  await sql("SAVEPOINT movement_values");
  await sql(`UPDATE items SET item_name='Salt%_mix' WHERE item_id=3;
    INSERT INTO stock_movements(movement_id,location_id,item_id,performed_by,movement_type,quantity_change,reference_type,created_at)
    VALUES (9223372036854775807,42,3,12,'FUTURE_TYPE',-0.25,NULL,'2026-12-01 18:30:00+00'),
    (9007199254740993,42,3,8,'FUTURE_TYPE',999999999999.99,'OTHER','2026-12-02 18:29:59.999999+00'),
    (1,42,1,8,'OPENING_BALANCE',0.01,'OPENING_BALANCE','2026-12-02 18:30:00+00'),
    (2,42,1,8,'BAD','NaN',NULL,'2026-12-01 18:29:59.999999+00')`);
  const state = async () => (await sql(`SELECT jsonb_agg(to_jsonb(m) ORDER BY movement_id) AS history,
    (SELECT jsonb_agg(b) FROM stock_balances b) AS balances,
    (SELECT jsonb_agg(t) FROM stock_thresholds t) AS thresholds,
    (SELECT jsonb_agg(r) FROM goods_receipts r) AS receipts,
    (SELECT jsonb_agg(p) FROM purchases p) AS purchases,
    (SELECT jsonb_agg(a) FROM user_assignments a) AS assignments FROM stock_movements m`)).rows;
  const before = await state();
  const meta = await data("movements/summary");
  assert.deepEqual(meta.summary,{total:4,incoming:2,outgoing:1,invalid_count:1});
  assert.deepEqual(meta.reference_types,["OPENING_BALANCE","OTHER",null]);
  const count = async q => (await history(q)).pagination.total;
  assert.equal(await count("from_date=2026-12-02"),3);
  assert.equal(await count("to_date=2026-12-02"),3);
  assert.equal(await count("from_date=2026-12-02&to_date=2026-12-02"),2);
  assert.equal(await count("direction=INCOMING"),2);
  assert.equal(await count("direction=OUTGOING"),1);
  assert.equal(await count("reference_type=OTHER"),1);
  assert.equal(await count("item_id=7"),0);
  for (const text of ["Salt%_mix"," SALT","raw-2","%_"]) assert.equal(await count("search="+encodeURIComponent(text)),2);
  assert.equal(await count("search="+encodeURIComponent("' OR 1=1 --")),0);
  const list = await history("direction=OUTGOING&item_id=3&movement_type=FUTURE_TYPE&missing_reference_type=true&search=mix&from_date=2026-12-02&to_date=2026-12-02");
  assert.equal(list.pagination.total,1);
  const row = list.movements[0];
  assert.deepEqual(row,await movement("9223372036854775807"));
  assert.equal(row.movement_id,"9223372036854775807");
  assert.equal(row.quantity_change,"-0.25");
  assert.equal(row.item_is_active,false);
  assert.equal(row.reference_state,"NO_TYPE");
  assert.equal(row.performed_by_name,"Suspended User");
  assert.doesNotMatch(JSON.stringify(list),/password|account_status|username|token/);
  assert.equal((await movement("9007199254740993")).quantity_change,"999999999999.99");
  assert.equal((await movement("1")).reference_state,"OPENING_BALANCE");
  assert.equal((await movement("2")).direction,"INVALID");
  assert.deepEqual(await state(),before);
  await sql("ROLLBACK TO movement_values");
});

integration("chronological movement pages use numeric BIGINT ties and consistent counts", async () => {
  await sql("SAVEPOINT movement_pages");
  await sql(`INSERT INTO stock_movements(movement_id,location_id,item_id,performed_by,movement_type,quantity_change)
    SELECT n,42,1,8,'TIED',1 FROM generate_series(1,23) n`);
  const ids = [];
  for (const page of [1,2,3,4]) {
    const { pagination, movements } = await history("page="+page);
    assert.equal(pagination.total,23);
    assert.equal(pagination.total_pages,3);
    assert.equal(movements.length,[10,10,3,0][page-1]);
    ids.push(...movements.map(m=>m.movement_id));
  }
  assert.deepEqual(ids,Array.from({length:23},(_,i)=>String(23-i)));
  for (const limit of [25,50]) {
    assert.deepEqual((await history("sort=oldest&limit="+limit)).movements.map(m=>m.movement_id),ids.slice().reverse());
  }
  await sql("ROLLBACK TO movement_pages");
});

integration("zero is invalid even when supplied by a legacy source without the nonzero constraint", async () => {
  // Shadow the fixture only on this test connection. Leave the real check constraint intact.
  await sql("SAVEPOINT zero_case");
  await sql(`CREATE TEMP VIEW stock_movements AS
    SELECT 400::bigint AS movement_id,42 AS location_id,1 AS item_id,8 AS performed_by,
      'LEGACY'::text AS movement_type,0::numeric AS quantity_change,NULL::text AS reference_type,
      NULL::int AS reference_id,now() AS created_at`);
  assert.equal((await movement("400")).direction,"INVALID");
  assert.deepEqual((await data("movements/summary")).summary,{total:1,incoming:0,outgoing:0,invalid_count:1});
  assert.equal((await history("direction=INCOMING")).pagination.total,0);
  assert.equal((await history("direction=OUTGOING")).pagination.total,0);
  await sql("ROLLBACK TO zero_case");
});

integration("GRN reference resolution rejects incorrect types, warehouse, status and missing IDs", async () => {
  await sql("SAVEPOINT refs");
  await sql(`INSERT INTO goods_receipts(goods_receipt_id,purchase_id,warehouse_location_id,received_by,receipt_reference,received_at,status)
    VALUES (801,3,55,8,'OTHER',now(),'CONFIRMED'),(802,3,42,8,'DRAFT',now(),'DRAFT');
    INSERT INTO stock_movements(movement_id,location_id,item_id,performed_by,movement_type,quantity_change,reference_type,reference_id)
    SELECT n,42,1,8,CASE WHEN n=4 THEN 'OTHER' ELSE 'PURCHASE_RECEIPT' END,1,
      CASE WHEN n=5 THEN 'UNKNOWN' ELSE 'GOODS_RECEIPT' END,
      CASE n WHEN 1 THEN 801 WHEN 2 THEN 802 WHEN 3 THEN NULL ELSE 999 END FROM generate_series(1,6) n`);
  for (const [index,expected] of ["UNRESOLVED","UNRESOLVED","NO_ID","UNRESOLVED","UNSUPPORTED","UNRESOLVED"].entries()) {
    const row = await movement(String(index+1));
    assert.equal(row.reference_state,expected);
    assert.equal(row.can_view_receipt,false);
    assert.equal(row.receipt_reference,null);
  }
  await sql("ROLLBACK TO refs");
});

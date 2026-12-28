import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { startTestApi } from "./testApi.js";
import { validateConfirmation } from "../validators/goodsReceiptValidator.js";

const url = process.env.GRN_TEST_DATABASE_URL;
const integration = (name, fn) => test(name, { skip: !url }, fn);
const secret = "isolated-grn-tests";
const base = "/goods-receipts";
let api;
const sql = async (query, values) => (await api.pool.query(query, values)).rows;
const auth = (actor = 8) => ({ Authorization: "Bearer " + jwt.sign({ user_id: actor }, secret) });
const request = (path, body, actor) => api.request(base + path, body ? "POST" : "GET", body ?? undefined, auth(actor));
async function ok(response, status = 200) {
  const result = await response;
  assert.equal(result.status, status, JSON.stringify(result.body));
  return result.body.data;
}
const movements = (suffix = "", actor) => ok(api.request("/inventory/movements"+suffix,"GET",undefined,auth(actor)));
const get = (id) => ok(request("/purchases/" + id));
const line = (purchase_item_id, delivered_quantity, rejected_quantity = "0") =>
  ({ purchase_item_id, delivered_quantity, rejected_quantity, rejection_reason: "DAMAGED_PACKAGING" });
const payload = ({ purchase_id, revision, items }, deliveries = items.map((i) => line(i.purchase_item_id, i.remaining_quantity))) =>
  ({ purchase_id, revision, items: deliveries, received_at: "2025-01-01T00:00:00.000Z", confirmation_request_id: randomUUID() });
const post = (body, status = 201) => ok(request("/confirm", body), status);

before(async () => {
  if (url) {
    assert.match(url, /^postgres(?:ql)?:\/\/[a-z0-9_]+(?::[\w-]+)?@127\.0\.0\.1:\d+\/grn_(?:[a-z0-9]+_)*test(?:\?sslmode=disable)?$/i);
    assert.notEqual(url, process.env.DATABASE_URL);
  }
  process.env.JWT_SECRET = secret;
  api = await startTestApi(url);
  if (!url) return;
  const [db] = await sql("SELECT current_database() AS name,host(inet_server_addr()) AS host");
  assert.equal(db.host, "127.0.0.1");
  assert.equal(db.name, new URL(url).pathname.slice(1));
  assert.deepEqual(await sql("SELECT FROM pg_tables WHERE schemaname='public'"), []);
  for (const path of ["../../../../../database/schema.sql", "./purchaseFixture.sql",
    "../../../../../database/migrations/20261223_add_purchase_pricing_quantity.sql",
    "../../../../../database/migrations/20261224_add_goods_receipt_rejections.sql"]) {
    await sql(await readFile(new URL(path, import.meta.url), "utf8"));
  }
  await sql(`UPDATE suppliers SET supplier_name='Spice Expo (Pvt) Ltd',is_active=false WHERE supplier_id=1;
    UPDATE units SET abbreviation='g' WHERE unit_id=1;
    UPDATE units SET abbreviation='kg' WHERE unit_id=2;
    UPDATE items SET item_name=CASE item_id WHEN 1 THEN 'Cinnamon' WHEN 2 THEN 'Chilli Powder'
      WHEN 3 THEN 'Cloves' ELSE 'Chilli Flakes' END WHERE item_id<=4;
    INSERT INTO stock_balances(location_id,item_id,quantity_on_hand) VALUES(55,1,10);
    INSERT INTO stock_movements(location_id,item_id,performed_by,quantity_change,movement_type,reference_type)
      VALUES(42,1,8,100,'OPENING_BALANCE','OPENING_BALANCE')`);
});
after(async () => api?.close());

async function create(lines = [[1, 10, 1, 1]], status = "ORDERED") {
  const [{ purchase_id }] = await sql(`INSERT INTO purchases(supplier_id,warehouse_location_id,recorded_by,purchase_date,reference_no,status)
    VALUES(1,42,8,'2025-01-01',$1,$2) RETURNING purchase_id`, [randomUUID(), status]);
  for (const values of lines) await sql(`INSERT INTO purchase_items(purchase_id,item_id,quantity,unit_cost,pricing_quantity,line_total)
    VALUES($1,$2,$3,$4,$5,purchase_line_total($3,$4,$5))`, [purchase_id,...values]);
  return purchase_id;
}

test("strict quantities, reasons, duplicates, timestamps and protected fields", () => {
  const body = payload({ purchase_id: 1, revision: "a".repeat(64) }, [line(1,"1")]);
  for (const amount of ["-1","NaN","Infinity","1e2","1.234","1000000000000","",0,NaN,Infinity,"0"]) {
    assert.throws(() => validateConfirmation({ ...body, items: [line(1, amount)] }));
  }
  for (const overrides of [{items:[]},{ items:[line(1,"1"),line(1,"2")] }, { received_by: 7 }, { warehouse_location_id: 55 },
    { received_at:"2025-02-30T00:00:00.000Z" }, { confirmation_request_id:"bad" }]) {
    assert.throws(() => validateConfirmation({ ...body, ...overrides }));
  }
  for (const fields of [{rejection_reason:null},{rejection_reason:"OTHER"},{rejected_quantity:"2"},{accepted_quantity:"1"}]) {
    assert.throws(() => validateConfirmation({ ...body, items:[{ ...line(1,"1","1"), ...fields }] }));
  }
  assert.equal(validateConfirmation(body).items[0].rejection_reason,null);
});

test("JWT missing and invalid", async () => {
  for (const headers of [{}, { Authorization: "Bearer invalid" }]) assert.equal((await api.request(base,"GET",undefined,headers)).status,401);
});

integration("migration preserves existing trigger, opening balance and warehouse feature guards", async () => {
  assert.equal((await sql("SELECT FROM pg_trigger WHERE tgname='trg_receipt_item_guard' AND tgenabled='O'")).length,1);
  for (const actor of [9,11,12]) await ok(request("/stats",null,actor),403);
  await sql("UPDATE location_features SET is_enabled=false WHERE location_id=42");
  try {
    await ok(request("/stats"),403);
    await ok(request("/stats",null,10));
  } finally { await sql("UPDATE location_features SET is_enabled=true WHERE location_id=42"); }
});

integration("eligibility, dates, ownership, spoofing and zero lines", async () => {
  for (const status of ["DRAFT","CANCELLED","RECEIVED","Pending","Completed","UNKNOWN"]) {
    await ok(request("/purchases/" + await create(undefined,status)),409);
  }
  await ok(request("/purchases/3"),404);
  await ok(request("/purchases/" + await create([])),409);
  const order = await get(await create());
  assert.deepEqual((await ok(request("/purchases"))).map((p) => p.purchase_id),[order.purchase_id]);
  const body = payload(order);
  for (const change of [{ received_by: 10 }, { items:[line(1,"1")] }, { items:[line(1,"0"),...body.items] },
    { items:[line(order.items[0].purchase_item_id,"10.01")] }, { received_at:"2024-12-30T00:00:00.000Z" },
    { received_at:"2099-01-01T00:00:00.000Z" }]) await post({ ...body,...change },400);
});

integration("rejected-only, mixed, repeated partial and final receipts preserve pricing and cancellation rules", async () => {
  const id = await create([[1,1000,300,100],[3,500,500,100],[2,100,450,1]]);
  const before = await get(id);
  const [a,b,c] = before.items.map((i) => i.purchase_item_id);
  assert.equal(before.total_amount,"50500.00");
  const terms = () => sql("SELECT * FROM purchase_items WHERE purchase_id=$1 ORDER BY purchase_item_id",[id]);
  const original = await terms();
  const reject = await post(payload(before,[line(a,"1","1"),line(b,"0")]));
  assert.equal(reject.purchase_status,"ORDERED");
  assert.equal(reject.items.length,1);
  assert.deepEqual(reject.movements,[]);
  assert.equal((await movements("?movement_type=PURCHASE_RECEIPT")).pagination.total,0);
  assert.deepEqual(await sql("SELECT FROM goods_receipt_items"),[]);
  assert.equal((await get(id)).delivery_progress.inconsistent,false);
  await ok(api.request("/purchases/"+id+"/cancel","PATCH",{},auth()),409);
  await assert.rejects(sql("INSERT INTO goods_receipt_rejections(goods_receipt_id,purchase_item_id,rejected_quantity,rejection_reason) VALUES($1,1,1,'OTHER')",[reject.goods_receipt_id]),/receipt purchase/);
  const mixed = await post(payload(before,[line(a,"901.25","1.25"),line(b,"500","500"),line(c,"0")]));
  assert.equal(mixed.purchase_status,"PARTIALLY_RECEIVED");
  assert.equal(mixed.items[0].accepted_quantity,"900.00");
  assert.equal(mixed.movements.length,1);
  const recorded = (await movements("?movement_type=PURCHASE_RECEIPT&item_id=1")).movements;
  assert.equal(recorded.length,1);
  assert.equal(recorded[0].quantity_change,"900.00");
  assert.equal(recorded[0].receipt_reference,mixed.receipt_reference);
  const next = await get(id);
  assert.deepEqual(next.items.map((i) => i.remaining_quantity),["100.00","500.00","100.00"]);
  assert.equal((await post(payload(next,[line(a,"1","1")]))).purchase_status,"PARTIALLY_RECEIVED");
  assert.equal((await post(payload(next,[line(a,"110","10")]))).purchase_status,"PARTIALLY_RECEIVED");
  await post(payload(next,[line(b,"1")]),409);
  assert.equal((await post(payload(await get(id)))).purchase_status,"RECEIVED");
  assert.deepEqual(await terms(),original);
  assert.deepEqual(await sql("SELECT location_id,quantity_on_hand FROM stock_balances WHERE item_id=1 ORDER BY location_id"),
    [{location_id:42,quantity_on_hand:"1100.00"},{location_id:55,quantity_on_hand:"10.00"}]);
  assert.equal((await ok(request("/purchases/"+id+"/history"))).length,5);
  assert.equal((await ok(request("?rejected=true&supplier_id=1&date_from=2025-01-01&limit=1"))).total,4);
  assert.equal((await ok(request("/stats"))).confirmed,5);
  await assert.rejects(sql("INSERT INTO goods_receipt_items(goods_receipt_id,purchase_item_id,received_quantity) VALUES($1,$2,1)",[mixed.goods_receipt_id,a]),/exceeds ordered/);
});

integration("full 500 g at a 100 g price basis, concurrent duplicate, lost response, replay and key conflict", async () => {
  const order = await get(await create([[4,500,250,100]]));
  assert.equal(order.total_amount,"1250.00");
  const body = payload(order);
  const [first,second] = await Promise.all([post(body),post(body)]);
  assert.deepEqual(first,second);
  assert.deepEqual(await post(body),first);
  await post({ ...body, items:[line(order.items[0].purchase_item_id,"499")] },409);
  await ok(request("/confirm",body,9),403);
  assert.equal(first.purchase_status,"RECEIVED");
  const history = await movements("?item_id=4");
  assert.equal(history.pagination.total,1);
  const [row] = history.movements;
  assert.equal(row.movement_id,first.movements[0]);
  assert.equal(row.unit_abbreviation,"g");
  assert.equal(row.performed_by,8);
  assert.equal(row.can_view_receipt,true);
  assert.equal(row.receipt_reference,first.receipt_reference);
  assert.equal(row.quantity_change,"500.00");
  await sql("INSERT INTO features VALUES(98,'STOCK_TRANSFERS'); INSERT INTO location_features VALUES(42,98,true)");
  const restricted = (await movements("/"+row.movement_id,11)).movement;
  assert.equal(restricted.receipt_reference,null);
  assert.equal(restricted.can_view_receipt,false);
  await ok(request("/"+first.goods_receipt_id,null,11),403);
  assert.match(first.receipt_reference,/^GRN-\d{4}-\d{6}$/);
  assert.deepEqual(await ok(request("/"+first.goods_receipt_id)),first);
  assert.deepEqual(await sql("SELECT quantity_on_hand FROM stock_balances WHERE item_id=4"),[{quantity_on_hand:"500.00"}]);
  assert.deepEqual(await sql("SELECT performed_by,quantity_change,reference_type,reference_id,location_id FROM stock_movements WHERE item_id=4 AND movement_type='PURCHASE_RECEIPT'"),
    [{ performed_by:8,quantity_change:"500.00",reference_type:"GOODS_RECEIPT",reference_id:first.goods_receipt_id,location_id:42 }]);
  assert.equal((await sql("SELECT FROM audit_logs WHERE entity_id=$1 AND action='GOODS_RECEIPT_CONFIRM'",[first.goods_receipt_id])).length,1);
  assert.deepEqual(await sql("SELECT quantity_change FROM stock_movements WHERE movement_type='OPENING_BALANCE'"),[{quantity_change:"100.00"}]);
});

integration("concurrent receiving, cancellation and distinct orders incrementing one balance", async () => {
  const order = await get(await create());
  const race = await Promise.all([request("/confirm",payload(order)),request("/confirm",payload(order))]);
  assert.deepEqual(race.map((r) => r.status).sort(),[201,409]);
  const orders = await Promise.all([create(),create()].map(async (id) => get(await id)));
  await Promise.all(orders.map((p) => post(payload(p))));
  assert.equal((await sql("SELECT quantity_on_hand FROM stock_balances WHERE location_id=42 AND item_id=1"))[0].quantity_on_hand,"1130.00");
  const p = await get(await create());
  const results = await Promise.all([request("/confirm",payload(p)),api.request("/purchases/"+p.purchase_id+"/cancel","PATCH",{},auth())]);
  assert.ok([[201,409],[409,200]].some(([a,b]) => results[0].status===a && results[1].status===b));
});

integration("exact fractional increment, numeric overflow, and immutable receipt endpoints", async () => {
  const order = await get(await create([[5,1,1,1]]));
  await sql("INSERT INTO stock_balances(location_id,item_id,quantity_on_hand) VALUES (42,5,999999999999.98)");
  const first = await post(payload(order,[line(order.items[0].purchase_item_id,"0.01")]));
  const next = await get(order.purchase_id);
  await post(payload(next),409);
  assert.equal((await get(order.purchase_id)).items[0].remaining_quantity,"0.99");
  assert.deepEqual(await sql("SELECT quantity_on_hand FROM stock_balances WHERE item_id=5"),[{quantity_on_hand:"999999999999.99"}]);
  for (const method of ["PUT","DELETE"]) await ok(api.request(base+"/"+first.goods_receipt_id,method,{},auth()),404);
});

integration("rejection integrity, filter validation, future orders and administrator confirmation", async () => {
  const id = await create();
  await sql("UPDATE purchases SET purchase_date='2099-01-01' WHERE purchase_id=$1",[id]);
  await ok(request("/purchases/"+id),409);
  for (const query of ["?rejected=maybe","?limit=0","?date_from=2026-02-30"]) await ok(request(query),400);
  const order = await get(await create());
  const body = payload(order);
  const receipt = await ok(request("/confirm",body,10),201);
  assert.equal(receipt.confirmed_by,10);
  await post(body,409);
  for (const [qty,reason,note] of [["NaN","EXCESS",null],["0","EXCESS",null],["1","OTHER"," "],["1","UNKNOWN",null]]) {
    await assert.rejects(sql(`INSERT INTO goods_receipt_rejections
      (goods_receipt_id,purchase_item_id,rejected_quantity,rejection_reason,rejection_note)
      VALUES($1,$2,$3,$4,$5)`,[receipt.goods_receipt_id,order.items[0].purchase_item_id,qty,reason,note]),{ code:"23514" });
  }
});

for (const table of ["goods_receipts","goods_receipt_items","goods_receipt_rejections","stock_balances","stock_movements","purchases","audit_logs","goods_receipt_confirmations"]) {
  integration("rolls back on failure in "+table,async () => {
    const order = await get(await create());
    const snapshot = () => sql(`SELECT
      (SELECT count(*) FROM goods_receipts) headers,(SELECT count(*) FROM goods_receipt_items) accepted,
      (SELECT count(*) FROM goods_receipt_rejections) rejected,(SELECT count(*) FROM stock_movements) movements,
      (SELECT count(*) FROM audit_logs) audits,(SELECT count(*) FROM goods_receipt_confirmations) keys,
      (SELECT sum(quantity_on_hand) FROM stock_balances) stock,(SELECT status FROM purchases WHERE purchase_id=$1) status`,[order.purchase_id]);
    const previous = await snapshot();
    const priorHistory = (await movements()).movements;
    await sql(`ALTER TABLE ${table} ADD CONSTRAINT grn_failure CHECK(false) NOT VALID`);
    try {
      await post(payload(order,[line(order.items[0].purchase_item_id,"5","1")]),500);
      assert.deepEqual(await snapshot(),previous);
      assert.deepEqual((await movements()).movements,priorHistory);
    } finally { await sql(`ALTER TABLE ${table} DROP CONSTRAINT grn_failure`); }
  });
}

integration("confirmed receipt with mismatched item or quantity cannot be opened from history", async () => {
  const receipt = await post(payload(await get(await create())));
  const id = receipt.movements[0];
  await sql("UPDATE stock_movements SET quantity_change=0.25 WHERE movement_id=$1",[id]);
  assert.equal((await movements("/"+id)).movement.reference_state,"QUANTITY_MISMATCH");
  await sql("UPDATE stock_movements SET item_id=2 WHERE movement_id=$1",[id]);
  assert.equal((await movements("/"+id)).movement.reference_state,"UNRESOLVED");
});

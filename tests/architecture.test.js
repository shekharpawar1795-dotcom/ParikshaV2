import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { connect, stmt } from "../src/db/database.js";
import { upgrade } from "../src/db/migration.js";
import { samples } from "../src/server/seed.js";
import { commerce } from "../src/server/commerce.js";

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), "pariksha-check-"));
  const file = join(dir, "source.db");
  const ctx = connect({ url: "file:" + file });
  t.after(async () => {
    ctx.db.close();
    await rm(dir, { recursive: true, force: true });
  });
  return { ...ctx, file, dir };
}
test("50 papers, 5,000 assignments, independent revisions, question lineage and atomic publishing", async (t) => {
  const ctx = await setup(t),
    { one, run } = ctx;
  const lib = await upgrade(ctx);
  const s = structuredClone(samples[0]);
  s.version = 0;
  const first = s.papers[0];
  first.questions = Array.from({ length: 100 }, (_, i) => ({
    ...first.questions[i % 8],
    en: i + 1 + " " + first.questions[i % 8].en,
  }));
  s.papers = Array.from({ length: 50 }, (_, i) => ({
    ...first,
    id: "paper-" + i,
  }));
  assert.ok(Buffer.byteLength(JSON.stringify(s)) > 3500000);
  const { papers, ...header } = s,
    refs = [];
  for (const p of papers) refs.push(await lib.stage(header, p));
  await lib.publish({ ...header, papers: refs });
  const count = async (table) =>
    (await one("SELECT count(*) n FROM " + table)).n;
  assert.equal(await count("questions"), 100);
  assert.equal(await count("test_questions"), 5000);
  const orig = await lib.load(s.id, 1, "paper-0");
  assert.ok(!("answer" in orig.body[0]));
  const changed = await lib.paper(refs[0].snapshot);
  changed.questions[0].answer = "A";
  changed.questions[0].rule.marks = 4;
  const updated = await lib.stage(header, changed);
  const edit = { ...header, version: 1, papers: [updated, ...refs.slice(1)] };
  const r = await Promise.allSettled([lib.publish(edit), lib.publish(edit)]);
  assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(await count("questions"), 100);
  assert.equal(await count("question_versions"), 101);
  assert.equal(await count("published_tests"), 51);
  assert.equal((await lib.load(s.id, 2, "paper-0")).questions[0].answer, "A");
  assert.equal((await lib.load(s.id, 2, "paper-0")).body[0].rule.marks, 4);
  assert.equal((await lib.load(s.id, 1, "paper-0")).questions[0].answer, "B");
  assert.equal((await lib.load(s.id, 2, "paper-1")).questions[0].answer, "B");
  assert.equal((await run("PRAGMA foreign_key_check")).rows.length, 0);
  await assert.rejects(
    run("INSERT INTO test_questions VALUES('invalid',1,'invalid','{}')"),
  );
});
test("checkout race, capture replay, pending reconciliation, expiry and out-of-order refunds", async (t) => {
  const ctx = await setup(t),
    lib = await upgrade(ctx);
  const { one, run } = ctx;
  const set = { ...samples[1], version: 0, validityDays: 30 };
  await lib.publish(set);
  const u = "user",
    info = { id: set.id, version: 1 };
  await run(
    "INSERT INTO accounts(uid,email) VALUES(?,?)",
    u,
    "test@example.com",
  );
  let sent = 0,
    remote = [],
    paid = [],
    cancelled = [];
  const razor = async (path, body) => {
    if (path === "orders") {
      sent++;
      const row = { ...body, id: "order_" + sent };
      remote.push(row);
      await new Promise((r) => setTimeout(r, 20));
      return row;
    }
    if (path.startsWith("orders?")) return { items: remote };
    if (path.endsWith("/refunds")) return { items: cancelled };
    return { items: paid };
  };
  const store = commerce(ctx, { razor, env: { RAZORPAY_ID: "test" } });
  const requests = await Promise.allSettled(
    Array.from({ length: 6 }, () => store.checkout(u, info)),
  );
  assert.equal(sent, 1);
  assert.equal(requests.filter((x) => x.status === "fulfilled").length, 1);
  const pending = await store.checkout(u, info);
  assert.equal(pending.id, "order_1");
  const p = {
    order_id: pending.id,
    id: "pay_one",
    status: "captured",
    currency: "INR",
    amount: set.price * 100,
  };
  await assert.rejects(store.capture({ ...p, amount: 1 }, u));
  await assert.rejects(store.capture(p, "other"));
  const grants = await Promise.all([
    store.capture(p, u),
    store.capture(p),
    store.capture(p),
  ]);
  assert.equal(grants.filter((x) => x.applied).length, 1);
  const access = () => one("SELECT * FROM purchases");
  const granted = await access();
  assert.equal(granted.expires - granted.granted, 30 * 86400000);
  await assert.rejects(store.checkout(u, info));
  await run("UPDATE purchases SET expires=1");
  const second = await store.checkout(u, info);
  const next = { ...p, order_id: second.id, id: "pay_two" };
  await store.refund(next.id, "refund_2", 100);
  await store.capture(next);
  assert.equal((await access()).payment, p.id);
  const third = await store.checkout(u, info);
  const last = { ...p, order_id: third.id, id: "pay_three" };
  paid = [last];
  await store.reconcile(remote[2].receipt, "owner");
  assert.equal((await access()).payment, last.id);
  await store.refund(p.id, "refund_1", 100);
  assert.equal((await access()).payment, last.id);
  await store.refund(last.id, "refund_3", 100);
  await store.refund(last.id, "refund_3", 100);
  await store.capture(last);
  assert.equal(await access(), undefined);
  assert.equal((await one("SELECT count(*) n FROM refunds")).n, 3);
  assert.equal((await one("SELECT count(*) n FROM payments")).n, 3);
  // Lost order creation response must not issue a second order.
  const lost = commerce(ctx, {
    razor: async (...a) => {
      await razor(...a);
      throw Error("disconnected");
    },
  });
  await assert.rejects(lost.checkout(u, info));
  await assert.rejects(store.checkout(u, info));
  paid = [];
  await store.reconcile(remote.at(-1).receipt, "owner");
  assert.equal((await store.checkout(u, info)).id, "order_4");
  assert.equal(sent, 4);
});
test("verified restore and restartable legacy migration preserve history, sessions, active work and access", async (t) => {
  const ctx = await setup(t),
    { db, dir, file } = ctx;
  await db.executeMultiple(`
 CREATE TABLE catalog(id TEXT PRIMARY KEY,v INTEGER);
 CREATE TABLE versions(id TEXT,v INTEGER,data TEXT,PRIMARY KEY(id,v));
 CREATE TABLE attempts(id TEXT PRIMARY KEY,uid TEXT,s TEXT,p TEXT,v INTEGER,title TEXT,deadline INTEGER,rev INTEGER,answers TEXT,score REAL,total REAL);
 CREATE TABLE orders(id TEXT PRIMARY KEY,uid TEXT,s TEXT,amount INTEGER,payment TEXT);
 CREATE TABLE sessions(digest TEXT PRIMARY KEY,uid TEXT,email TEXT,expires INTEGER);
 INSERT INTO sessions VALUES('token','student','legacy@example.com',9999999999999);
 INSERT INTO catalog VALUES('set-1',2);
 INSERT INTO attempts VALUES('prior','student','set-1','general',1,'Original',125,1,'{"0":"A"}',2,16);
 INSERT INTO attempts VALUES('open','student','set-1','general',2,'Revised',9999999999999,3,'{"1":"B"}',NULL,NULL);
 INSERT INTO orders VALUES('order_test','student','set-1',49900,'pay_test');
 `);
  const v = samples[1];
  await db.batch([
    stmt("INSERT INTO versions VALUES('set-1',1,?)", JSON.stringify(v)),
    stmt(
      "INSERT INTO versions VALUES('set-1',2,?)",
      JSON.stringify({ ...v, version: 2, name: "Edited" }),
    ),
  ]);
  const backup = join(dir, "backup.db"),
    restored = join(dir, "restored.db");
  const maintenance = (...args) =>
    execFileSync(process.execPath, ["scripts/maintenance.js", ...args], {
      env: { ...process.env, DEMO_FILE: file },
    });
  maintenance("backup", "--local", backup);
  maintenance("restore", backup, restored);
  const copy = connect({ url: "file:" + restored });
  t.after(() => copy.db.close());
  await assert.rejects(upgrade(copy));
  await upgrade(copy, { migrate: true });
  await upgrade(copy, { migrate: true });
  assert.equal(
    (await copy.one("SELECT score FROM results WHERE id='prior'")).score,
    2,
  );
  assert.equal(
    (await copy.one("SELECT rev FROM attempt_answers WHERE id='open'")).rev,
    3,
  );
  assert.equal(
    (await copy.one("SELECT answers FROM attempt_answers WHERE id='open'"))
      .answers,
    '{"1":"B"}',
  );
  assert.equal(
    (await copy.one("SELECT uid FROM sessions WHERE digest='token'")).uid,
    "student",
  );
  assert.equal(
    (await copy.one("SELECT payment FROM purchases")).payment,
    "pay_test",
  );
  assert.equal((await copy.run("PRAGMA foreign_key_check")).rows.length, 0);
  assert.equal((await copy.one("SELECT v FROM test_series")).v, 2);
});

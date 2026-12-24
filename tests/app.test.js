import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createClient } from "@libsql/client";
import { series, grade, resolve } from "../src/shared/domain.js";
import { samples } from "../src/server/seed.js";
import { randomUUID, randomBytes, createHash } from "node:crypto";
test("marking, duplicates, blank, overrides and penalties", () => {
  const s = structuredClone(samples[0]),
    p = s.papers[0];
  p.rule = { unit: "1/n", negative: 3 };
  const q = p.questions[1];
  q.rule = { marks: 3 };
  for (const [method, scores] of Object.entries({
    Exact: [-1, -1],
    Partial: [1.5, -1],
    "Per option": [1.5, 0.5],
    "Partial without penalty": [1.5, 0],
  })) {
    q.rule.method = method;
    const x = resolve(s, p)[1];
    assert.equal(grade(x, "C,A"), 3);
    assert.equal(grade(x, ""), 0);
    assert.equal(grade(x, "A,A"), scores[0]);
    assert.equal(grade(x, "A,D"), scores[1]);
  }
  assert.equal(grade(resolve(s, p)[5], "36"), 2);
  q.answer = "Z";
  assert.equal(series.safeParse(s).success, false);
});
test("access, deadlines, revision conflicts and simultaneous start/save/finish", async (t) => {
  const file = join(tmpdir(), randomUUID() + ".db");
  const server = spawn(process.execPath, ["server.js", "--demo"], {
    env: { ...process.env, DEMO_FILE: file, PORT: "8157" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => server.kill());
  await once(server.stdout, "data");
  const cookies = new Map();
  async function call(uid, path, body, status = 200) {
    const r = await fetch("http://127.0.0.1:8157/api/" + path, {
      headers: {
        ...(cookies.has(uid)
          ? { cookie: "local_session=" + cookies.get(uid) }
          : { Authorization: "Bearer demo-" + uid }),
        "Content-Type": "application/json",
      },
      method: body ? "POST" : "GET",
      body: body && JSON.stringify(body),
    });
    const result = await r.json();
    assert.equal(r.status, status, JSON.stringify(result).slice(0, 150));
    return result;
  }
  const b = { s: "set-0", p: "general", v: 1 };
  await call(1, "admin/bank", undefined, 403);
  await call(1, "start", { ...b, s: "set-1" }, 403);
  await call(1, "verify", {}, 403);
  const [a, c] = await Promise.all([call(1, "start", b), call(1, "start", b)]);
  assert.equal(a.id, c.id);
  await call(2, "attempt/" + a.id, undefined, 404);
  assert.ok(!JSON.stringify(a.questions).includes('"explanation"'));
  const save = { id: a.id, rev: 0, answers: { 0: "B" } };
  await call(1, "save", save);
  await call(1, "save", save);
  await call(1, "save", { ...save, answers: { 0: "A" } }, 409);
  const db = createClient({ url: "file:" + file });
  await db.execute("UPDATE exam_attempts SET deadline=1");
  await call(1, "save", { ...save, rev: 1 }, 409);
  const late = await call(1, "finish", {
    ...save,
    rev: 1,
    answers: { 1: "A,C" },
  });
  assert.equal(late.score, 2);
  assert.deepEqual(late.answers, save.answers);
  // Two different submissions in one write batch must resolve to the same durable result.
  const retryAttempt = await call(1, "start", b);
  const submissions = await Promise.all(
    ["A", "B"].map((key) =>
      call(1, "finish", { id: retryAttempt.id, rev: 0, answers: { 0: key } }),
    ),
  );
  const readback = await call(1, "attempt/" + retryAttempt.id);
  assert.ok(readback.answers[0]);
  for (const r of submissions) {
    assert.equal(r.score, readback.score);
    assert.deepEqual(r.answers, readback.answers);
  }
  await call(1, "admin/reports", undefined, 403);
  await call(1, "instructions", { ...b, s: "set-1" }, 403);
  await call(1, "order", { id: "set-1", version: 1 });
  assert.ok((await call(1, "instructions", { ...b, s: "set-1" })).instructions);
  await db.execute("UPDATE purchases SET expires=1");
  await call(1, "start", { ...b, s: "set-1" }, 403);
  const N = Number(process.env.STUDENTS || 100);
  const all = Array.from({ length: N }, (_, i) => "s" + i);
  // Model already signed-in students, including the session read on every call.
  await db.batch(
    all.map((uid) => ({
      sql: "INSERT INTO accounts(uid,email) VALUES(?,?)",
      args: [uid, uid + "@example.com"],
    })),
  );
  await db.batch(
    all.map((uid) => {
      const token = randomBytes(32).toString("hex");
      cookies.set(uid, token);
      return {
        sql: "INSERT INTO sessions VALUES(?,?,?,?)",
        args: [
          createHash("sha256").update(token).digest("hex"),
          uid,
          uid + "@example.com",
          Date.now() + 600000,
        ],
      };
    }),
    "write",
  );
  db.close();
  const start = Date.now();
  const attempts = await Promise.all(all.map((u) => call(u, "start", b)));
  assert.equal(new Set(attempts.map((x) => x.id)).size, N);
  const bodies = attempts.map(({ id }, i) => ({
    id,
    rev: 0,
    answers: { 0: i % 2 ? "A" : "B" },
  }));
  await Promise.all(all.map((u, i) => call(u, "save", bodies[i])));
  await Promise.all(
    all.map(async (u, i) => {
      const r = await call(u, "finish", { ...bodies[i], rev: 1 });
      assert.equal(r.score, i % 2 ? -0.5 : 2);
      assert.ok(r.questions[0].explanation.en);
    }),
  );
  const retry = await call(all[0], "finish", bodies[0]);
  assert.equal(retry.score, 2);
  console.log(N, "local users in", Date.now() - start, "ms");
});
import { signed, matchesOrder } from "../src/server/payments.js";
import { createHmac } from "node:crypto";
test("payment verification binds the signed order, account, amount, currency and capture state", () => {
  const payload = "order_a|pay_a";
  const sig = createHmac("sha256", "test-key").update(payload).digest("hex");
  assert.equal(signed("test-key", payload, sig), true);
  assert.equal(signed("test-key", "order_b|pay_a", sig), false);
  assert.equal(signed("test-key", payload, sig + "00"), false);
  const o = { id: "order_a", amount: 49900, uid: "student-a" };
  const p = {
    order_id: o.id,
    id: "pay_a",
    currency: "INR",
    status: "captured",
    amount: o.amount,
  };
  assert.ok(matchesOrder(o, p, o.uid));
  assert.ok(!matchesOrder(o, p, "student-b"));
  for (const change of [
    { status: "authorized" },
    { currency: "USD" },
    { order_id: "order_b" },
    { amount: 1 },
  ])
    assert.ok(!matchesOrder(o, { ...p, ...change }, o.uid));
});

import express from "express";
import { accounts } from "../src/server/accounts.js";
test("verified accounts, secure cookie, one-time links, reset revocation, admin and expiry", async (t) => {
  const db = createClient({ url: "file:" + join(tmpdir(), randomUUID() + ".db") });
  const app = express(),
    origin = "https://exam.example.com",
    email = "student@example.com",
    owner = "owner@example.com",
    password = "A student password";
  const mail = [];
  const session = await accounts({
    app,
    db,
    origin,
    adminEmail: owner,
    demo: false,
    send: async (to, action, url) => mail.push({ to, action, url }),
  });
  app.get("/who", session, (req, res) =>
    res.json({ uid: req.uid, admin: req.admin, email: req.email }),
  );
  app.use((err, req, res, next) =>
    res.status(err.status || 500).json({ error: err.message }),
  );
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    db.close();
  });
  const base = "http://127.0.0.1:" + server.address().port;
  async function post(path, body, status = 200, cookie = "") {
    const r = await fetch(base + "/api/auth/" + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify(body),
    });
    const data = await r.json();
    assert.equal(r.status, status, JSON.stringify(data));
    if (status === 200) assert.deepEqual(data, {});
    return r.headers.get("set-cookie");
  }
  const who = async (cookie) =>
    (await fetch(base + "/who", { headers: { cookie } })).json();
  const link = () => mail.at(-1).url.split("/").pop();
  async function register(email) {
    await post("request", { email, action: "register" });
    assert.equal(mail.at(-1).to, email);
    assert.equal(mail.at(-1).url, origin + "/#password/" + link());
    await post("password", { password, token: link() });
  }
  await post("request", { email, action: "reset" });
  assert.equal(mail.length, 0);
  await register(email);
  await post("password", { password, token: link() }, 400);
  await post("request", { email, action: "register" });
  assert.equal(mail.length, 1);
  const cookie = await post("login", { email: email.toUpperCase(), password });
  for (const prop of ["__Host-pariksha=", "Secure", "HttpOnly", "SameSite=Lax"])
    assert.ok(cookie.includes(prop));
  const old = cookie.split(";")[0];
  const first = await who(old);
  assert.equal(first.email, email);
  assert.equal(first.admin, false);
  await post("request", { email, action: "reset" });
  assert.equal(mail.at(-1).action, "reset");
  const updated = password + " updated";
  await post("password", { password: updated, token: link() });
  assert.deepEqual(await who(old), {});
  await post("login", { email, password }, 401);
  const current = (await post("login", { email, password: updated })).split(
    ";",
  )[0];
  assert.deepEqual(await who(current), first);
  await post("logout", {}, 200, current);
  assert.deepEqual(await who(current), {});
  await register(owner);
  const admin = (await post("login", { email: owner, password })).split(";")[0];
  assert.equal((await who(admin)).admin, true);
  await post("request", { email: owner, action: "reset" });
  await db.execute("UPDATE accounts SET link_until=1");
  await post("password", { password, token: link() }, 400);
  await db.execute("UPDATE sessions SET expires=1");
  assert.deepEqual(await who(admin), {});
});

import sharp from "sharp";
test("Turso images persist, deduplicate and enforce attempt and result boundaries", async (t) => {
  const file = join(tmpdir(), randomUUID() + ".db");
  const base = "http://127.0.0.1:8159/api/";
  let server;
  async function start() {
    server = spawn(process.execPath, ["server.js", "--demo"], {
      env: { ...process.env, DEMO_FILE: file, PORT: "8159" },
      stdio: ["ignore", "pipe", "inherit"],
    });
    await once(server.stdout, "data");
  }
  await start();
  t.after(() => server.kill());
  async function call(
    path,
    user,
    body,
    status = 200,
    type = "application/json",
  ) {
    const r = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: {
        ...(user ? { Authorization: "Bearer demo-" + user } : {}),
        "Content-Type": type,
      },
      body: body && (Buffer.isBuffer(body) ? body : JSON.stringify(body)),
    });
    assert.equal(r.status, status, path);
    if (r.headers.get("content-type").includes("image/"))
      return Buffer.from(await r.arrayBuffer());
    return r.json();
  }
  const png = (color) =>
    sharp({ create: { width: 80, height: 48, channels: 3, background: color } })
      .png()
      .toBuffer();
  const upload = async (color) =>
    (await call("admin/image", "admin", await png(color), 200, "image/png"))
      .url;
  await call("admin/image", "student", await png("red"), 403, "image/png");
  await call(
    "admin/image",
    "admin",
    Buffer.from("Not an image"),
    400,
    "image/png",
  );
  const prompt = await upload("red"),
    option = await upload("blue"),
    solution = await upload("green");
  assert.equal(await upload("red"), prompt);
  const database = createClient({ url: "file:" + file });
  const stored = await database.execute(
    "SELECT kind,length(data) AS bytes FROM media",
  );
  assert.equal(stored.rows.length, 3);
  assert.ok(
    stored.rows.every((x) => x.kind === "image/webp" && x.bytes <= 524288),
  );
  database.close();
  const set = { ...structuredClone(samples[0]), version: 0, id: "illustrated" };
  const q = set.papers[0].questions[0];
  q.img = prompt;
  q.options[0].img = option;
  q.explanation.img = "/api/media/" + "a".repeat(64);
  await call("admin/save", "admin", set, 400);
  q.explanation.img = solution;
  await call("admin/save", "admin", set);
  const a = await call("start", "student", {
    s: set.id,
    p: set.papers[0].id,
    v: 1,
  });
  assert.ok(!JSON.stringify(a).includes(solution));
  const get = (url, user = "student", status = 200) =>
    call(url.slice(5) + "?attempt=" + a.id, user, undefined, status);
  await get(prompt, null, 401);
  await get(option, "other", 403);
  await get(solution, "student", 403);
  await call(prompt.slice(5), "student", undefined, 403);
  assert.equal((await sharp(await get(option)).metadata()).width, 80);
  server.kill();
  await once(server, "exit");
  await start();
  const batch = await Promise.all(
    Array.from({ length: 15 }, () => get(prompt)),
  );
  assert.ok(batch.every((b) => b.equals(batch[0])));
  assert.equal((await sharp(batch[0]).metadata()).format, "webp");
  await get(solution, "student", 403);
  await call("finish", "student", { id: a.id, rev: 0, answers: {} });
  assert.equal((await sharp(await get(solution)).metadata()).width, 80);
  await get(solution, "other", 403);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { settings } from "../src/server/config.js";
import { createApp } from "../src/server/app.js";
import { connect } from "../src/db/database.js";

// Fictional settings. The HTTP test injects an in-memory database and never sends email.
const example = {
  APP_URL: "https://sample-123.run.app",
  ADMIN_EMAIL: "admin@sample.test",
  TURSO_DATABASE_URL: "libsql://demo.invalid",
  TURSO_AUTH_TOKEN: "sample-db-token",
  RAZORPAY_ID: "rzp_test_sample",
  RAZORPAY_SECRET: "sample-key-secret",
  WEBHOOK_SECRET: "sample-hook-secret",
  SMTP_HOST: "smtp.invalid",
  SMTP_USER: "sender@sample.test",
  SMTP_PASS: "sample-smtp-key",
  SMTP_FROM: "Pariksha <sender@sample.test>",
  PORT: "3000",
};

test("AI Studio public URL fallback, port, mail formats and proxy settings", () => {
  const config = settings(example);
  assert.deepEqual(config.errors, []);
  assert.deepEqual(config.mailErrors, []);
  assert.equal(config.env.APP_ORIGIN, example.APP_URL);
  assert.equal(config.port, 3000);
  assert.deepEqual(config.mail.from, {
    name: "Pariksha",
    address: example.SMTP_USER,
  });
  const other = settings({
    ...example,
    APP_ORIGIN: "https://mock.school/",
    SMTP_FROM: example.SMTP_USER,
    PORT: "8180",
  });
  assert.equal(other.env.APP_ORIGIN, "https://mock.school");
  assert.equal(other.mail.from.address, example.SMTP_USER);
  assert.equal(other.port, 8180);
  for (const [name, value] of Object.entries({
    APP_ORIGIN: "https://replace-me.example",
    ADMIN_EMAIL: "owner@example.com",
    TRUST_PROXY_HOPS: "true",
    PORT: "abc",
    TURSO_DATABASE_URL: "file:demo.db",
  })) {
    assert.ok(settings({ ...example, [name]: value }).errors.includes(name));
  }
  assert.equal(
    settings({ ...example, SMTP_FROM: "bad\r\n <sender@sample.test>" }).mail,
    null,
  );
  assert.ok(settings({ K_SERVICE: "pariksha" }, true).errors.length);
});

test("production preflight lists all invalid field names and never prints values", () => {
  const result = spawnSync(process.execPath, ["scripts/preflight.js"], {
    env: { ...example, RAZORPAY_ID: "", SMTP_PASS: "", ADMIN_EMAIL: "bad" },
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  for (const name of ["RAZORPAY_ID", "SMTP_PASS", "ADMIN_EMAIL"])
    assert.ok(result.stderr.includes(name));
  for (const value of [
    example.RAZORPAY_SECRET,
    example.TURSO_AUTH_TOKEN,
    example.WEBHOOK_SECRET,
    example.SMTP_USER,
  ])
    assert.ok(!(result.stderr + result.stdout).includes(value));
});

test("production with missing SMTP rejects mail before a write, without enabling demo identities", async (t) => {
  const cfg = settings({ ...example, SMTP_PASS: "" });
  assert.deepEqual(cfg.errors, []);
  assert.deepEqual(cfg.mailErrors, ["SMTP_PASS"]);
  const ctx = connect({ url: "file::memory:" });
  const app = await createApp(ctx, cfg, resolve("dist"));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
    ctx.db.close();
  });
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const get = (path) =>
    fetch(base + path, { headers: { Authorization: "Bearer demo-admin" } });
  assert.deepEqual(await (await get("/api/config")).json(), {
    demo: false,
    emailEnabled: false,
  });
  assert.equal((await get("/api/admin/bank")).status, 401);
  assert.deepEqual((await (await get("/api/home")).json()).sets, []);
  const request = (origin) =>
    fetch(base + "/api/auth/request", {
      method: "POST",
      headers: { "Content-Type": "application/json", origin },
      body: JSON.stringify({ action: "register", email: example.ADMIN_EMAIL }),
    });
  assert.equal((await request("https://elsewhere.test")).status, 403);
  assert.equal((await request(example.APP_URL)).status, 503);
  assert.equal((await ctx.one("select count(*) n from accounts")).n, 0);
});

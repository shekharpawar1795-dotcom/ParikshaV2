import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash, randomBytes } from "node:crypto";
import { connect, stmt, check } from "../src/db/database.js";
import { samples } from "../src/server/seed.js";
import { upgrade } from "../src/db/migration.js";
import assert from "node:assert/strict";
const remote = process.argv.includes("--staging");
const n = Number(process.env.STUDENTS || 100);
check(Number.isInteger(n) && n > 0 && n <= 5000, "Set STUDENTS to 1–5000");
let server, dir, cookies, config;
const base = remote ? process.env.STAGING_ORIGIN : "http://127.0.0.1:8167";
async function prepare() {
  if (remote) {
    check(
      base?.startsWith("https://") &&
        new URL(base).origin === base &&
        process.env.STAGING_CONFIRM === "dedicated",
      "Use only a dedicated HTTPS staging environment",
    );
    const file = JSON.parse(
      await readFile(process.env.STAGING_FIXTURE, "utf8"),
    );
    cookies = file.sessions.slice(0, n).map((s) => {
      check(/^[0-9a-f]{64}$/.test(s), "Invalid session fixture");
      return "__Host-pariksha=" + s;
    });
    check(
      new Set(cookies).size === n,
      "Supply distinct staging student sessions",
    );
    config = file.test;
    return;
  }
  dir = await mkdtemp(join(tmpdir(), "pariksha-load-"));
  const dbfile = join(dir, "bench.db");
  const ctx = connect({ url: "file:" + dbfile });
  const lib = await upgrade(ctx);
  const set = structuredClone(samples[0]),
    p = set.papers[0];
  p.questions = Array.from({ length: 100 }, (_, i) => ({
    ...p.questions[i % 8],
    en: i + 1 + " " + p.questions[i % 8].en,
  }));
  p.minutes = 60;
  await lib.publish({ ...set, version: 0 });
  config = { s: set.id, p: p.id, v: 1 };
  cookies = [];
  for (let k = 0; k < n; k += 100) {
    const batch = [];
    for (let i = k; i < Math.min(n, k + 100); i++) {
      const token = randomBytes(32).toString("hex"),
        uid = "bench-" + i,
        email = uid + "@example.com";
      cookies.push("local_session=" + token);
      batch.push(
        stmt("INSERT INTO accounts(uid,email) VALUES(?,?)", uid, email),
        stmt(
          "INSERT INTO sessions VALUES(?,?,?,?)",
          createHash("sha256").update(token).digest("hex"),
          uid,
          email,
          Date.now() + 3600000,
        ),
      );
    }
    await ctx.db.batch(batch);
  }
  ctx.db.close();
  server = spawn(process.execPath, ["server.js", "--demo"], {
    env: { ...process.env, PORT: "8167", DEMO_FILE: dbfile },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await Promise.race([
    once(server.stdout, "data"),
    once(server, "exit").then(() => {
      throw Error("Server stopped");
    }),
  ]);
}
const call = async (i, path, body) => {
  const response = await fetch(base + "/api/" + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookies[i],
      Origin: base,
    },
    redirect: "error",
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90000),
  });
  if (!response.ok) throw Error("HTTP " + response.status);
  return response.json();
};
async function wave(name, fn) {
  const times = [],
    start = performance.now();
  const rows = await Promise.allSettled(
    cookies.map(async (_, i) => {
      const t = performance.now(),
        result = await fn(i);
      times.push(performance.now() - t);
      return result;
    }),
  );
  times.sort((a, b) => a - b);
  const failures = rows.filter((x) => x.status === "rejected");
  const p = (q) => Math.round(times[Math.ceil(q * times.length) - 1]);
  console.log(
    JSON.stringify({
      wave: name,
      students: n,
      errors: failures.length,
      p50ms: p(0.5),
      p95ms: p(0.95),
      p99ms: p(0.99),
      elapsedMs: Math.round(performance.now() - start),
    }),
  );
  if (failures.length) throw failures[0].reason;
  return rows.map((r) => r.value);
}
try {
  await prepare();
  const attempts = await wave("start", (i) => call(i, "start", config));
  assert.equal(new Set(attempts.map((a) => a.id)).size, n);
  const answers = attempts.map((a) => {
    assert.equal(a.score, null);
    assert.ok(!a.questions.some((q) => "answer" in q));
    return { id: a.id, rev: a.rev, answers: {} };
  });
  for (let j = 1; j <= 3; j++) {
    await wave("save " + j, async (i) => {
      const b = answers[i];
      for (
        let k = 0;
        k < Math.ceil((attempts[i].questions.length * j) / 3);
        k++
      )
        b.answers[k] = (i + k) % 2 ? "A" : "B";
      const saved = await call(i, "save", b);
      assert.equal(saved.rev, b.rev + 1);
      b.rev = saved.rev;
    });
  }
  await wave("finish", async (i) => {
    const r = await call(i, "finish", answers[i]);
    assert.equal(r.id, answers[i].id);
    assert.ok(Number.isFinite(r.score));
    assert.deepEqual(r.answers, answers[i].answers);
  });
  if (!remote) {
    const ctx = connect({ url: "file:" + join(dir, "bench.db") });
    console.log(await ctx.one("SELECT count(*) AS completed FROM results"));
    ctx.db.close();
  }
} finally {
  if (server && server.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
  if (dir) await rm(dir, { recursive: true, force: true });
}

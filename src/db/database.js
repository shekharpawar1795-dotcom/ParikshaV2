import { createClient } from "@libsql/client";
import { readFileSync } from "node:fs";
export const stmt = (sql, ...args) => ({ sql, args });
export function check(ok, message = "Access denied", status = 403) {
  if (!ok) throw Object.assign(Error(message), { status });
}
export const audit = (actor, event, object, detail = "") =>
  stmt(
    "INSERT INTO audit_logs(at,actor,event,object,detail) VALUES(?,?,?,?,?)",
    Date.now(),
    actor,
    event,
    object,
    String(detail),
  );
export function connect(config) {
  const client = createClient(config);
  const metrics = {
    since: Date.now(),
    calls: 0,
    statements: 0,
    returned: 0,
    affected: 0,
    errors: 0,
    elapsedMs: 0,
    slow: 0,
    cacheHits: 0,
    cacheMisses: 0,
  };
  async function measured(fn, n) {
    const start = performance.now();
    metrics.calls++;
    metrics.statements += n;
    try {
      const r = await fn();
      for (const row of Array.isArray(r) ? r : [r]) {
        metrics.returned += row.rows?.length || 0;
        metrics.affected += row.rowsAffected || 0;
      }
      return r;
    } catch (e) {
      metrics.errors++;
      throw e;
    } finally {
      const duration = performance.now() - start;
      metrics.elapsedMs += Math.round(duration);
      if (duration >= 500) metrics.slow++;
    }
  }
  const db = {
    execute: (q) => measured(() => client.execute(q), 1),
    batch: (q, mode = "write") =>
      measured(() => client.batch(q, mode), q.length),
    executeMultiple: (s) => client.executeMultiple(s),
    close: () => client.close(),
  };
  const run = (sql, ...args) => db.execute(stmt(sql, ...args)),
    one = async (...a) => (await run(...a)).rows[0];
  return { db, run, one, metrics };
}
export async function schema(ctx, { migrate = false, demo = false } = {}) {
  const { db, one } = ctx;
  const exists = async (name) =>
    !!(await one(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
      name,
    ));
  check(
    (await one("PRAGMA foreign_keys")).foreign_keys === 1,
    "Enable foreign key enforcement in libSQL before starting.",
    500,
  );
  if (
    (await exists("schema_migrations")) &&
    (await one("SELECT 1 FROM schema_migrations WHERE version=2"))
  )
    return false;
  const legacy = await exists("catalog");
  check(
    !legacy || demo || migrate,
    "Back up the database, stop the old application and run npm run migrate before starting.",
    500,
  );
  await db.executeMultiple(
    readFileSync(new URL("./schema.sql", import.meta.url), "utf8"),
  );
  if (!legacy)
    await db.execute(
      "INSERT OR IGNORE INTO schema_migrations VALUES(2,unixepoch()*1000)",
    );
  return legacy;
}

// Only bounded, revision-guarded exam statements use this queue. No network
// calls or payment operations run inside the transaction. A failed transaction
// rolls back all its statements. Isolate individual requests on a constraint error.
export function examWriter({ db, metrics }) {
  let pending = [],
    timer,
    bytes = 0;
  metrics.examBatches = metrics.examRequests = 0;
  async function drain() {
    clearTimeout(timer);
    const group = pending;
    pending = [];
    bytes = 0;
    if (!group.length) return;
    metrics.examBatches++;
    try {
      const results = await db.batch(group.flatMap((r) => r.queries));
      let index = 0;
      for (const item of group) {
        item.resolve(results.slice(index, index + item.queries.length));
        index += item.queries.length;
      }
    } catch (e) {
      for (const item of group) {
        if (group.length > 1 && String(e.code).startsWith("SQLITE_CONSTRAINT"))
          db.batch(item.queries).then(item.resolve, item.reject);
        else item.reject(e);
      }
    }
  }
  return (queries) =>
    new Promise((resolve, reject) => {
      const n = Buffer.byteLength(JSON.stringify(queries));
      if (bytes + n > 600000 && pending.length) void drain();
      if (!pending.length) timer = setTimeout(drain, 5);
      pending.push({ queries, resolve, reject });
      metrics.examRequests++;
      bytes += n;
      if (pending.length >= 32) void drain();
    });
}

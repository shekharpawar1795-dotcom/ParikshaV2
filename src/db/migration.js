import { schema, stmt, check, audit } from "./database.js";
import { library } from "../server/library.js";

// Run offline. Content is staged in resumable units, then operational data
// and the migration marker are committed together. Legacy tables stay intact.
export async function upgrade(ctx, opts = {}) {
  const { one, run, db } = ctx;
  const legacy = await schema(ctx, opts);
  const lib = await library(ctx);
  if (!legacy) return lib;
  const exists = async (name) =>
    !!(await one(
      "SELECT name FROM sqlite_master WHERE type='table' AND name=?",
      name,
    ));
  const ids = (await run("SELECT id,v FROM catalog")).rows;
  for (const { id, v } of ids) {
    let current =
      (await one("SELECT v FROM test_series WHERE id=?", id))?.v || 0;
    for (; current < v; current++) {
      const row = await one(
        "SELECT data FROM versions WHERE id=? AND v=?",
        id,
        current + 1,
      );
      check(row, "Missing historical version for " + id, 500);
      const set = JSON.parse(row.data);
      check(set.id === id, "Unexpected legacy series ID", 500);
      await lib.publish({ ...set, version: current }, "migration");
    }
  }
  const batch = [];
  for (const t of ["attempts", "orders", "sessions"])
    if (await exists(t)) {
      // Historical demo identities may predate account registration.
      batch.push(
        stmt(
          "INSERT OR IGNORE INTO accounts(uid,email) SELECT DISTINCT uid,'legacy-'||hex(uid)||'@invalid.local' FROM " +
            t,
        ),
      );
    }
  if (await exists("attempts")) {
    batch.push(
      stmt(
        "INSERT INTO exam_attempts(id,uid,s,p,v,title,deadline,completed) SELECT id,uid,s,p,v,title,deadline,CASE WHEN score IS NOT NULL THEN deadline END FROM attempts",
      ),
      stmt(
        "UPDATE attempt_answers SET (rev,answers)=(SELECT rev,answers FROM attempts WHERE id=attempt_answers.id)",
      ),
      stmt(
        "INSERT INTO results(id,submitted,score,total) SELECT id,deadline,score,total FROM attempts WHERE score IS NOT NULL",
      ),
    );
  }
  if (await exists("revoked"))
    batch.push(
      stmt(
        "INSERT OR IGNORE INTO refunds SELECT 'legacy:'||payment,payment,NULL,0 FROM revoked",
      ),
    );
  if (await exists("orders")) {
    batch.push(
      stmt(`INSERT INTO checkout_orders
    SELECT id,id,uid,s,amount,0,CASE WHEN payment IS NULL THEN 'cancelled' ELSE 'paid' END,0,0 FROM orders`),
      stmt(
        "INSERT INTO payments SELECT payment,id,amount,0,'captured' FROM orders WHERE payment IS NOT NULL ORDER BY rowid",
      ),
    );
  }
  if (!(await run("PRAGMA foreign_key_list(sessions)")).rows.length) {
    batch.push(
      stmt("ALTER TABLE sessions RENAME TO legacy_sessions"),
      stmt(
        "CREATE TABLE sessions(digest TEXT PRIMARY KEY,uid TEXT NOT NULL REFERENCES accounts(uid) ON DELETE CASCADE,email TEXT NOT NULL,expires INTEGER NOT NULL)",
      ),
      stmt("INSERT INTO sessions SELECT * FROM legacy_sessions"),
      stmt("CREATE INDEX new_session_owner ON sessions(uid)"),
      stmt("CREATE INDEX new_session_expiry ON sessions(expires)"),
    );
  }
  batch.push(
    audit("migration", "schema", "2"),
    stmt("INSERT INTO schema_migrations VALUES(2,?)", Date.now()),
  );
  await db.batch(batch);
  check(
    !(await run("PRAGMA foreign_key_check")).rows.length,
    "Foreign key validation failed",
    500,
  );
  return lib;
}

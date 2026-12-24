import { createHash } from "node:crypto";
import { z } from "zod";
import { audit, check, stmt } from "../db/database.js";
import { series, resolve } from "../shared/domain.js";
import { createMedia } from "./media.js";
const digest = (o) =>
  createHash("sha256").update(JSON.stringify(o)).digest("hex");
const { papers: _, ...headerFields } = series.shape;
const headerSchema = z.object(headerFields);
const snapshotId = z.string().regex(/^[a-f0-9]{64}$/);
function describe(p) {
  return {
    id: p.id,
    name: p.name,
    count: p.count,
    total: p.total,
    minutes: p.minutes,
  };
}
export async function library(ctx) {
  const { run, one, db, metrics } = ctx;
  const cache = new Map();
  async function load(s, v, p) {
    const k = JSON.stringify([s, v, p]);
    if (cache.has(k)) {
      metrics.cacheHits++;
      return cache.get(k);
    }
    metrics.cacheMisses++;
    if (cache.size >= 24) cache.delete(cache.keys().next().value);
    const promise = one(
      "SELECT meta,body,solutions FROM releases r JOIN published_tests t ON t.id=r.snapshot WHERE s=? AND v=? AND p=?",
      s,
      v,
      p,
    )
      .then((row) => {
        check(row, "Test not found", 404);
        const body = JSON.parse(row.body),
          solutions = JSON.parse(row.solutions);
        return {
          ...JSON.parse(row.meta),
          body,
          questions: body.map((q, i) => ({ ...q, ...solutions[i] })),
        };
      })
      .catch((e) => {
        cache.delete(k);
        throw e;
      });
    cache.set(k, promise);
    return promise;
  }
  const media = await createMedia({ run, one, load });
  async function paper(id) {
    snapshotId.parse(id);
    const [meta, rows] = await db.batch(
      [
        stmt("SELECT meta FROM published_tests WHERE id=?", id),
        stmt(
          `SELECT q.question AS bankId,q.content,t.rule FROM test_questions t JOIN question_versions q ON t.version=q.id WHERE t.snapshot=? ORDER BY t.position`,
          id,
        ),
      ],
      "read",
    );
    check(meta.rows.length, "Unknown paper", 404);
    return {
      ...JSON.parse(meta.rows[0].meta),
      questions: rows.rows.map((q) => ({
        ...JSON.parse(q.content),
        bankId: q.bankId,
        rule: JSON.parse(q.rule),
      })),
    };
  }
  async function stage(header, raw) {
    const s = series.parse({ ...header, papers: [raw] });
    const p = s.papers[0],
      { questions, ...settings } = p;
    check(
      Buffer.byteLength(JSON.stringify(p)) < 3500000,
      "One paper exceeds 3.5 MB. Split this test.",
      400,
    );
    const refs = [],
      unique = new Map();
    for (const { rule, bankId, ...content } of questions) {
      const q = bankId || digest(content),
        id = digest([q, content]);
      refs.push({ id, rule });
      unique.set(id, {
        id,
        q,
        content,
        media: [content, ...content.options, content.explanation]
          .filter((x) => x.img)
          .map((x) => x.img.slice(11)),
      });
    }
    const id = digest([settings, s.rule, refs]);
    const found = await one("SELECT meta FROM published_tests WHERE id=?", id);
    if (found) return { snapshot: id, ...describe(JSON.parse(found.meta)) };
    await media.validate(s);
    const body = [],
      solutions = [];
    let total = 0;
    for (const {
      answer,
      explanation,
      bankId,
      tolerance,
      ...visible
    } of resolve(s, p)) {
      body.push(visible);
      solutions.push({ answer, explanation, tolerance });
      total += visible.rule.marks;
    }
    const meta = { ...settings, total, count: body.length },
      now = Date.now();
    // Stage content first so the publication transaction only swaps small references.
    const items = [...unique.values()];
    for (let i = 0; i < items.length; i += 50) {
      const rows = items.slice(i, i + 50);
      const payload = JSON.stringify(rows);
      const batch = [
        stmt(
          "INSERT OR IGNORE INTO questions SELECT value,? FROM json_each(?)",
          now,
          JSON.stringify(rows.map((x) => x.q)),
        ),
        stmt(
          `INSERT OR IGNORE INTO question_versions
        SELECT value->>'id', value->>'q', ?,value->>'$.content.subject',value->>'$.content.topic',value->>'$.content.type',value->'content'
        FROM json_each(?)`,
          now,
          payload,
        ),
      ];
      const links = rows.flatMap((x) => x.media.map((m) => [x.id, m]));
      if (links.length)
        batch.push(
          stmt(
            "INSERT OR IGNORE INTO question_media SELECT value->>0,value->>1 FROM json_each(?)",
            JSON.stringify(links),
          ),
        );
      await db.batch(batch);
    }
    await db.batch([
      stmt(
        "INSERT OR IGNORE INTO published_tests VALUES(?,?,?,?,?,?)",
        id,
        JSON.stringify(meta),
        JSON.stringify(s.rule),
        JSON.stringify(body),
        JSON.stringify(solutions),
        now,
      ),
      stmt(
        "INSERT OR IGNORE INTO test_questions SELECT ?,key,value->>'id',value->'rule' FROM json_each(?)",
        id,
        JSON.stringify(refs),
      ),
    ]);
    return { snapshot: id, ...describe(meta) };
  }
  async function publish(input, actor = "system") {
    const header = headerSchema.parse(input);
    const { id, version, ...other } = header;
    const prev = await one("SELECT v FROM test_series WHERE id=?", id);
    check(
      (prev?.v || 0) === version,
      "Series changed. Reopen it before editing.",
      409,
    );
    const papers = z.array(z.any()).min(1).max(100).parse(input.papers);
    const list = [];
    const ids = papers
      .filter((x) => x?.snapshot)
      .map((x) => snapshotId.parse(x.snapshot));
    const stored = new Map();
    if (ids.length)
      for (const row of (
        await run(
          `SELECT id,meta,base FROM published_tests WHERE id IN (SELECT value FROM json_each(?))`,
          JSON.stringify(ids),
        )
      ).rows)
        stored.set(row.id, row);
    for (const x of papers) {
      if (!x?.snapshot) {
        list.push(await stage(header, x));
        continue;
      }
      const prior = stored.get(x.snapshot);
      check(prior, "Unknown paper", 400);
      list.push(
        prior.base === JSON.stringify(header.rule)
          ? { snapshot: x.snapshot, ...describe(JSON.parse(prior.meta)) }
          : await stage(header, await paper(x.snapshot)),
      );
    }
    check(
      new Set(list.map((x) => x.id)).size === list.length,
      "Duplicate test ID",
      400,
    );
    const v = version + 1,
      summary = JSON.stringify({
        ...other,
        id,
        version: v,
        papers: list.map(describe),
      });
    const keys = JSON.stringify(list.map((x) => [x.id, x.snapshot]));
    try {
      await db.batch([
        stmt(
          `INSERT INTO test_series VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
       v=excluded.v,public=excluded.public,price=excluded.price,days=excluded.days,summary=excluded.summary WHERE test_series.v=excluded.v-1`,
          id,
          v,
          +header.published,
          Math.round(header.price * 100),
          header.validityDays,
          summary,
        ),
        // Unique revision is also a compare-and-swap guard against competing editors.
        stmt(
          "INSERT INTO series_revisions VALUES(?,?,?)",
          id,
          v,
          JSON.stringify(header),
        ),
        stmt(
          "INSERT OR IGNORE INTO tests SELECT ?,value->>0 FROM json_each(?)",
          id,
          keys,
        ),
        stmt(
          "INSERT INTO releases SELECT ?,value->>0,?,value->>1 FROM json_each(?)",
          id,
          v,
          keys,
        ),
        audit(actor, header.published ? "publish" : "draft", id, v),
      ]);
    } catch (e) {
      if ((await one("SELECT v FROM test_series WHERE id=?", id))?.v >= v)
        check(false, "Reopen the updated series.", 409);
      throw e;
    }
    return v;
  }
  function routes(app, refresh) {
    media.routes(app);
    app.get("/api/admin/bank", async (req, res) => {
      const [sets, templates] = await db.batch(
        [
          "SELECT summary FROM test_series ORDER BY rowid",
          "SELECT * FROM templates",
        ],
        "read",
      );
      res.json({
        sets: sets.rows.map((x) => JSON.parse(x.summary)),
        templates: templates.rows,
      });
    });
    app.get("/api/admin/questions", async (req, res) => {
      const query = z
        .string()
        .max(120)
        .parse(req.query.q || "")
        .trim()
        .toLowerCase();
      const offset = z.coerce
        .number()
        .int()
        .nonnegative()
        .parse(req.query.offset || 0);
      const rows = (
        await run(
          `SELECT id,question,subject,kind,created,substr(coalesce(nullif(content->>'en',''),nullif(content->>'mr',''),'Image'),1,120) AS label
       FROM question_versions WHERE (?='' OR instr(lower((content->>'en')||' '||(content->>'mr')||' '||subject||' '||topic),?)>0)
       ORDER BY rowid DESC LIMIT 26 OFFSET ?`,
          query,
          query,
          offset,
        )
      ).rows;
      res.json({ items: rows.slice(0, 25), more: rows.length > 25 });
    });
    app.get("/api/admin/question/:id", async (req, res) => {
      const row = await one(
        "SELECT content,question FROM question_versions WHERE id=?",
        req.params.id,
      );
      check(row, "Question not found", 404);
      res.json({ ...JSON.parse(row.content), bankId: row.question, rule: {} });
    });
    app.get("/api/admin/edit/:id", async (req, res) => {
      const row = await one(
        "SELECT summary FROM test_series WHERE id=?",
        req.params.id,
      );
      check(row, "Series not found", 404);
      const data = JSON.parse(row.summary);
      const refs = (
        await run(
          "SELECT p,snapshot FROM releases WHERE s=? AND v=?",
          data.id,
          data.version,
        )
      ).rows;
      res.json({
        ...data,
        papers: data.papers.map((p) => ({
          ...p,
          snapshot: refs.find((x) => x.p === p.id).snapshot,
        })),
      });
    });
    app.get("/api/admin/paper/:id", async (req, res) =>
      res.json(await paper(req.params.id)),
    );
    app.post("/api/admin/stage", async (req, res) =>
      res.json(await stage(req.body.header, req.body.paper)),
    );
    app.post("/api/admin/save", async (req, res) => {
      const version = await publish(req.body, req.uid);
      refresh();
      res.json({ version });
    });
  }
  return { publish, stage, paper, load, routes, media };
}

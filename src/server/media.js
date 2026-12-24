import sharp from "sharp";
import { createHash } from "node:crypto";
import express from "express";

const prefix = "/api/media/";
function invalid(message) {
  throw Object.assign(new Error(message), { status: 400 });
}

async function optimise(data, type) {
  if (!Buffer.isBuffer(data) || !data.length)
    invalid("Upload a PNG, JPEG or WebP file.");
  const source = sharp(data, { limitInputPixels: 24000000, failOn: "error" });
  const meta = await source
    .metadata()
    .catch(() =>
      invalid(
        "Cannot read this image. Use PNG, JPEG or WebP up to 24 megapixels.",
      ),
    );
  if (
    !["png", "jpeg", "webp"].includes(meta.format) ||
    type !== "image/" + meta.format ||
    meta.pages > 1
  )
    invalid(
      "Upload a single still PNG, JPEG or WebP with the correct extension.",
    );
  // Auto-orient, remove metadata and keep enough detail for diagrams.
  for (const [size, quality] of [
    [1920, 88],
    [1600, 80],
    [1280, 76],
  ]) {
    const encoded = await source
      .clone()
      .rotate()
      .resize(size, size, { fit: "inside", withoutEnlargement: true })
      .webp({ quality, alphaQuality: 85 })
      .toBuffer()
      .catch(() => invalid("The image could not be decoded."));
    if (encoded.length <= 512 * 1024) return encoded;
  }
  invalid("The diagram is too large after compression. Crop it and retry.");
}
function references(paper, review) {
  const refs = new Set();
  for (const q of paper.questions) {
    for (const item of [q, ...q.options, ...(review ? [q.explanation] : [])])
      if (item.img?.startsWith(prefix)) refs.add(item.img.slice(prefix.length));
  }
  return refs;
}
export async function createMedia({ run, one, load }) {
  await run(
    "CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY,kind TEXT,data BLOB)",
  );
  // Cache immutable bytes only. Authorize every request before consulting this cache.
  const recent = new Map(),
    pending = new Map();
  let size = 0;
  function remember(id, row) {
    if (!row || recent.has(id)) return row;
    while (
      size + row.data.byteLength > 32 * 1024 * 1024 ||
      recent.size >= 256
    ) {
      const first = recent.keys().next().value;
      size -= recent.get(first).data.byteLength;
      recent.delete(first);
    }
    size += row.data.byteLength;
    recent.set(id, row);
    return row;
  }
  async function read(id) {
    if (recent.has(id)) return recent.get(id);
    if (!pending.has(id))
      pending.set(
        id,
        one("SELECT kind,data FROM media WHERE id=?", id)
          .then((row) => remember(id, row))
          .finally(() => pending.delete(id)),
      );
    return pending.get(id);
  }
  // Share the allowed IDs across students on the same immutable paper version.
  const byPaper = new WeakMap(),
    attempts = new Map();
  function track(a, p) {
    if (!byPaper.has(p))
      byPaper.set(p, [references(p, false), references(p, true)]);
    const allowed = byPaper.get(p)[a.score === null ? 0 : 1];
    if (!allowed.size) return;
    if (attempts.size >= 4096) attempts.delete(attempts.keys().next().value);
    attempts.set(a.id, { uid: a.uid, allowed });
  }
  async function allowed(uid, attempt, id) {
    if (typeof attempt !== "string" || attempt.length !== 36) return false;
    const entry = attempts.get(attempt);
    if (entry?.uid === uid && entry.allowed.has(id)) return true;
    // Cold instance or a submission handled by another process.
    const a = await one(
      "SELECT a.id,a.uid,a.s,a.v,a.p,r.score FROM exam_attempts a LEFT JOIN results r ON r.id=a.id WHERE a.id=? AND a.uid=?",
      attempt,
      uid,
    );
    if (!a) return false;
    const p = await load(a.s, a.v, a.p);
    track(a, p);
    return attempts.get(attempt)?.allowed.has(id) === true;
  }
  async function validate(set) {
    const ids = [
      ...new Set(set.papers.flatMap((p) => [...references(p, true)])),
    ];
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      const row = await one(
        "SELECT count(*) AS n FROM media WHERE id IN (" +
          chunk.map(() => "?").join(",") +
          ")",
        ...chunk,
      );
      if (row.n !== chunk.length)
        invalid("Missing image. Upload the original file before saving.");
    }
  }
  function routes(app) {
    app.post(
      "/api/admin/image",
      express.raw({
        type: ["image/png", "image/jpeg", "image/webp"],
        limit: 5000000,
      }),
      async (req, res) => {
        const data = await optimise(req.body, req.get("content-type"));
        const id = createHash("sha256").update(data).digest("hex");
        if (!recent.has(id)) {
          await run(
            "INSERT OR IGNORE INTO media(id,kind,data) VALUES(?,?,?)",
            id,
            "image/webp",
            data,
          );
          remember(id, { kind: "image/webp", data });
        }
        res.json({ url: prefix + id });
      },
    );
    app.get("/api/media/:id", async (req, res) => {
      const { id } = req.params;
      if (!req.admin && !(await allowed(req.uid, req.query.attempt, id)))
        return res.status(403).json({ error: "Access denied" });
      const row = await read(id);
      if (!row) return res.status(404).json({ error: "Image unavailable" });
      res.type(row.kind).send(Buffer.from(row.data));
    });
  }
  return { routes, validate, track };
}

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { stmt, check, examWriter } from "../db/database.js";
import { grade } from "../shared/domain.js";

const input = z.object({
  id: z.string().uuid(),
  rev: z.number().int().nonnegative(),
  answers: z.record(z.string().regex(/^\d{1,3}$/), z.string().max(200)),
});
const paperRequest = z.object({
  s: z.string().max(60),
  p: z.string().max(80),
  v: z.number().int().positive(),
});
export function report(qs, answers) {
  let score = 0,
    total = 0,
    correct = 0,
    partial = 0,
    wrong = 0,
    skipped = 0,
    penalty = 0;
  const subjects = new Map();
  for (const [i, q] of qs.entries()) {
    const value = answers[i]?.trim(),
      points = grade(q, value);
    total += q.rule.marks;
    score += points;
    if (!value) skipped++;
    else if (points === q.rule.marks) correct++;
    else if (points > 0) partial++;
    else wrong++;
    penalty += Math.min(0, points);
    const name = q.subject || "General";
    const subject = subjects.get(name) || { name, score: 0, total: 0 };
    subject.score += points;
    subject.total += q.rule.marks;
    subjects.set(name, subject);
  }
  return {
    score,
    total,
    stats: {
      correct,
      partial,
      wrong,
      skipped,
      penalty,
      subjects: [...subjects.values()],
    },
  };
}
export function exams(app, ctx, lib) {
  const { run, one } = ctx,
    write = examWriter(ctx);
  const find = (uid, id) =>
    one(
      `SELECT a.*,b.rev,b.answers,r.score,r.total FROM exam_attempts a JOIN attempt_answers b ON b.id=a.id
 LEFT JOIN results r ON r.id=a.id WHERE a.id=? AND a.uid=?`,
      id,
      uid,
    );
  const permitted = `SELECT 1 FROM test_series WHERE id=? AND v=? AND public=1 AND (price=0 OR EXISTS(
 SELECT 1 FROM purchases WHERE uid=? AND s=? AND (expires IS NULL OR expires>?)))`;
  app.post("/api/instructions", async (req, res) => {
    const { s, v, p } = paperRequest.parse(req.body);
    check(
      await one(permitted, s, v, req.uid, s, Date.now()),
      "Refresh the series and check access",
    );
    const paper = await lib.load(s, v, p);
    res.json({ instructions: paper.instructions, mr: paper.mr });
  });
  app.post("/api/start", async (req, res) => {
    const { s, v, p } = paperRequest.parse(req.body),
      uid = req.uid;
    const now = Date.now(),
      id = randomUUID();
    const [insert] = await write([
      stmt(
        `INSERT OR IGNORE INTO exam_attempts(id,uid,s,p,v,title,started,deadline)
     SELECT ?,?,t.id,r.p,t.v,(t.summary->>'name')||' · '||(paper.meta->>'name'),?,?+(paper.meta->>'minutes')*60000
     FROM test_series t JOIN releases r ON r.s=t.id AND r.v=t.v
     JOIN published_tests paper ON r.snapshot=paper.id
     WHERE t.id=? AND r.p=? AND t.v=? AND t.public=1 AND (t.price=0 OR EXISTS(
     SELECT 1 FROM purchases WHERE uid=? AND s=t.id AND (expires IS NULL OR expires>?))) RETURNING *`,
        id,
        uid,
        now,
        now,
        s,
        p,
        v,
        uid,
        now,
      ),
    ]);
    const a = insert.rows[0];
    if (a)
      return respond(
        { ...a, score: null, total: null, rev: 0, answers: "{}" },
        res,
      );
    const existing = await one(
      "SELECT id FROM exam_attempts WHERE uid=? AND s=? AND p=? AND completed IS NULL",
      uid,
      s,
      p,
    );
    check(existing, "Refresh the series and check access");
    await respond(await find(uid, existing.id), res);
  });
  async function respond(a, res, submission, received = Date.now()) {
    check(a, "Attempt not found", 404);
    const p = await lib.load(a.s, a.v, a.p);
    const qs = p.questions;
    let answers = JSON.parse(a.answers);
    if (a.score === null && (submission || Date.now() >= a.deadline)) {
      const now = received,
        onTime = !!submission && received < a.deadline;
      if (onTime) {
        check(
          submission.rev === a.rev ||
            JSON.stringify(submission.answers) === a.answers,
          "Another session saved answers. Reload to sync.",
          409,
        );
        answers = submission.answers;
      }
      const { score, total, stats } = report(qs, answers);
      const writes = [
        stmt(
          `INSERT INTO results(id,submitted,score,total,stats)
      SELECT ?,?,?,?,? FROM attempt_answers b JOIN exam_attempts a ON a.id=b.id
      WHERE b.id=? AND b.rev=? AND a.completed IS NULL`,
          a.id,
          now,
          score,
          total,
          JSON.stringify(stats),
          a.id,
          a.rev,
        ),
      ];
      if (onTime && JSON.stringify(answers) !== a.answers)
        writes.push(
          stmt(
            `UPDATE attempt_answers SET answers=?,saved=? WHERE id=? AND changes()=1`,
            JSON.stringify(answers),
            now,
            a.id,
          ),
        );
      const [result] = await write(writes);
      if (!result.rowsAffected)
        return respond(await find(a.uid, a.id), res, submission, received);
      Object.assign(a, { score, total, completed: now });
    }
    lib.media.track(a, p);
    const review = a.score !== null;
    res.json({
      ...a,
      answers,
      now: Date.now(),
      stats: review ? report(qs, answers).stats : undefined,
      questions: review
        ? qs.map((q, i) => ({ ...q, points: grade(q, answers[i]) }))
        : p.body,
    });
  }
  app.get("/api/attempt/:id", async (req, res) =>
    respond(await find(req.uid, req.params.id), res),
  );
  app.post("/api/finish", async (req, res) => {
    const b = input.parse(req.body),
      received = Date.now();
    await respond(await find(req.uid, b.id), res, b, received);
  });
  app.post("/api/save", async (req, res) => {
    const { id, rev, answers } = input.parse(req.body);
    const body = JSON.stringify(answers),
      now = Date.now();
    const [saved] = await write([
      stmt(
        `UPDATE attempt_answers SET answers=?,rev=rev+1,saved=?
    WHERE id=? AND rev=? AND EXISTS(SELECT 1 FROM exam_attempts WHERE id=? AND uid=? AND completed IS NULL AND deadline>?) RETURNING rev`,
        body,
        now,
        id,
        rev,
        id,
        req.uid,
        now,
      ),
    ]);
    const result = saved.rows[0];
    if (result) return res.json(result);
    const a = await find(req.uid, id);
    check(
      a &&
        a.score === null &&
        a.rev === rev + 1 &&
        a.answers === body &&
        a.deadline > now,
      "Time expired or another session saved answers. Reload to sync.",
      409,
    );
    res.json({ rev: a.rev });
  });
  // Bound maintenance work per invocation. The same compare-and-swap handles student submissions.
  app.post("/api/admin/finalize", async (req, res) => {
    const rows = (
      await run(
        "SELECT uid,id FROM exam_attempts WHERE completed IS NULL AND deadline<=? ORDER BY deadline LIMIT 25",
        Date.now(),
      )
    ).rows;
    for (const a of rows) await respond(await find(a.uid, a.id), { json() {} });
    res.json({ processed: rows.length });
  });
}

import { grade } from "../shared/domain.js";
import { z } from "zod";
import { stmt } from "../db/database.js";
export function operations(app, { db, metrics, run }, lib) {
  app.post("/api/admin/analysis", async (req, res) => {
    const { s, p, v } = z
      .object({ s: z.string(), p: z.string(), v: z.number().int() })
      .parse(req.body);
    const paper = await lib.load(s, v, p);
    // Only read answer batches for a selected test. No student identifiers are exposed.
    const recent = (
      await run(
        `SELECT b.answers FROM exam_attempts a JOIN attempt_answers b ON a.id=b.id
       WHERE a.s=? AND a.p=? AND a.v=? AND a.completed IS NOT NULL ORDER BY a.completed DESC LIMIT 25`,
        s,
        p,
        v,
      )
    ).rows.map((x) => JSON.parse(x.answers));
    const grouped = new Map();
    const questions = paper.questions.map((q, i) => {
      const name = q.subject || "General";
      const item = {
        index: i + 1,
        name,
        correct: 0,
        partial: 0,
        wrong: 0,
        skipped: 0,
      };
      const group = grouped.get(name) || { name, marks: 0, possible: 0 };
      for (const answers of recent) {
        const answer = answers[i]?.trim(),
          score = grade(q, answer);
        if (!answer) item.skipped++;
        else if (score === q.rule.marks) item.correct++;
        else if (score > 0) item.partial++;
        else item.wrong++;
        group.marks += score;
        group.possible += q.rule.marks;
      }
      grouped.set(name, group);
      return item;
    });
    res.json({
      title: paper.name,
      v,
      n: recent.length,
      questions,
      subjects: [...grouped.values()],
    });
  });
  app.get("/api/admin/reports", async (req, res) => {
    const offset = Math.max(
      0,
      Math.min(1000000, parseInt(req.query.offset) || 0),
    );
    const [
      summary,
      orders,
      byTest,
      audit,
      refunds,
      events,
      pages,
      bytes,
      bySeries,
    ] = await db.batch(
      [
        stmt(
          `SELECT (SELECT count(*) FROM questions) AS questions,(SELECT count(*) FROM published_tests) AS snapshots,
     (SELECT count(*) FROM exam_attempts WHERE completed IS NULL AND deadline>?) AS active,
     (SELECT count(*) FROM exam_attempts WHERE completed IS NULL AND deadline<=?) AS overdue,
     (SELECT count(*) FROM results) AS completed,(SELECT count(*) FROM purchases WHERE expires IS NULL OR expires>?) AS purchases`,
          Date.now(),
          Date.now(),
          Date.now(),
        ),
        stmt(
          `SELECT o.*,a.email,p.id payment,p.state,access.expires FROM checkout_orders o JOIN accounts a ON o.uid=a.uid
     LEFT JOIN payments p ON p.receipt=o.receipt LEFT JOIN purchases access ON access.payment=p.id
     ORDER BY o.updated DESC,o.receipt LIMIT 26 OFFSET ?`,
          offset,
        ),
        `SELECT a.s,a.p,a.v,a.title,count(*) n,round(avg(100*r.score/r.total),2) mean,
     round(max(100*r.score/r.total),2) best, round(avg(min(a.deadline,r.submitted)-a.started)/60000,2) minutes
     FROM results r JOIN exam_attempts a ON a.id=r.id GROUP BY a.s,a.p,a.v ORDER BY max(r.submitted) DESC LIMIT 100`,
        "SELECT * FROM audit_logs ORDER BY seq DESC LIMIT 30",
        "SELECT * FROM refunds ORDER BY processed DESC LIMIT 30",
        "SELECT * FROM payment_events ORDER BY at DESC LIMIT 30",
        "PRAGMA page_count",
        "PRAGMA page_size",
        `SELECT t.summary->>'name' name,count(*) sales,sum(p.amount) gross,
      SUM(CASE WHEN p.state='refunded' THEN p.amount ELSE 0 END) revoked
      FROM payments p JOIN checkout_orders o ON p.receipt=o.receipt JOIN test_series t ON t.id=o.s GROUP BY o.s ORDER BY gross DESC LIMIT 100`,
      ],
      "read",
    );
    res.json({
      totals: summary.rows[0],
      orders: orders.rows.slice(0, 25),
      more: orders.rows.length > 25,
      tests: byTest.rows,
      sales: bySeries.rows,
      audit: audit.rows,
      refunds: refunds.rows,
      events: events.rows,
      metrics,
      storage: pages.rows[0].page_count * bytes.rows[0].page_size,
    });
  });
}

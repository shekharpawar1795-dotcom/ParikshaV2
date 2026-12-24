export function catalog({ run, db }) {
  let catalogCache = null;
  return {
    invalidate() {
      catalogCache = null;
    },
    home: async (req, res) => {
      const { uid, admin } = req;
      if (!admin && (!catalogCache || catalogCache.until < Date.now())) {
        const selected = run(
          "SELECT summary FROM test_series WHERE public=1 ORDER BY rowid",
        )
          .then((r) => r.rows.map((x) => JSON.parse(x.summary)))
          .catch((e) => {
            catalogCache = null;
            throw e;
          });
        catalogCache = { until: Date.now() + 10000, selected };
      }
      const sets = admin
        ? (
            await run("SELECT summary FROM test_series ORDER BY rowid")
          ).rows.map((r) => JSON.parse(r.summary))
        : await catalogCache.selected;
      if (!uid)
        return res.json({ sets, attempts: [], owned: [], admin: false });
      const [orders, attempts] = await db.batch(
        [
          {
            sql: "SELECT s,expires FROM purchases WHERE uid=? AND (expires IS NULL OR expires>?)",
            args: [uid, Date.now()],
          },
          {
            sql: "SELECT a.id,a.s,a.p,a.title,a.deadline,r.score,r.total FROM exam_attempts a LEFT JOIN results r ON a.id=r.id WHERE a.uid=? ORDER BY a.deadline DESC LIMIT 200",
            args: [uid || ""],
          },
        ],
        "read",
      );
      res.json({
        admin: !!admin,
        user: req.email ? { uid, email: req.email } : null,
        sets,
        owned: orders.rows.map((o) => o.s),
        access: orders.rows,
        attempts: attempts.rows,
      });
    },
  };
}

import React, { useState, useEffect } from "react";
import { ArrowLeft, RefreshCw } from "lucide-react";
const date = (n) =>
  n
    ? new Date(n).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "—";
const price = (n) =>
  n == null
    ? "—"
    : "₹" + (n / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 });
function Grid({ cols, rows }) {
  return rows.length ? (
    <div className="scrollTable">
      <table>
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((v, j) => (
                <td key={j}>{v ?? "—"}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <p>No records yet.</p>
  );
}
export function Reports({ api, run, busy, back, sets }) {
  const [d, D] = useState<any>(),
    [page, P] = useState(0),
    [note, N] = useState("");
  async function load(offset = page) {
    show(null);
    D(await api("admin/reports?offset=" + offset));
    P(offset);
  }
  useEffect(() => {
    run(() => load());
  }, []);
  const title = (s) => sets.find((x) => x.id === s)?.name || s;
  const act = (action, receipt = "") =>
    run(async () => {
      if (
        action === "cancel" &&
        !confirm(
          "Release this reservation only after confirming in Razorpay that no matching order or payment exists. Continue?",
        )
      )
        return;
      const r = await api("admin/" + action, { receipt });
      N(
        action === "finalize"
          ? r.processed + " expired attempts processed."
          : action === "cancel"
            ? "Reservation released."
            : "Checked with Razorpay. Status · " + r.status,
      );
      await load();
    });
  const [view, V] = useState("Exams");
  const [analysis, show] = useState<any>();
  const m = d?.metrics;
  return (
    <>
      <div className="row spread">
        <button className="ghost" onClick={back}>
          <ArrowLeft /> Series
        </button>
        <button
          className="outline"
          disabled={busy}
          onClick={() => run(() => load())}
        >
          <RefreshCw />
          Refresh
        </button>
      </div>
      <h2>Reports & operations</h2>
      <div className="filters">
        {["Exams", "Payments", "Database", "Activity"].map((x) => (
          <button
            key={x}
            className={x === view ? "" : "outline"}
            onClick={() => V(x)}
          >
            {x}
          </button>
        ))}
      </div>
      {note && <p role="status">{note}</p>}
      {d && (
        <>
          {view === "Exams" && (
            <>
              <div className="metrics">
                {Object.entries(d.totals).map(([k, n]) => (
                  <article key={k}>
                    <span>{k}</span>
                    <h2>{String(n)}</h2>
                  </article>
                ))}
              </div>
              {d.totals.overdue > 0 && (
                <button disabled={busy} onClick={() => act("finalize")}>
                  Grade up to 25 expired attempts
                </button>
              )}
              <article>
                <h3>Performance by paper version</h3>
                <p>
                  Last 100 groups with completed attempts. Time is capped at the
                  paper deadline.
                </p>
                <Grid
                  cols={[
                    "Test",
                    "Version",
                    "Attempts",
                    "Average %",
                    "Highest %",
                    "Avg min",
                    "Details",
                  ]}
                  rows={d.tests.map((x) => [
                    x.title,
                    x.v,
                    x.n,
                    x.mean,
                    x.best,
                    x.minutes,
                    <button
                      className="outline"
                      onClick={() =>
                        run(async () =>
                          show(
                            await api("admin/analysis", {
                              s: x.s,
                              p: x.p,
                              v: x.v,
                            }),
                          ),
                        )
                      }
                    >
                      Analyse
                    </button>,
                  ])}
                />
              </article>
              {analysis && (
                <article>
                  <h3>
                    {analysis.title} · v{analysis.v}
                  </h3>
                  <p>
                    Most recent {analysis.n} completed attempts, up to 25.
                    Retakes are included.
                  </p>
                  <Grid
                    cols={["Subject", "Average score %"]}
                    rows={analysis.subjects.map((x) => [
                      x.name,
                      ((100 * x.marks) / x.possible).toFixed(1),
                    ])}
                  />
                  <Grid
                    cols={[
                      "Question",
                      "Subject",
                      "Correct",
                      "Partial",
                      "Wrong",
                      "Skipped",
                    ]}
                    rows={analysis.questions.map((x) => [
                      x.index,
                      x.name,
                      x.correct,
                      x.partial,
                      x.wrong,
                      x.skipped,
                    ])}
                  />
                </article>
              )}
            </>
          )}
          {view === "Payments" && (
            <>
              <article>
                <h3>Sales by series</h3>
                <Grid
                  cols={["Series", "Captures", "Gross", "Access revoked¹"]}
                  rows={d.sales.map((x) => [
                    x.name,
                    x.sales,
                    price(x.gross),
                    price(x.revoked),
                  ])}
                />
                <p>
                  ¹ Face value of orders with refunds. Partial refunds also
                  revoke access.
                </p>
              </article>
              <article>
                <h3>Order history</h3>
                <p>
                  All times in IST. Check unresolved orders with the provider
                  before releasing a reservation.
                </p>
                <Grid
                  cols={[
                    "Series / student",
                    "Amount",
                    "State",
                    "Updated",
                    "Expires",
                    "Receipt / order / payment",
                    "Action",
                  ]}
                  rows={d.orders.map((o) => [
                    <>
                      {title(o.s)}
                      <br />
                      {o.email}
                    </>,
                    price(o.amount),
                    o.state || o.status,
                    date(o.updated),
                    date(o.expires),
                    <code>
                      {o.receipt}
                      <br />
                      {o.provider}
                      <br />
                      {o.payment}
                    </code>,
                    <>
                      <button
                        className="outline"
                        disabled={busy}
                        onClick={() => act("reconcile", o.receipt)}
                      >
                        Reconcile
                      </button>
                      {o.status === "creating" && (
                        <button
                          className="ghost"
                          disabled={busy}
                          onClick={() => act("cancel", o.receipt)}
                        >
                          Release
                        </button>
                      )}
                    </>,
                  ])}
                />
                <div className="row spread">
                  <button
                    disabled={!page || busy}
                    className="outline"
                    onClick={() => run(() => load(page - 25))}
                  >
                    Previous
                  </button>
                  <button
                    disabled={!d.more || busy}
                    className="outline"
                    onClick={() => run(() => load(page + 25))}
                  >
                    Next
                  </button>
                </div>
              </article>
              <article>
                <h3>Recent refunds</h3>
                <Grid
                  cols={["Processed", "Reference", "Payment", "Amount"]}
                  rows={d.refunds.map((x) => [
                    date(x.processed),
                    x.id,
                    x.payment,
                    price(x.amount),
                  ])}
                />
              </article>
              <article>
                <h3>Recent provider events</h3>
                <Grid
                  cols={["Time", "Event", "Order", "Payment"]}
                  rows={d.events.map((x) => [
                    date(x.at),
                    x.kind,
                    x.provider,
                    x.payment,
                  ])}
                />
              </article>
            </>
          )}
          {view === "Database" && (
            <article>
              <h3>Database activity</h3>
              <p>
                Database size covers the database file. Other counters cover
                this application instance since {date(m.since)} IST. Use Turso
                billing for actual metered usage.
              </p>
              <Grid
                cols={["Metric", "Value"]}
                rows={[
                  ["Allocated size", (d.storage / 1048576).toFixed(2) + " MiB"],
                  ["Exam write requests", m.examRequests],
                  ["Exam transactions", m.examBatches],
                  ["Database calls", m.calls],
                  ["SQL statements", m.statements],
                  ["Rows returned", m.returned],
                  ["Rows affected", m.affected],
                  [
                    "Mean call time",
                    Math.round(m.elapsedMs / Math.max(m.calls, 1)) + " ms",
                  ],
                  ["Calls over 500 ms", m.slow],
                  ["Failed calls", m.errors],
                  ["Paper cache hits", m.cacheHits],
                  ["Paper cache misses", m.cacheMisses],
                ]}
              />
            </article>
          )}
          {view === "Activity" && (
            <article>
              <h3>Recent admin activity</h3>
              <Grid
                cols={["Time (IST)", "Actor", "Event", "Object", "Version"]}
                rows={d.audit.map((x) => [
                  date(x.at),
                  x.actor,
                  x.event,
                  title(x.object),
                  x.detail,
                ])}
              />
            </article>
          )}
        </>
      )}
    </>
  );
}
export function BankPicker({ api, run, add, busy }) {
  const [query, Q] = useState(""),
    [result, R] = useState<any>(),
    [offset, O] = useState(0);
  const search = (n) =>
    run(async () => {
      R(
        await api(
          "admin/questions?q=" + encodeURIComponent(query) + "&offset=" + n,
        ),
      );
      O(n);
    });
  return (
    <details>
      <summary>Reuse from question bank</summary>
      <p>
        Search English or Marathi text, subject or topic. Each entry is a saved
        revision. Reused content inherits the destination test’s marks.
      </p>
      <div className="row">
        <input
          type="search"
          placeholder="Search questions"
          value={query}
          onChange={(e) => {
            Q(e.target.value);
            R(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") search(0);
          }}
        />
        <button disabled={busy} onClick={() => search(0)}>
          Search bank
        </button>
      </div>
      {result && (
        <>
          <Grid
            cols={["Question", "Subject", "Type", "Saved (IST)", ""]}
            rows={result.items.map((x) => [
              x.label,
              x.subject,
              x.kind,
              date(x.created),
              <button
                className="outline"
                disabled={busy}
                onClick={() =>
                  run(async () => add([await api("admin/question/" + x.id)]))
                }
              >
                Use question
              </button>,
            ])}
          />
          <div className="row">
            <button
              className="outline"
              disabled={!offset || busy}
              onClick={() => search(offset - 25)}
            >
              Previous
            </button>
            <button
              className="outline"
              disabled={!result.more || busy}
              onClick={() => search(offset + 25)}
            >
              Next
            </button>
          </div>
        </>
      )}
    </details>
  );
}

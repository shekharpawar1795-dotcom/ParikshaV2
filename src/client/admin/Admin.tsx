import { Reports, BankPicker } from "./Reports";
import Diagram from "../components/Diagram";
import React, { useState, useEffect } from "react";
import { question, types, methods, series } from "../../shared/domain.js";
import Importer, { blank, empty, tf, upload } from "./imports";
const paper = () => ({
  id: crypto.randomUUID(),
  name: "Practice test",
  instructions: "",
  mr: "",
  minutes: 60,
  rule: {},
  questions: [],
});
const fresh = () => ({
  id: crypto.randomUUID(),
  version: 0,
  name: "",
  category: "",
  price: 0,
  validityDays: 0,
  published: false,
  rule: { marks: 2, negative: 25, unit: "%", method: "Partial" },
  papers: [paper()],
});
export default function Admin({ api, refresh }) {
  const [bank, D] = useState<any>(),
    [s, S] = useState<any>(),
    [i, I] = useState(0),
    [j, J] = useState(0),
    [msg, E] = useState(""),
    [busy, B] = useState(false),
    [, paint] = useState(0),
    [imp, M] = useState(false);
  const [reports, showReports] = useState(false);
  const draw = () => paint((a) => a + 1);
  async function run(fn) {
    B(true);
    try {
      E("");
      await fn();
    } catch (e) {
      E(e.message);
    } finally {
      B(false);
    }
  }
  const fetchAll = async () => D(await api("admin/bank"));
  useEffect(() => {
    run(fetchAll);
  }, []);
  const p = s?.papers[i],
    q = p?.questions[j];
  function edit(set) {
    S(structuredClone(set));
    I(0);
    J(0);
    M(false);
    E("");
    window.scrollTo(0, 0);
  }
  async function getPaper(set, index) {
    const ref = set.papers[index];
    if (ref.questions) return;
    const loaded = await api("admin/paper/" + ref.snapshot);
    set.papers[index] = loaded;
  }
  async function openEditor(id) {
    const set = await api("admin/edit/" + id);
    await getPaper(set, 0);
    edit(set);
  }
  async function save(published) {
    const { papers, ...header } = { ...s, published };
    const refs = [];
    for (const [index, raw] of papers.entries()) {
      if (!raw.questions) {
        refs.push({ snapshot: raw.snapshot });
        continue;
      }
      const parsed = series.safeParse({ ...header, papers: [raw] });
      if (!parsed.success) {
        const e = parsed.error.issues[0];
        const path = e.path;
        const key = path[0] === "papers" ? path[2] : path[0];
        const label = path[0] === "papers" ? "Test " + (index + 1) : "Series";
        const fieldName = {
          name: "name",
          category: "exam category",
          instructions: "instructions before test",
          minutes: "duration in minutes",
          price: "price",
          validityDays: "validity in days",
        }[String(key)];
        if (key === "questions") {
          I(index);
          if (typeof path[3] === "number") {
            J(path[3]);
            throw Error(
              label +
                ", question " +
                (path[3] + 1) +
                " · " +
                (path[4] === "answer" ? "Check the answer key." : e.message),
            );
          }
          throw Error(label + " needs between 1 and 500 questions.");
        }
        if (path[0] === "papers") {
          I(index);
          J(0);
        }
        if (fieldName && e.code === "too_small" && e.origin === "string")
          throw Error(label + " · Please enter the " + fieldName + ".");
        throw Error(
          label + " · " + (fieldName || path.join(".")) + " · " + e.message,
        );
      }
      const r = await api("admin/stage", {
        header,
        paper: parsed.data.papers[0],
      });
      refs.push({ snapshot: r.snapshot });
    }
    await api("admin/save", { ...header, papers: refs });
    edit(null);
    await Promise.all([fetchAll(), refresh()]);
  }
  function add(rows) {
    J(p.questions.length);
    p.questions.push(...structuredClone(rows));
    M(false);
    draw();
  }
  function field(o, k, label, kind = "text", options = [], change = () => {}) {
    const props = {
      value: o[k] ?? "",
      onChange: (e) => {
        const v = e.target.value;
        if ((v === "" && kind === "number") || (v === "" && kind === "select"))
          delete o[k];
        else o[k] = kind === "number" ? Number(v) : v;
        change();
        draw();
      },
    };
    return (
      <label>
        {label}
        {kind === "area" ? (
          <textarea {...props} />
        ) : kind === "select" ? (
          <select {...props}>
            {options.map((x) => (
              <option key={x} value={x}>
                {x || "Inherit"}
              </option>
            ))}
          </select>
        ) : (
          <input
            type={kind}
            step={kind === "number" ? "any" : undefined}
            {...props}
          />
        )}
      </label>
    );
  }
  function rules(r, base = false) {
    const inherit = base ? [] : [""];
    return (
      <div className="fields">
        {field(r, "marks", "Marks", "number")}
        {field(r, "unit", "Penalty unit", "select", [
          ...inherit,
          "%",
          "Fixed",
          "1/n",
          "Off",
        ])}
        {field(r, "negative", "Penalty value", "number")}
        {field(r, "method", "Multiple answers", "select", [
          ...inherit,
          ...methods,
        ])}
      </div>
    );
  }
  function content(o, label) {
    return (
      <div>
        <strong>{label}</strong>
        <div className="fields">
          {field(o, "en", "English", "area")}
          {field(o, "mr", "Marathi", "area")}
          <div>
            <span>Image · JPG, PNG or WebP up to 5 MB</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) =>
                run(async () => {
                  const input = e.target;
                  const file = input.files[0];
                  input.value = "";
                  if (!file) return;
                  o.img = await upload(file, api);
                  draw();
                })
              }
            />
            {o.img && (
              <>
                <Diagram api={api} path={o.img} key={o.img} />
                <button
                  type="button"
                  className="ghost"
                  onClick={() => {
                    o.img = "";
                    draw();
                  }}
                >
                  Remove image
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }
  const seen = new Set();
  return (
    <div className="editor stack" inert={busy}>
      {busy && <span>Working…</span>}
      {msg && (
        <button className="toast" onClick={() => E("")}>
          {msg} ×
        </button>
      )}
      {reports ? (
        <Reports
          api={api}
          run={run}
          busy={busy}
          sets={bank.sets}
          back={() => showReports(false)}
        />
      ) : !s ? (
        <>
          <div className="row spread">
            <h2>Manage test series</h2>
            <div className="row">
              <button
                disabled={!bank || busy}
                className="outline"
                onClick={() => showReports(true)}
              >
                Reports
              </button>
              <button disabled={!bank || busy} onClick={() => edit(fresh())}>
                New series
              </button>
            </div>
          </div>
          {bank?.sets.map((x) => (
            <article className="row spread" key={x.id}>
              <strong>
                {x.name} · {x.published ? "Published" : "Draft"}
              </strong>
              <button
                className="outline"
                disabled={busy}
                onClick={() => run(() => openEditor(x.id))}
              >
                Edit series
              </button>
            </article>
          ))}
        </>
      ) : (
        <>
          <div className="row spread">
            <button
              className="ghost"
              onClick={() => {
                if (confirm("Discard unsaved edits?")) edit(null);
              }}
            >
              ← Back
            </button>
            <div className="row">
              <button
                className="outline"
                disabled={busy}
                onClick={() => {
                  if (
                    !s.published ||
                    confirm("Hide this series from students?")
                  )
                    run(() => save(false));
                }}
              >
                {s.published ? "Unpublish" : "Save draft"}
              </button>
              <button disabled={busy} onClick={() => run(() => save(true))}>
                Publish series
              </button>
            </div>
          </div>
          <article className="stack">
            <h2>Series settings</h2>
            <div className="fields">
              {field(s, "name", "Series name")}
              {field(s, "category", "Exam category")}
              {field(s, "price", "Price in ₹ · 0 for free", "number")}
              {field(
                s,
                "validityDays",
                "Validity in days · 0 for lifetime",
                "number",
              )}
            </div>
            <b>Default marking scheme</b>
            {rules(s.rule, true)}
            <span>
              For 1/n, enter the denominator. A fixed penalty of 0 disables
              deductions. Blank overrides inherit the parent settings.
            </span>
          </article>
          <div className="row">
            {s.papers.map((x, k) => (
              <button
                key={x.id}
                className={k === i ? "" : "outline"}
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await getPaper(s, k);
                    I(k);
                    J(0);
                    M(false);
                  })
                }
              >
                {k + 1}. {x.name}
              </button>
            ))}
            <button
              className="ghost"
              onClick={() => {
                I(s.papers.length);
                J(0);
                s.papers.push(paper());
              }}
            >
              + Add test
            </button>
          </div>
          <article className="stack">
            <div className="fields">
              {field(p, "name", "Test name")}
              {field(p, "minutes", "Duration in minutes", "number")}
            </div>
            <div className="fields">
              {field(p, "instructions", "Instructions before test", "area")}
              {field(p, "mr", "Marathi instructions", "area")}
            </div>
            <details>
              <summary>Test marking overrides</summary>
              {rules(p.rule)}
            </details>
            {s.papers.length > 1 && (
              <button
                className="ghost"
                onClick={() => {
                  if (confirm("Remove this test?")) {
                    if (i === 0 && !s.papers[1].questions) {
                      run(async () => {
                        await getPaper(s, 1);
                        s.papers.splice(0, 1);
                        J(0);
                        draw();
                      });
                      return;
                    }
                    s.papers.splice(i, 1);
                    I(0);
                    J(0);
                    draw();
                  }
                }}
              >
                Remove test
              </button>
            )}
          </article>
          <div className="row spread">
            <h2>Questions ({p.questions.length})</h2>
            <div className="row">
              <button className="outline" onClick={() => M(!imp)}>
                {imp ? "Close import" : "Bulk import"}
              </button>
              <button onClick={() => add([empty()])}>+ Add question</button>
            </div>
          </div>
          {imp && <Importer {...{ api, p, bank, add, run }} />}
          <BankPicker key={p.id} {...{ api, run, add, busy }} />{" "}
          <div className="row">
            {p.questions.map((x, k) => {
              const id = x.en + x.mr + x.img,
                duplicate = seen.has(id);
              seen.add(id);
              return (
                <button
                  key={k}
                  className={j === k ? "" : "outline"}
                  onClick={() => J(k)}
                >
                  {k + 1}
                  {!question.safeParse(x).success
                    ? " · Fix"
                    : duplicate
                      ? " · Duplicate"
                      : ""}
                </button>
              );
            })}
          </div>
          {q && (
            <article className="stack" key={p.id + j}>
              <div className="row spread">
                <h2>Question {j + 1}</h2>
                <button
                  className="outline"
                  onClick={() => {
                    p.questions.splice(j, 1);
                    J(Math.max(j - 1, 0));
                    draw();
                  }}
                >
                  Remove question
                </button>
              </div>
              <div className="fields">
                {field(q, "type", "Question type", "select", types, () => {
                  q.answer = "";
                  q.options =
                    q.type === "TRUE_FALSE"
                      ? tf()
                      : ["NUMERIC", "FILL_BLANK"].includes(q.type)
                        ? []
                        : q.options.length
                          ? q.options
                          : empty().options;
                })}
                {field(q, "subject", "Subject")}
                {field(q, "topic", "Topic")}
              </div>
              {content(q, "Question")}
              {q.options.map((o, k) => (
                <div key={k}>{content(o, "Option " + "ABCDEFGHIJ"[k])}</div>
              ))}
              {!!q.options.length && q.type !== "TRUE_FALSE" && (
                <div className="row">
                  <button
                    className="outline"
                    disabled={q.options.length >= 10}
                    onClick={() => {
                      q.options.push(blank());
                      draw();
                    }}
                  >
                    Add option
                  </button>
                  <button
                    className="outline"
                    disabled={q.options.length <= 2}
                    onClick={() => {
                      q.options.pop();
                      draw();
                    }}
                  >
                    Remove last option
                  </button>
                </div>
              )}
              {field(
                q,
                "answer",
                q.options.length ? "Answer key (A or A,C)" : "Correct answer",
              )}
              {q.type === "NUMERIC" &&
                field(q, "tolerance", "Tolerance", "number")}
              {content(q.explanation, "Explanation")}
              <b>Question marking overrides</b>
              {rules(q.rule)}
              {!question.safeParse(q).success && (
                <p>{question.safeParse(q).error?.issues[0].message}</p>
              )}
              <button onClick={() => add([empty()])}>
                + Add another question
              </button>
            </article>
          )}
        </>
      )}
    </div>
  );
}

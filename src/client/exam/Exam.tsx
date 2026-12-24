import Diagram from "../components/Diagram";
import React, { useEffect, useState, useRef } from "react";
import {
  Timer,
  ChevronRight,
  ChevronLeft,
  Bookmark,
  Check,
  Grid2x2,
  ArrowLeft,
  Maximize,
} from "lucide-react";
export default function Exam({ attempt: a, open, go, mr, api, Dialog, fmt }) {
  const review = a.score !== null,
    key = "paper-" + a.uid + a.id,
    saved = useRef<any>(null);
  if (!saved.current) {
    try {
      saved.current = JSON.parse(localStorage[key]);
    } catch {}
    saved.current = (!review && saved.current?.rev === a.rev
      ? saved.current
      : null) || {
      answers: a.answers,
      rev: a.rev,
      index: 0,
      flags: [],
      seen: [0],
    };
  }
  const d = saved.current;
  const [i, I] = useState(d.index),
    [lang, L] = useState(mr ? "मराठी" : "Both"),
    [modal, M] = useState(""),
    [image, H] = useState(""),
    [msg, S] = useState(""),
    [busy, B] = useState(false),
    [, paint] = useState(0);
  const q = a.questions[i],
    count = a.questions.length,
    selected = d.answers[i] || "",
    answered = Object.values(d.answers).filter(Boolean).length;
  const remaining = () =>
    Math.max(
      0,
      Math.ceil((a.deadline - a.now - (performance.now() - a.clock)) / 1000),
    );
  const [seconds, T] = useState(remaining),
    pending = useRef(null),
    ended = useRef(false),
    dirty = useRef(JSON.stringify(d.answers) !== JSON.stringify(a.answers));
  const letters = "ABCDEFGHIJ";
  function store() {
    try {
      localStorage[key] = JSON.stringify(d);
    } catch {
      S("Local storage unavailable");
    }
    paint((x) => x + 1);
  }
  function answer(v) {
    if (review || busy || !remaining()) return;
    d.answers[i] = v;
    dirty.current = true;
    store();
    S("Saving…");
    if (remaining() < 20) void flush();
  }
  async function flush() {
    if (
      review ||
      pending.current ||
      !dirty.current ||
      !remaining() ||
      ended.current
    )
      return pending.current;
    const snapshot = JSON.stringify(d.answers);
    pending.current = api("save", {
      id: a.id,
      rev: d.rev,
      answers: JSON.parse(snapshot),
    })
      .then((r) => {
        d.rev = r.rev;
        dirty.current = snapshot !== JSON.stringify(d.answers);
        store();
        S(dirty.current ? "Saving…" : "Saved");
      })
      .catch((e) => S(e.message + " · Unsynced"))
      .finally(() => {
        pending.current = null;
        if (remaining() < 20 && dirty.current && remaining())
          setTimeout(flush, 1200);
      });
    return pending.current;
  }
  async function finish() {
    if (ended.current) return;
    ended.current = true;
    B(true);
    M("");
    try {
      await pending.current;
      const result = await api("finish", {
        id: a.id,
        rev: d.rev,
        answers: d.answers,
      });
      localStorage.removeItem(key);
      open(result, true);
    } catch (e) {
      S(e.message);
      ended.current = false;
      M("retry");
    } finally {
      B(false);
    }
  }
  useEffect(() => {
    const blockClipboard = (event: Event) => event.preventDefault();
    const blockShortcuts = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && ["a", "c", "x", "v", "p"].includes(event.key.toLowerCase())) {
        event.preventDefault();
      }
    };
    const fullScreenChanged = () => {
      if (!document.fullscreenElement && wasFullscreen.current) {
        wasFullscreen.current = false;
        S("Fullscreen exited. Please return to fullscreen and continue your test.");
      } else if (document.fullscreenElement) {
        wasFullscreen.current = true;
      }
    };
    document.addEventListener("copy", blockClipboard);
    document.addEventListener("cut", blockClipboard);
    document.addEventListener("paste", blockClipboard);
    document.addEventListener("contextmenu", blockClipboard);
    document.addEventListener("keydown", blockShortcuts);
    document.addEventListener("fullscreenchange", fullScreenChanged);
    const removeProtection = () => {
      document.removeEventListener("copy", blockClipboard);
      document.removeEventListener("cut", blockClipboard);
      document.removeEventListener("paste", blockClipboard);
      document.removeEventListener("contextmenu", blockClipboard);
      document.removeEventListener("keydown", blockShortcuts);
      document.removeEventListener("fullscreenchange", fullScreenChanged);
    };
    if (review) return removeProtection;
    const tick = setInterval(() => {
      const n = remaining();
      T(n);
      if (!n) {
        clearInterval(tick);
        finish();
      }
    }, 250);
    const timer = setInterval(flush, 5500 + Math.random() * 2000);
    const hide = () => {
      if (document.hidden) flush();
    };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("online", flush);
    return () => {
      removeProtection();
      clearInterval(tick);
      clearInterval(timer);
      window.removeEventListener("online", flush);
      document.removeEventListener("visibilitychange", hide);
    };
  }, []);
  const wasFullscreen = useRef(false);
  function move(j) {
    if (j < 0 || j >= count) return;
    d.index = j;
    if (!d.seen.includes(j)) d.seen.push(j);
    I(j);
    if (!review) store();
    M("");
    window.scrollTo(0, 0);
  }
  function flag() {
    d.flags = d.flags.includes(i)
      ? d.flags.filter((x) => x !== i)
      : [...d.flags, i];
    store();
    move(i + 1);
  }
  function content(o) {
    return (
      <div className="pre">
        {(lang !== "मराठी" || !o.mr) && o.en && <div>{o.en}</div>}
        {(lang !== "English" || !o.en) && o.mr && <div lang="mr">{o.mr}</div>}
        {o.img && (
          <Diagram api={api} key={o.img} path={o.img} attempt={a.id} zoom={H} />
        )}
      </div>
    );
  }
  const palette = (
    <>
      <h3>Question palette</h3>
      <div className="numbers">
        {a.questions.map((v, k) => (
          <button
            key={k}
            className={
              (review
                ? v.points === v.rule.marks
                  ? "ok"
                  : v.points > 0
                    ? "flag"
                    : d.answers[k]
                      ? "bad"
                      : ""
                : d.flags.includes(k)
                  ? "flag"
                  : d.answers[k]
                    ? "ok"
                    : d.seen.includes(k)
                      ? "bad"
                      : "") + (k === i ? " here" : "")
            }
            onClick={() => move(k)}
          >
            {k + 1}
          </button>
        ))}
      </div>
      <hr />
      <div className="legend">
        {(review
          ? ["Correct", "Wrong", "Partial", "Skipped"]
          : ["Answered", "Not answered", "For review", "Not visited"]
        ).map((v, j) => (
          <span key={v}>
            <b className={["ok", "bad", "flag", ""][j]} />
            {v}
          </span>
        ))}
      </div>
    </>
  );
  return (
    <>
      <header>
        <div className="bar wrap">
          <strong>{a.title}</strong>
          <div className="push" />
          {review ? (
            <button className="outline" onClick={() => go(2)}>
              <ArrowLeft /> Results
            </button>
          ) : (
            <>
              <span className="status">{msg}</span>
              <button
                className="outline"
                title="Enter fullscreen"
                onClick={() =>
                  document.documentElement.requestFullscreen?.().catch(() =>
                    S("Fullscreen is unavailable in this browser."),
                  )
                }
              >
                <Maximize /> Fullscreen
              </button>
              <strong className="row clock">
                <Timer />
                {Math.floor(seconds / 60)}:
                {String(seconds % 60).padStart(2, "0")}
              </strong>
              <button disabled={busy} onClick={() => M("submit")}>
                Submit
              </button>
            </>
          )}
        </div>
      </header>
      <main className="wrap">
        {review && (
          <article className="row spread">
            <h2>
              Score · {fmt(a.score)} / {fmt(a.total)}
            </h2>
            <span>
              {answered} answered · {count - answered} skipped ·{" "}
              {fmt((a.score / a.total) * 100)}%
            </span>
            <div>
              {a.questions.filter((x) => x.points === x.rule.marks).length}{" "}
              correct ·{" "}
              {
                a.questions.filter(
                  (x) => x.points > 0 && x.points < x.rule.marks,
                ).length
              }{" "}
              partial ·{" "}
              {fmt(
                a.questions.reduce((acc, x) => acc + Math.min(x.points, 0), 0),
              )}{" "}
              penalty marks
            </div>
            {a.stats?.subjects?.map((x) => (
              <span key={x.name}>
                {x.name} · {fmt(x.score)} / {fmt(x.total)}
              </span>
            ))}
          </article>
        )}
        <div className="exam">
          <article>
            <div className="row spread">
              <strong>
                Question {i + 1} of {count}
              </strong>
              <div className="row">
                <select
                  aria-label="Language"
                  value={lang}
                  onChange={(e) => L(e.target.value)}
                >
                  {["Both", "English", "मराठी"].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
                <button className="mobile outline" onClick={() => M("palette")}>
                  <Grid2x2 />
                </button>
              </div>
            </div>
            <p className="rules">
              +{fmt(q.rule.marks)} &nbsp; / &nbsp; −{fmt(q.rule.penalty)} &nbsp;
              · &nbsp;{" "}
              {q.type === "MULTIPLE"
                ? {
                    Exact:
                      "Select all correct choices. Any mismatch incurs the penalty.",
                    Partial:
                      "Partial credit. Any wrong choice incurs the full penalty.",
                    "Per option":
                      "Proportional credit less the penalty per wrong choice, capped at one penalty below zero.",
                    "Partial without penalty":
                      "Partial credit. Any wrong choice scores zero.",
                  }[q.rule.method]
                : q.options.length
                  ? "Choose one"
                  : "Enter your answer"}
            </p>
            <hr />
            <div className="question">{content(q)}</div>
            {q.options.map((o, k) => {
              const l = letters[k],
                on = selected.split(",").includes(l),
                correct = review && q.answer.split(",").includes(l);
              return (
                <button
                  key={l}
                  className={
                    "option " +
                    (correct
                      ? "right"
                      : on
                        ? review
                          ? "wrong"
                          : "chosen"
                        : "")
                  }
                  aria-pressed={on}
                  onClick={() =>
                    answer(
                      q.type === "MULTIPLE"
                        ? Array.from(letters)
                            .filter((v) =>
                              v === l ? !on : selected.split(",").includes(v),
                            )
                            .join(",")
                        : l,
                    )
                  }
                >
                  <b>{l}</b>
                  {content(o)}
                  {(on || correct) && (
                    <strong className="push">
                      {on && review ? "Yours " : ""}
                      {correct || !review ? <Check /> : null}
                    </strong>
                  )}
                </button>
              );
            })}
            {!q.options.length && (
              <input
                placeholder="Your answer"
                maxLength={200}
                disabled={review}
                value={selected}
                onChange={(e) => answer(e.target.value)}
              />
            )}
            {review ? (
              <article className="solution">
                <strong>
                  Correct answer · {q.answer} &nbsp; | &nbsp; Score ·{" "}
                  {fmt(q.points)}
                </strong>
                {content(q.explanation)}
              </article>
            ) : (
              <div className="row spread">
                <button disabled={busy} className="ghost" onClick={flag}>
                  <Bookmark />
                  {d.flags.includes(i) ? "Remove flag" : "Mark for review"}
                </button>
                <button className="ghost" onClick={() => answer("")}>
                  Clear response
                </button>
              </div>
            )}
            <hr />
            <div className="row spread">
              <button
                className="outline"
                disabled={!i}
                onClick={() => move(i - 1)}
              >
                <ChevronLeft />
                Previous
              </button>
              {i + 1 < count ? (
                <button onClick={() => move(i + 1)}>
                  {review ? "Next" : "Save & next"}
                  <ChevronRight />
                </button>
              ) : (
                <button
                  disabled={busy}
                  onClick={() => (review ? go(2) : M("submit"))}
                >
                  {review ? "Done" : "Submit test"}
                </button>
              )}
            </div>
          </article>
          <aside>
            <article>{palette}</article>
          </aside>
        </div>
        {!review && <p className="mobileStatus">{msg}</p>}
      </main>
      {modal && (
        <Dialog close={() => M("")}>
          {modal === "palette" ? (
            palette
          ) : (
            <>
              <h2>
                {modal === "retry" ? "Submission failed" : "Submit test?"}
              </h2>
              <p>
                {answered} answered · {count - answered} unanswered ·{" "}
                {d.flags.length} marked for review
              </p>
              <p>
                {modal === "retry"
                  ? msg
                  : "You cannot change responses after submission."}
              </p>
              <button onClick={finish}>Confirm submission</button>
            </>
          )}
        </Dialog>
      )}
      {image && (
        <Dialog close={() => H("")}>
          <img style={{ width: "100%" }} src={image} />
        </Dialog>
      )}
    </>
  );
}

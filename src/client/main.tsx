import React, { useState as state, useEffect, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  ArrowLeft,
  Timer,
  Files,
  Languages,
  Search,
  GraduationCap,
  Landmark,
  ShieldCheck,
  BookOpen,
  ScrollText,
  Map,
  ChevronDown,
  X,
  Clock,
  Check,
  NotebookPen,
  ClipboardList,
  ChartNoAxesColumn,
  LayoutGrid,
  LockKeyhole,
} from "lucide-react";
import "@fontsource-variable/inter/index.css";
import "@fontsource/noto-sans-devanagari/devanagari-400.css";
import "./style.css";
import Account from "./Account";
import Exam from "./exam/Exam";
const Admin = lazy(() => import("./admin/Admin"));
let config: any,
  user: any,
  demoIdentity = "",
  linkToken = "",
  showSignIn = false;
export async function api(path, body?) {
  const token = demoIdentity;

  const r = await fetch("/api/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(body
        ? {
            "Content-Type":
              body instanceof File ? body.type : "application/json",
          }
        : {}),
    },
    body: body instanceof File ? body : body ? JSON.stringify(body) : undefined,
    keepalive: path === "save",
  });
  if (r.ok && path.startsWith("media/")) return r.blob();
  const data = await r
    .json()
    .catch(() => ({ error: "Server busy. Try again." }));
  if (!r.ok) throw Error(data.error);
  return data;
}
export const fmt = (n) => Number(n.toFixed(2));
export function Dialog({ children, close }) {
  return (
    <div
      className="shade"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <section role="dialog" aria-modal className="dialog">
        <button aria-label="Close" className="x ghost" onClick={close}>
          <X />
        </button>
        {children}
      </section>
    </div>
  );
}
function App() {
  const [data, D] = state<any>(),
    [tab, T] = state(0),
    [mr, L] = state(false),
    [filter, C] = state("All"),
    [query, Q] = state(""),
    [account, U] = state(showSignIn),
    [selected, S] = state<any>(),
    [paper, P] = state<any>(),
    [attempt, A] = state<any>(),
    [error, E] = state(""),
    [busy, B] = state(false),
    [agree, G] = state(false);
  const t = (a, b) => (mr ? b : a);
  async function refresh() {
    const response = await api("home");
    if (!demoIdentity) user = response.user;
    D(response);
  }
  async function doIt(fn) {
    B(true);
    try {
      await fn();
    } catch (e) {
      E(e.message);
    } finally {
      B(false);
    }
  }
  useEffect(() => {
    doIt(refresh);
    window.onhashchange = () => location.reload();
    if (location.hash.startsWith("#attempt/"))
      doIt(async () =>
        open(await api("attempt/" + location.hash.slice(9)), true),
      );
  }, []);
  function open(a, replace = false) {
    (replace
      ? history.replaceState.bind(history)
      : history.pushState.bind(history))({}, "", "#attempt/" + a.id);
    A({ ...a, clock: performance.now() });
    S(null);
    P(null);
  }
  function go(i) {
    if (attempt) {
      history.replaceState({}, " ", location.pathname);
      doIt(refresh);
    }
    T(i);
    S(null);
    P(null);
    A(null);
    C("All");
    Q("");
    G(false);
    window.scrollTo(0, 0);
  }
  function instructions(s, p) {
    if (!user) return U(true);
    return doIt(async () => {
      const info = await api("instructions", {
        s: s.id,
        p: p.id,
        v: s.version,
      });
      S(s);
      P({ ...p, ...info });
      G(false);
      window.scrollTo(0, 0);
    });
  }
  async function buy() {
    if (!user) return U(true);
    const order = await api("order", {
      id: selected.id,
      version: selected.version,
    });
    if (config.demo) {
      await refresh();
      return;
    }
    if (
      (order.amount !== Math.round(selected.price * 100) ||
        order.days !== selected.validityDays) &&
      !confirm(
        "An earlier checkout is still pending at ₹" +
          order.amount / 100 +
          " for " +
          (order.days ? order.days + " days" : "lifetime access") +
          ". Continue with those terms?",
      )
    )
      return;
    if (!(window as any).Razorpay)
      await new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "https://checkout.razorpay.com/v1/checkout.js";
        script.onload = resolve;
        script.onerror = () => reject(Error("Checkout unavailable"));
        document.head.append(script);
      });
    new (window as any).Razorpay({
      key: order.key,
      order_id: order.id,
      amount: order.amount,
      currency: "INR",
      name: "Pariksha",
      description: selected.name,
      prefill: { email: user.email },
      handler: (r) =>
        doIt(async () => {
          await api("verify", r);
          await refresh();
        }),
      modal: { ondismiss: () => doIt(refresh) },
    }).open();
  }
  const toast = error && (
    <button className="toast" onClick={() => E("")}>
      {error} <X />
    </button>
  );
  if (!data) return toast || <main>Opening Pariksha…</main>;
  if (attempt)
    return (
      <>
        <Exam
          key={attempt.id + String(attempt.score)}
          {...{ attempt, open, go, mr, api, Dialog, fmt }}
        />
        {toast}
      </>
    );
  const owned = (s) => data.owned.includes(s.id) || !s.price;
  const sets = data.sets.filter((s) => s.published);
  const list = sets.filter(
    (s) =>
      (!tab || owned(s)) &&
      (filter === "All" || filter === s.category) &&
      [s.category, s.name]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const hero = sets.find((s) => !s.price) || sets[0];
  const active = (s, p) =>
    data.attempts.find((a) => a.s === s.id && a.p === p.id && a.score === null);
  const nav = [LayoutGrid, ClipboardList, ChartNoAxesColumn, NotebookPen];
  const titles = [
    t("Test series", "चाचणी मालिका"),
    t("My tests", "माझ्या चाचण्या"),
    t("Results", "निकाल"),
    "Admin",
  ];
  const start = (s, p) => {
    const a = active(s, p);
    return a
      ? doIt(async () => open(await api("attempt/" + a.id)))
      : instructions(s, p);
  };
  return (
    <>
      <header>
        <div className="wrap bar">
          <button className="logo ghost" onClick={() => go(0)}>
            <span>
              <BookOpen size={23} />
            </span>
            Pariksha
          </button>
          <nav>
            {titles.slice(0, data.admin ? 4 : 3).map((x, i) => {
              const I = nav[i];
              return (
                <button
                  key={i}
                  className={i === tab ? "current" : ""}
                  onClick={() => go(i)}
                >
                  <I />
                  {x}
                </button>
              );
            })}
          </nav>
          <button className="ghost lang" onClick={() => L(!mr)}>
            <Languages />
            {mr ? "English" : "मराठी"}
          </button>
          <button
            className="ghost profile"
            aria-label="Account"
            onClick={() => U(true)}
          >
            {user ? (
              <>
                <b>
                  {demoIdentity
                    ? data.admin
                      ? "AD"
                      : "DS"
                    : user.email.slice(0, 2).toUpperCase()}
                </b>
                <ChevronDown size={15} />
              </>
            ) : (
              t("Sign in", "लॉग इन")
            )}
          </button>
        </div>
      </header>
      <main className="wrap">
        {paper ? (
          <div className="narrow">
            <button className="ghost" onClick={() => go(tab)}>
              <ArrowLeft />
              {titles[tab]}
            </button>
            <h1>{paper.name}</h1>
            <p>
              {selected.name} · {paper.count} questions · {fmt(paper.total)}{" "}
              marks · {paper.minutes} min
            </p>
            <article>
              <h2>{t("Test instructions", "चाचणीच्या सूचना")}</h2>
              <p className="pre">{(mr && paper.mr) || paper.instructions}</p>
              <hr />
              <p>
                {t(
                  "Check the marks and penalty shown on each question. Unanswered questions score zero. When time runs out, only answers saved to the server count.",
                  "प्रत्येक प्रश्नाचे गुण व वजावट तपासा. अनुत्तरित प्रश्नांना शून्य गुण मिळतील. वेळ संपल्यावर सर्व्हरवर जतन झालेली उत्तरेच ग्राह्य धरली जातील.",
                )}
              </p>
              <label className="row">
                <input
                  type="checkbox"
                  checked={agree}
                  onChange={() => G(!agree)}
                />
                {t("I have read the instructions", "मी सूचना वाचल्या आहेत")}
              </label>
              <br />
              <button
                disabled={busy || !agree}
                onClick={() =>
                  doIt(async () =>
                    open(
                      await api("start", {
                        s: selected.id,
                        p: paper.id,
                        v: selected.version,
                      }),
                    ),
                  )
                }
              >
                {t("Start test", "चाचणी सुरू करा")} <ArrowRight />
              </button>
            </article>
          </div>
        ) : tab === 3 ? (
          <Suspense fallback="Opening editor…">
            <Admin api={api} refresh={refresh} />
          </Suspense>
        ) : tab === 2 ? (
          <>
            <h1>{titles[2]}</h1>
            {!data.attempts.length && <p>No tests attempted yet.</p>}
            {data.attempts.map((a) => (
              <article key={a.id} className="row spread">
                <strong>{a.title}</strong>
                <button
                  disabled={busy}
                  onClick={() =>
                    doIt(async () => open(await api("attempt/" + a.id)))
                  }
                >
                  {a.score === null
                    ? Date.now() > a.deadline
                      ? "View score"
                      : "Resume"
                    : fmt(a.score) + " / " + fmt(a.total)}{" "}
                  <ArrowRight />
                </button>
              </article>
            ))}
          </>
        ) : (
          <>
            {!tab && hero && (
              <section className="hero">
                <small>
                  <span /> {t("FEATURED TEST", "विशेष चाचणी")}
                </small>
                <h1>{hero.name}</h1>
                <div className="row">
                  <Files />
                  {hero.papers[0].count} {t("questions", "प्रश्न")}
                  <i />
                  <Clock />
                  {hero.papers[0].minutes} {t("min", "मिनिटे")}
                  <i />
                  <Languages />
                  English & मराठी
                </div>
                <button
                  disabled={busy}
                  onClick={() =>
                    owned(hero) ? start(hero, hero.papers[0]) : S(hero)
                  }
                >
                  {active(hero, hero.papers[0])
                    ? "Resume test"
                    : hero.price
                      ? t("View series", "मालिका पहा")
                      : t("Take free test", "मोफत चाचणी द्या")}{" "}
                  <ArrowRight />
                </button>
              </section>
            )}
            <div className="row spread heading">
              <h2>
                {tab
                  ? titles[1]
                  : t("Explore test series", "चाचणी मालिका शोधा")}
              </h2>
              <label className="search">
                <Search />
                <input
                  type="search"
                  placeholder={t("Search series…", "मालिका शोधा…")}
                  value={query}
                  onChange={(e) => Q(e.target.value)}
                />
              </label>
            </div>
            <div className="filters">
              {["All", ...new Set<string>(sets.map((s) => s.category))].map(
                (c) => (
                  <button
                    key={c}
                    onClick={() => C(c)}
                    className={c === filter ? "" : "outline"}
                  >
                    {c === "All" ? t("All exams", "सर्व परीक्षा") : c}
                  </button>
                ),
              )}
            </div>
            <div className="cards">
              {list.map((s) => {
                const n = sets.indexOf(s) % 6,
                  I = [
                    Landmark,
                    ScrollText,
                    BookOpen,
                    ShieldCheck,
                    Map,
                    GraduationCap,
                  ][n];
                return (
                  <article
                    key={s.id}
                    className={"card c" + n}
                    onClick={() => S(s)}
                  >
                    <div className="row">
                      <div className="icon">
                        <I />
                      </div>
                      <small>{s.category}</small>
                    </div>
                    <h3>{s.name}</h3>
                    <div className="row meta">
                      <Files />
                      {s.papers.length}{" "}
                      {s.papers.length === 1
                        ? t("test", "चाचणी")
                        : t("tests", "चाचण्या")}
                      <i />
                      <Languages />
                      English & मराठी
                    </div>
                    <hr />
                    <div className="row spread">
                      <strong>
                        {s.price
                          ? owned(s)
                            ? "Purchased"
                            : "₹" + s.price
                          : t("Free", "मोफत")}
                      </strong>
                      <button className="ghost">
                        {t("View series", "मालिका पहा")} <ArrowRight />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
            {!list.length && (
              <p>{t("No series found.", "मालिका सापडली नाही.")}</p>
            )}
          </>
        )}
      </main>
      {selected && !paper && (
        <Dialog close={() => S(null)}>
          <small>{selected.category}</small>
          <h2>{selected.name}</h2>
          {selected.price > 0 && (
            <p>
              {owned(selected)
                ? data.access?.find((x) => x.s === selected.id)?.expires
                  ? "Valid until " +
                    new Date(
                      data.access.find((x) => x.s === selected.id).expires,
                    ).toLocaleDateString("en-IN")
                  : "Lifetime access"
                : selected.validityDays
                  ? selected.validityDays + " days from purchase"
                  : "Lifetime access"}
            </p>
          )}
          {selected.papers.map((p) => (
            <article key={p.id}>
              <b>{p.name}</b>
              <p>
                {p.count} questions · {p.minutes} min · {fmt(p.total)} marks
              </p>
              {owned(selected) && (
                <button disabled={busy} onClick={() => start(selected, p)}>
                  {active(selected, p)
                    ? "Resume"
                    : t("View instructions", "सूचना पहा")}{" "}
                  <ArrowRight />
                </button>
              )}
            </article>
          ))}
          {!owned(selected) && (
            <button disabled={busy} onClick={() => doIt(buy)}>
              <LockKeyhole />
              {config.demo ? "Simulate purchase" : "Buy series"} · ₹
              {selected.price}
            </button>
          )}
        </Dialog>
      )}
      {account && (
        <Account
          {...{
            user,
            linkToken,
            showSignIn,
            demoIdentity,
            config,
            api,
            Dialog,
          }}
          close={() => {
            linkToken = "";
            showSignIn = false;
            U(false);
          }}
          home={refresh}
        />
      )}
      {toast}
    </>
  );
}
async function boot() {
  if (location.hash.startsWith("#password/") || location.hash === "#signin") {
    if (location.hash.startsWith("#password/"))
      linkToken = location.hash.slice(10);
    showSignIn = true;
    history.replaceState({}, "", location.pathname);
  }
  config = await api("config");
  if (config.demo) {
    if (showSignIn) localStorage.demo = "accounts";
    if (localStorage.demo !== "accounts") {
      demoIdentity =
        localStorage.demo === "demo-admin" ? "demo-admin" : "demo-student";
      user = {
        uid: demoIdentity,
        email: demoIdentity === "demo-admin" ? "Demo admin" : "Demo student",
      };
    }
  }
  createRoot(document.getElementById("root")!).render(<App />);
}
boot().catch(
  () =>
    (document.getElementById("root")!.textContent =
      "Unable to connect. Please reload."),
);

import { check, audit, stmt } from "../db/database.js";
import { upgrade } from "../db/migration.js";
import { commerce } from "./commerce.js";
import { exams } from "./exams.js";
import { operations } from "./operations.js";
import { accounts, mailSender } from "./accounts.js";
import express from "express";
import helmet from "helmet";
import compression from "compression";
import { rateLimit } from "express-rate-limit";

import { z } from "zod";

import { razorClient } from "./payments.js";
import { catalog } from "./catalog.js";
export async function createApp(ctx, { demo, env, mail }, dist) {
  const razor = razorClient(env);
  const { db, run } = ctx;
  const lib = await upgrade(ctx, { demo });
  const store = commerce(ctx, { demo, env, razor });
  const cache = catalog(ctx);
  if (demo && !(await ctx.one("SELECT id FROM test_series LIMIT 1"))) {
    const { samples } = await import("./seed.js");
    for (const s of samples) await lib.publish({ ...s, version: 0 });
  }
  const app = express();
  app.disable("x-powered-by");
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          "script-src": ["'self'", "https://checkout.razorpay.com"],
          "connect-src": ["'self'", "https://*.razorpay.com"],
          "frame-src": ["https://*.razorpay.com"],
          "img-src": ["'self'", "data:", "blob:", "https://*.razorpay.com"],
          "upgrade-insecure-requests": demo ? null : [],
        },
      },
      crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    }),
  );
  app.use(compression());
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (demo) check(["localhost", "127.0.0.1"].includes(req.hostname));
    if (
      (req.headers.origin || (!demo && req.method !== "GET")) &&
      req.path != "/webhook"
    )
      check(
        req.headers.origin ===
          (demo ? "http://" + req.headers.host : env.APP_ORIGIN),
      );
    next();
  });
  app.post(
    "/api/webhook",
    express.raw({ type: "application/json" }),
    store.webhook,
  );
  app.get("/api/config", (req, res) =>
    res.json({ demo, emailEnabled: demo || !!mail }),
  );
  if (!demo && env.TRUST_PROXY_HOPS)
    app.set(
      "trust proxy",
      z.coerce.number().int().min(1).max(8).parse(env.TRUST_PROXY_HOPS),
    );
  const session = await accounts({
    app,
    db,
    origin: env.APP_ORIGIN,
    adminEmail: env.ADMIN_EMAIL,
    send: mail ? mailSender(mail) : null,
    demo,
  });
  app.use("/api", async (req, res, next) => {
    const token = demo && req.get("Authorization")?.slice(7);
    if (token) {
      check(/^demo-[\w-]{1,64}$/.test(token));
      await run(
        "INSERT OR IGNORE INTO accounts(uid,email) VALUES(?,?)",
        token,
        token + "@invalid.local",
      );
      req.uid = token;
      req.admin = token === "demo-admin";
      return next();
    }
    return session(req, res, next);
  });
  app.use("/api", (req, res, next) => {
    if (req.path != "/home") check(req.uid, "Please sign in", 401);
    next();
  });
  app.use("/api", (req, res, next) => {
    if (req.uid) return authenticatedLimit(req, res, next);
    next();
  });
  const authenticatedLimit = rateLimit({
    windowMs: 60000,
    limit: (req) => (req.admin ? 600 : 120),
    keyGenerator: (r) => r.uid,
  });
  app.get("/api/home", cache.home);
  app.use("/api", (req, res, next) =>
    express.json({ limit: req.admin ? "4mb" : "256kb" })(req, res, next),
  );
  app.use("/api/admin", (req, res, next) => {
    check(req.admin);
    next();
  });
  lib.routes(app, cache.invalidate);
  store.routes(app);
  exams(app, ctx, lib);
  operations(app, ctx, lib);
  app.post("/api/admin/template", async (req, res) => {
    const { name, data } = z
      .object({ name: z.string().min(1).max(80), data: z.string().max(5000) })
      .parse(req.body);
    await db.batch([
      stmt("INSERT OR REPLACE INTO templates VALUES(?,?)", name, data),
      audit(req.uid, "template", name),
    ]);
    res.json({});
  });
  app.use("/api", (req, res) =>
    res.status(404).json({ error: "Unknown route" }),
  );
  app.use(
    "/assets",
    express.static(dist + "/assets", { maxAge: "1y", immutable: true }),
  );
  app.use(express.static(dist));
  app.use((e, req, res, next) => {
    if (e instanceof z.ZodError)
      return res
        .status(400)
        .json({
          error: e.issues[0].path.join(".") + " " + e.issues[0].message,
        });
    if (!e.status) console.error(e.code || e.name);
    res.status(e.status || 500).json({
      error:
        e.status && e.expose !== false
          ? e.message
          : "Request failed. Try again.",
    });
  });
  return app;
}

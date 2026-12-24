import express from "express";
import { rateLimit } from "express-rate-limit";
import {
  randomBytes,
  randomUUID,
  createHash,
  timingSafeEqual,
  scrypt,
} from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import nodemailer from "nodemailer";

const derive = promisify(scrypt);
const credential = () => randomBytes(32).toString("hex");
const digest = (value) => createHash("sha256").update(value).digest("hex");
const address = z.string().trim().max(254).email().toLowerCase();
const password = z.string().min(12).max(256);
const lifetime = 7 * 24 * 60 * 60 * 1000;
const linkLifetime = 30 * 60 * 1000;
const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};

async function passwordKey(value, salt) {
  return derive(value, salt, 64, {
    N: 32768,
    r: 8,
    p: 3,
    maxmem: 64 * 1024 * 1024,
  });
}
export function mailSender({ host, port, user, pass, from }) {
  const transport = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    requireTLS: true,
    auth: { user, pass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });

  return (to, action, url) => {
    const subject =
      action === "register"
        ? "Verify your email and create your password"
        : "Reset your password";
    return transport.sendMail({
      from,
      to,
      subject: "Pariksha • " + subject,
      text: [
        subject + " using this single-use link within 30 minutes.",
        url,
        "If you didn't request this email, you can ignore it. Never share this link.",
      ].join("\n\n"),
    });
  };
}

export async function accounts({ app, db, origin, adminEmail, send, demo }) {
  if (!demo) {
    const url = new URL(origin);
    if (url.protocol !== "https:" || url.origin !== origin)
      throw Error(
        "APP_ORIGIN must be an HTTPS origin without a trailing slash",
      );
    adminEmail = address.parse(adminEmail);
  }
  const run = (sql, ...args) => db.execute({ sql, args });
  const first = async (...params) => (await run(...params)).rows[0];
  await db.executeMultiple(`
    CREATE TABLE IF NOT EXISTS accounts(
      uid TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, salt TEXT, password_key TEXT,
      link_digest TEXT UNIQUE, link_until INTEGER, last_mail INTEGER);
    CREATE TABLE IF NOT EXISTS sessions(
      digest TEXT PRIMARY KEY, uid TEXT NOT NULL, email TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS session_owner ON sessions(uid);
    CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
  `);
  const name = demo ? "local_session" : "__Host-pariksha";
  const flags = { httpOnly: true, sameSite: "lax", secure: !demo, path: "/" };
  function sessionId(req) {
    const cookie = (req.headers.cookie || "")
      .split(";")
      .map((x) => x.trim())
      .find((x) => x.startsWith(name + "="));
    const value = cookie?.slice(name.length + 1);
    return value && /^[a-f0-9]{64}$/.test(value) ? digest(value) : null;
  }
  const router = express.Router();
  app.use("/api/auth", router);
  const throttle = {
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many attempts. Please try again later." },
  };
  router.use(
    rateLimit({ ...throttle, limit: 120, windowMs: 60000 }),
    express.json({ limit: "4kb" }),
  );
  const byEmail = rateLimit({
    ...throttle,
    limit: 10,
    windowMs: 15 * 60000,
    keyGenerator: (req) =>
      digest(
        String(req.body?.email || "")
          .trim()
          .toLowerCase(),
      ),
  });
  router.post("/request", byEmail, async (req, res) => {
    if (!demo && !send)
      fail(
        503,
        "Email registration and password resets are temporarily unavailable.",
      );
    const { email, action } = z
      .object({ email: address, action: z.enum(["register", "reset"]) })
      .parse(req.body);
    const value = credential(),
      hash = digest(value),
      now = Date.now();
    const row =
      action === "register"
        ? await first(
            `INSERT INTO accounts(uid,email,link_digest,link_until,last_mail)
        VALUES(?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET
        link_digest=excluded.link_digest,link_until=excluded.link_until,last_mail=excluded.last_mail
        WHERE accounts.password_key IS NULL AND accounts.last_mail<=? RETURNING uid`,
            randomUUID(),
            email,
            hash,
            now + linkLifetime,
            now,
            now - 60000,
          )
        : await first(
            `UPDATE accounts SET link_digest=?,link_until=?,last_mail=?
        WHERE email=? AND password_key IS NOT NULL AND last_mail<=? RETURNING uid`,
            hash,
            now + linkLifetime,
            now,
            email,
            now - 60000,
          );
    if (row) {
      const url =
        (demo ? "http://" + req.headers.host : origin) + "/#password/" + value;
      if (demo) return res.json({ preview: url });
      try {
        await send(email, action, url);
      } catch {
        console.error("Account email delivery failed");
        await run(
          "UPDATE accounts SET last_mail=0,link_digest=NULL WHERE link_digest=?",
          hash,
        );
      }
    }
    res.json({});
  });
  router.post("/password", async (req, res) => {
    const body = z
      .object({ token: z.string().regex(/^[a-f0-9]{64}$/), password })
      .parse(req.body);
    const token = digest(body.token);
    const invalid = () =>
      fail(
        400,
        "This link has expired or has already been used. Request another email.",
      );
    if (
      !(await first(
        "SELECT uid FROM accounts WHERE link_digest=? AND link_until>?",
        token,
        Date.now(),
      ))
    )
      invalid();
    const salt = credential(),
      key = (await passwordKey(body.password, salt)).toString("hex");
    // A single write transaction consumes the link and revokes prior sessions.
    const args = [token, Date.now()];
    const [, update] = await db.batch(
      [
        {
          sql: "DELETE FROM sessions WHERE uid=(SELECT uid FROM accounts WHERE link_digest=? AND link_until>?)",
          args,
        },
        {
          sql: "UPDATE accounts SET salt=?,password_key=?,link_digest=NULL,link_until=NULL,last_mail=0 WHERE link_digest=? AND link_until>?",
          args: [salt, key, ...args],
        },
      ],
      "write",
    );
    if (!update.rowsAffected) invalid();
    res.json({});
  });
  router.post("/login", byEmail, async (req, res) => {
    const body = z.object({ email: address, password }).parse(req.body);
    const account = await first(
      "SELECT uid,salt,password_key FROM accounts WHERE email=?",
      body.email,
    );
    const key = await passwordKey(body.password, account?.salt || credential());
    if (
      !account?.password_key ||
      !timingSafeEqual(key, Buffer.from(account.password_key, "hex"))
    )
      fail(401, "Check your email and password or request a reset.");
    const value = credential(),
      old = sessionId(req),
      now = Date.now();
    // Recheck the password version in case of a reset during derivation.
    const [, insert] = await db.batch(
      [
        {
          sql: "DELETE FROM sessions WHERE digest=? OR expires<=?",
          args: [old, now],
        },
        {
          sql: "INSERT INTO sessions SELECT ?,uid,email,? FROM accounts WHERE uid=? AND password_key=?",
          args: [
            digest(value),
            now + lifetime,
            account.uid,
            account.password_key,
          ],
        },
      ],
      "write",
    );
    if (!insert.rowsAffected) fail(401, "Please sign in again.");
    res.cookie(name, value, { ...flags, maxAge: lifetime }).json({});
  });
  router.post("/logout", async (req, res) => {
    const id = sessionId(req);
    if (id) await run("DELETE FROM sessions WHERE digest=?", id);
    res.clearCookie(name, flags).json({});
  });
  return async (req, res, next) => {
    const id = sessionId(req);
    if (id) {
      const row = await first(
        "SELECT uid,email FROM sessions WHERE digest=? AND expires>?",
        id,
        Date.now(),
      );
      if (row) {
        req.uid = row.uid;
        req.email = row.email;
        req.admin = !demo && row.email === adminEmail;
      } else res.clearCookie(name, flags);
    }
    next();
  };
}

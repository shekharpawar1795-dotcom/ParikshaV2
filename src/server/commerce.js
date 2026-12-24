import { randomUUID } from "node:crypto";
import { z } from "zod";
import { rateLimit } from "express-rate-limit";
import { audit, stmt, check } from "../db/database.js";
import { matchesOrder, signed } from "./payments.js";

export function commerce({ one, db, run }, { demo, env, razor }) {
  async function capture(p, uid, event = "capture:" + p.id) {
    const o = await one(
      "SELECT receipt,uid,amount,provider AS id FROM checkout_orders WHERE provider=?",
      p.order_id,
    );
    check(matchesOrder(o, p, uid), "Payment pending verification", 409);
    // A reconciliation response may already reflect a full or partial refund.
    if (p.amount_refunded > 0)
      await refund(p.id, "full:" + p.id, p.amount_refunded);
    const now = Date.now();
    const [, insert, read] = await db.batch([
      stmt(
        "INSERT OR IGNORE INTO payment_events VALUES(?,?,?,?,?)",
        event,
        "captured",
        o.id,
        p.id,
        now,
      ),
      stmt(
        "INSERT INTO payments VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
        p.id,
        o.receipt,
        p.amount,
        now,
        "captured",
      ),
      stmt("SELECT receipt,state FROM payments WHERE id=?", p.id),
    ]);
    const row = read.rows[0];
    check(row?.receipt === o.receipt, "Payment does not match this order", 409);
    if (uid)
      check(
        row.state === "captured",
        "Payment refunded or flagged for review",
        409,
      );
    return { state: row.state, applied: !!insert.rowsAffected };
  }
  async function refund(
    payment,
    refundId,
    amount,
    event = "refund:" + refundId,
  ) {
    check(payment && refundId, "Invalid refund notification", 400);
    const now = Date.now();
    await db.batch([
      stmt(
        "INSERT OR IGNORE INTO payment_events VALUES(?,?,?,?,?)",
        event,
        "refund",
        null,
        payment,
        now,
      ),
      stmt(
        "INSERT OR IGNORE INTO refunds VALUES(?,?,?,?)",
        refundId,
        payment,
        amount ?? null,
        now,
      ),
    ]);
  }
  async function checkout(uid, { id, version }) {
    z.string().min(1).max(60).parse(id);
    const now = Date.now(),
      receipt = randomUUID();
    const claimed = await one(
      `INSERT OR IGNORE INTO checkout_orders
     SELECT ?,NULL,?,id,price,days,'creating',?,? FROM test_series
     WHERE id=? AND public=1 AND price>0 AND v=? AND NOT EXISTS(
      SELECT 1 FROM purchases WHERE uid=? AND s=? AND (expires IS NULL OR expires>?))
      RETURNING *`,
      receipt,
      uid,
      now,
      now,
      id,
      z.number().int().positive().parse(version),
      uid,
      id,
      now,
    );
    if (!claimed) {
      const prior = await one(
        `SELECT provider,amount,o.days FROM checkout_orders o JOIN test_series t ON o.s=t.id
       WHERE uid=? AND s=? AND status='pending' AND t.public=1 AND t.v=? 
       AND NOT EXISTS(SELECT 1 FROM purchases a WHERE a.uid=o.uid AND a.s=o.s AND (expires IS NULL OR expires>?))`,
        uid,
        id,
        version,
        now,
      );
      check(
        prior,
        "Already purchased, checkout in progress or price changed. Refresh before paying.",
        409,
      );
      return {
        id: prior.provider,
        amount: prior.amount,
        days: prior.days,
        key: demo ? null : env.RAZORPAY_ID,
      };
    }
    // Never hold the database write lock across a provider request.
    const o = demo
      ? {
          id: "order_" + randomUUID(),
          amount: claimed.amount,
          currency: "INR",
          receipt,
        }
      : await razor("orders", {
          amount: claimed.amount,
          currency: "INR",
          receipt,
        });
    check(
      o.id &&
        o.amount === claimed.amount &&
        o.currency === "INR" &&
        o.receipt === receipt,
      "Provider order requires reconciliation",
      502,
    );
    const update = await run(
      "UPDATE checkout_orders SET provider=?,status='pending',updated=? WHERE receipt=? AND status='creating'",
      o.id,
      Date.now(),
      receipt,
    );
    check(update.rowsAffected, "Refresh to resume checkout", 409);
    if (demo)
      await capture(
        {
          order_id: o.id,
          id: "pay_" + randomUUID(),
          amount: o.amount,
          currency: "INR",
          status: "captured",
        },
        uid,
      );
    return {
      id: o.id,
      amount: claimed.amount,
      days: claimed.days,
      key: demo ? null : env.RAZORPAY_ID,
    };
  }
  async function reconcile(receipt, actor) {
    const order = await one(
      "SELECT * FROM checkout_orders WHERE receipt=?",
      receipt,
    );
    check(order, "Unknown order", 404);
    check(!demo, "Reconciliation requires provider access", 400);
    await db.batch([audit(actor, "reconcile", receipt)]);
    let provider = order.provider;
    if (!provider) {
      const found = await razor(
        "orders?receipt=" + encodeURIComponent(receipt),
      );
      const matches = found.items.filter(
        (x) =>
          x.receipt === receipt &&
          x.amount === order.amount &&
          x.currency === "INR",
      );
      check(
        matches.length === 1,
        "No unique matching provider order. Verify the receipt in Razorpay.",
        409,
      );
      provider = matches[0].id;
      await run(
        "UPDATE checkout_orders SET provider=?,status='pending',updated=? WHERE receipt=? AND status='creating'",
        provider,
        Date.now(),
        receipt,
      );
    }
    const { items } = await razor(
      "orders/" + encodeURIComponent(provider) + "/payments",
    );
    for (const p of items) {
      check(p.order_id === provider);
      if (p.status === "refunded" || p.amount_refunded > 0) {
        const refunds = await razor(
          "payments/" + encodeURIComponent(p.id) + "/refunds",
        );
        check(
          refunds.items.some(
            (r) => r.status === "processed" && r.payment_id === p.id,
          ),
          "Refund awaiting provider confirmation",
          409,
        );
        for (const r of refunds.items)
          if (r.status === "processed" && r.payment_id === p.id)
            await refund(p.id, r.id, r.amount);
      }
      if (p.status === "captured" || p.status === "refunded")
        await capture({ ...p, amount_refunded: 0, status: "captured" });
    }
    return await one(
      "SELECT status FROM checkout_orders WHERE receipt=?",
      receipt,
    );
  }
  async function webhook(req, res) {
    check(
      !demo &&
        signed(env.WEBHOOK_SECRET, req.body, req.get("x-razorpay-signature")),
    );
    const e = JSON.parse(req.body),
      p = e.payload.payment?.entity,
      r = e.payload.refund?.entity;
    const id = req.get("x-razorpay-event-id");
    if (e.event === "payment.captured") await capture(p, null, id);
    else if (["payment.refunded", "refund.processed"].includes(e.event))
      await refund(
        r?.payment_id || p?.id,
        r?.id || "full:" + p.id,
        r?.amount ?? p?.amount_refunded,
        id,
      );
    else if (e.event === "payment.failed")
      await run(
        "INSERT OR IGNORE INTO payment_events VALUES(?,?,?,?,?)",
        id || "failed:" + p.id,
        "failed",
        p.order_id,
        p.id,
        Date.now(),
      );
    res.json({});
  }
  function routes(app) {
    app.post(
      "/api/order",
      rateLimit({ windowMs: 60000, limit: 6, keyGenerator: (r) => r.uid }),
      async (req, res) => res.json(await checkout(req.uid, req.body)),
    );
    app.post("/api/verify", async (req, res) => {
      const {
        razorpay_order_id: o,
        razorpay_payment_id: p,
        razorpay_signature: s,
      } = req.body;
      check(
        !demo &&
          /^pay_\w+$/.test(p) &&
          signed(env.RAZORPAY_SECRET, o + "|" + p, s),
      );
      check(
        await one(
          "SELECT 1 FROM checkout_orders WHERE provider=? AND uid=?",
          o,
          req.uid,
        ),
      );
      const payment = await razor("payments/" + p);
      check(payment.order_id === o && payment.id === p);
      await capture(payment, req.uid);
      res.json({});
    });
    app.post("/api/admin/reconcile", async (req, res) =>
      res.json(await reconcile(req.body.receipt, req.uid)),
    );
    app.post("/api/admin/cancel", async (req, res) => {
      const receipt = z.string().parse(req.body.receipt);
      const [r] = await db.batch([
        stmt(
          "UPDATE checkout_orders SET status='cancelled',updated=? WHERE receipt=? AND status='creating' AND provider IS NULL AND created<?",
          Date.now(),
          receipt,
          Date.now() - 900000,
        ),
        stmt(
          "INSERT INTO audit_logs(at,actor,event,object) SELECT ?,?,'cancel',? WHERE changes()=1",
          Date.now(),
          req.uid,
          receipt,
        ),
      ]);
      check(
        r.rowsAffected,
        "Only unresolved reservations older than 15 minutes can be released.",
        409,
      );
      res.json({});
    });
  }
  return { routes, capture, refund, checkout, reconcile, webhook };
}

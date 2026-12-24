import { check } from "../db/database.js";
import { createHmac, timingSafeEqual } from "node:crypto";
export function signed(secret, data, sig) {
  if (typeof sig !== "string" || !/^[a-f0-9]{64}$/.test(sig)) return false;
  const mac = createHmac("sha256", secret).update(data).digest();
  return timingSafeEqual(mac, Buffer.from(sig, "hex"));
}
export function matchesOrder(o, p, uid) {
  return Boolean(
    o &&
    p &&
    (!uid || uid === o.uid) &&
    p.order_id === o.id &&
    p.status === "captured" &&
    p.currency === "INR" &&
    o.amount === p.amount &&
    p.id &&
    (!o.payment || o.payment === p.id),
  );
}

export function razorClient(env) {
  return async function razor(path, body) {
    const result = await fetch("https://api.razorpay.com/v1/" + path, {
      headers: {
        Authorization:
          "Basic " +
          Buffer.from(env.RAZORPAY_ID + ":" + env.RAZORPAY_SECRET).toString(
            "base64",
          ),
        "Content-Type": "application/json",
      },
      method: body ? "POST" : "GET",
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(12000),
    });
    check(
      result.ok,
      "Payment provider unavailable. Check your purchases before retrying.",
      502,
    );
    return result.json();
  };
}

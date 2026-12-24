import { z } from "zod";

const email = z.string().email().max(254);
function sender(value) {
  const named = /^([^<>\r\n]+)<([^<>\r\n]+)>$/.exec(value);
  const address = (named ? named[2] : value).trim();
  if (!email.safeParse(address).success) return null;
  return { name: named?.[1].trim() || "", address };
}

// Read only server configuration. Diagnostic strings contain field names, never values.
export function settings(input, demo = false) {
  const get = (name) => input[name]?.trim() || "";
  const errors = [],
    mailErrors = [];
  const port = Number(get("PORT") || (demo ? 8080 : 3000));
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.push("PORT");
  if (demo) {
    if (get("K_SERVICE") || get("K_REVISION"))
      errors.push("Demo is local only");
    return {
      demo,
      port,
      errors,
      mailErrors,
      env: {},
      database: { url: "file:" + (get("DEMO_FILE") || "demo.db") },
    };
  }
  const origin = (get("APP_ORIGIN") || get("APP_URL")).replace(/\/$/, "");
  try {
    const url = new URL(origin);
    if (
      url.protocol !== "https:" ||
      url.origin !== origin ||
      url.hostname.endsWith(".example")
    )
      errors.push("APP_ORIGIN");
  } catch {
    errors.push("APP_ORIGIN");
  }
  const admin = get("ADMIN_EMAIL").toLowerCase();
  if (!email.safeParse(admin).success || admin === "owner@example.com")
    errors.push("ADMIN_EMAIL");
  const hops = get("TRUST_PROXY_HOPS");
  if (hops && !/^[1-8]$/.test(hops)) errors.push("TRUST_PROXY_HOPS");
  const url = get("TURSO_DATABASE_URL"),
    authToken = get("TURSO_AUTH_TOKEN");
  try {
    const parsed = new URL(url);
    if (
      !["libsql:", "https:"].includes(parsed.protocol) ||
      !parsed.hostname ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash
    )
      errors.push("TURSO_DATABASE_URL");
  } catch {
    errors.push("TURSO_DATABASE_URL");
  }
  if (!authToken) errors.push("TURSO_AUTH_TOKEN");
  const env = {
    APP_ORIGIN: origin,
    ADMIN_EMAIL: admin,
    TRUST_PROXY_HOPS: hops,
  };
  for (const key of ["RAZORPAY_ID", "RAZORPAY_SECRET", "WEBHOOK_SECRET"]) {
    env[key] = get(key);
    if (!env[key]) errors.push(key);
  }
  if (env.WEBHOOK_SECRET && env.WEBHOOK_SECRET === env.RAZORPAY_SECRET)
    errors.push("WEBHOOK_SECRET must be separate from RAZORPAY_SECRET");

  const mailPort = Number(get("SMTP_PORT") || "587");
  const from = sender(get("SMTP_FROM"));
  if (!from) mailErrors.push("SMTP_FROM");
  if (!Number.isInteger(mailPort) || mailPort < 1 || mailPort > 65535)
    mailErrors.push("SMTP_PORT");
  for (const key of ["SMTP_HOST", "SMTP_USER", "SMTP_PASS"]) {
    if (!get(key)) mailErrors.push(key);
  }
  const mail = mailErrors.length
    ? null
    : {
        host: get("SMTP_HOST"),
        port: mailPort,
        from,
        user: get("SMTP_USER"),
        pass: input.SMTP_PASS,
      };
  return {
    demo,
    port,
    errors,
    mailErrors,
    env,
    mail,
    database: { url, authToken },
  };
}

export function reportSettings(config) {
  if (config.errors.length)
    console.error(
      "Missing or invalid server settings:",
      config.errors.join(", "),
    );
  if (config.mailErrors.length)
    console.warn(
      "Registration and reset unavailable. Check:",
      config.mailErrors.join(", "),
    );
}

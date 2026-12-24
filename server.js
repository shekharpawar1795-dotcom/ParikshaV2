// Google AI Studio runs this file directly. Keep it at the project root.
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { settings, reportSettings } from "./src/server/config.js";

const config = settings(process.env, process.argv.includes("--demo"));
const dist = fileURLToPath(new URL("./dist", import.meta.url));
reportSettings(config);
if (config.errors.length) process.exit(1);
if (!existsSync(dist + "/index.html")) {
  console.error(
    "Missing dist/index.html. Run npm run build before starting the server.",
  );
  process.exit(1);
}

let ctx,
  app,
  stopping = false;
let stage = "loading server dependencies";
async function initialize() {
  const { createApp } = await import("./src/server/app.js");
  const { connect } = await import("./src/db/database.js");
  stage = config.demo
    ? "opening demo database"
    : "initializing Turso and application routes";
  ctx = connect(config.database);
  app = await createApp(ctx, config, dist);
  console.log("Pariksha ready");
}
function failed(error) {
  // Driver messages can include request URLs or credentials.
  const code = /^[A-Z][A-Z_0-9]{1,45}$/.test(error?.code)
    ? error.code
    : "STARTUP_FAILED";
  console.error("Startup failed while " + stage, code);
  if (
    error?.message?.startsWith("Back up the database") ||
    error?.message?.startsWith("Enable foreign key enforcement")
  )
    console.error(error.message);
  else if (stage.includes("Turso"))
    console.error(
      "Check TURSO_DATABASE_URL, TURSO_AUTH_TOKEN, connectivity and schema permissions.",
    );
  if (config.demo) console.error(error);
  process.exit(1);
}

const server = createServer(async (req, res) => {
  if (req.url === "/healthz" || req.url === "/readyz") {
    const ok =
      !stopping &&
      (req.url === "/healthz" || (app && (config.demo || config.mail)));
    res.writeHead(ok ? 200 : 503, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify({ status: ok ? "ok" : "unavailable" }));
    return;
  }
  // Concurrent cold starts share a single initialization, including schema setup.
  if (!app && !stopping) await ready;
  if (stopping || !app) {
    res.writeHead(503, {
      "Retry-After": "5",
      "Content-Type": "application/json",
    });
    res.end('{"error":"Service temporarily unavailable"}');
    return;
  }
  if (!res.destroyed) app(req, res);
});
server.on("error", failed);
const deadline = setTimeout(
  () => failed(new Error("Startup timed out")),
  60000,
);
const listening = new Promise((resolve) => {
  server.listen(config.port, config.demo ? "127.0.0.1" : "0.0.0.0", () => {
    console.log("Listening on", config.port);
    resolve();
  });
});
const ready = listening
  .then(initialize)
  .then(() => clearTimeout(deadline))
  .catch(failed);

function shutdown() {
  stopping = true;
  server.close(() => {
    ctx?.db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 9000).unref();
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);

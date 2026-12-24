import { connect, check } from "../src/db/database.js";
import { upgrade } from "../src/db/migration.js";
import { createClient } from "@libsql/client";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import {
  copyFile,
  mkdtemp,
  writeFile,
  readFile,
  rm,
  mkdir,
  chmod,
} from "node:fs/promises";
import { constants } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { tmpdir } from "node:os";
process.umask(0o077);
const [cmd, ...args] = process.argv.slice(2);
const local = args.includes("--local"),
  paths = args.filter((x) => x !== "--local");
const source = local
  ? { url: "file:" + resolve(process.env.DEMO_FILE || "demo.db") }
  : {
      url: process.env.TURSO_DATABASE_URL,
      authToken: process.env.TURSO_AUTH_TOKEN,
    };
async function checksum(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
async function verify(path) {
  const ctx = connect({ url: "file:" + path });
  try {
    check(
      (await ctx.one("PRAGMA integrity_check")).integrity_check === "ok",
      "Integrity check failed",
    );
    check(
      !(await ctx.run("PRAGMA foreign_key_check")).rows.length,
      "Foreign key check failed",
    );
    check(
      await ctx.one(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('test_series','catalog')",
      ),
      "Missing test data tables",
    );
  } finally {
    ctx.db.close();
  }
}
async function backup(target) {
  check(
    !existsSync(target) && !existsSync(target + ".sha256"),
    "Choose a new backup path",
  );
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(join(tmpdir(), "exam-backup-"));
  try {
    let path = source.url.slice(5);
    if (!local) {
      path = join(dir, "replica.db");
      const replica = createClient({
        url: "file:" + path,
        syncUrl: source.url,
        authToken: source.authToken,
      });
      try {
        await replica.sync();
      } finally {
        replica.close();
      }
    }
    const ctx = connect({ url: "file:" + path });
    try {
      await ctx.run("VACUUM INTO ?", target);
    } finally {
      ctx.db.close();
    }
    await chmod(target, 0o600);
    await verify(target);
    await writeFile(target + ".sha256", await checksum(target), {
      flag: "wx",
      mode: 0o600,
    });
    console.log("Verified backup", target);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
if (cmd === "restore") {
  check(
    paths.length === 2,
    "Provide source backup and an unused destination path",
  );
  const [src, dest] = paths.map((x) => resolve(x));
  check(
    (await checksum(src)) === (await readFile(src + ".sha256", "utf8")).trim(),
    "Backup checksum mismatch",
  );
  check(
    !existsSync(dest) &&
      !existsSync(dest + "-wal") &&
      !existsSync(dest + "-shm"),
    "Restore requires a new destination",
  );
  await copyFile(src, dest, constants.COPYFILE_EXCL);
  await chmod(dest, 0o600);
  await verify(dest);
  console.log("Verified restore", dest);
} else {
  check(
    ["backup", "migrate"].includes(cmd),
    "Expected backup, migrate or restore",
  );
  check(
    local
      ? existsSync(source.url.slice(5))
      : source.url?.startsWith("libsql://") && source.authToken,
    "Choose --local for an existing local file, or configure the Turso URL and token",
  );
  await backup(resolve(paths[0] || "backups/pariksha-" + Date.now() + ".db"));
  if (cmd === "migrate") {
    const ctx = connect(source);
    try {
      await upgrade(ctx, { migrate: true });
      console.log("Schema upgraded to v2");
    } finally {
      ctx.db.close();
    }
  }
}

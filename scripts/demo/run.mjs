#!/usr/bin/env node
// `npm run demo`: generate synthetic data into .demo/ and serve the app on :3738 against it.
// Never reads ~/.claude or ~/.claude-analyzer, and does not touch the dev server on :3737.
//   npm run demo                 generate + (build if needed) + start
//   npm run demo -- --rebuild    force a fresh production build
//   PORT=4000 npm run demo       use another port
import { spawn, spawnSync } from "node:child_process";
import { existsSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DEMO = join(ROOT, ".demo");
const HOME = join(DEMO, "claude");
const PORT = process.env.PORT || "3738";
const DIST = ".next-demo";
const rebuild = process.argv.includes("--rebuild");

const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { stdio: "inherit", cwd: ROOT, ...opts });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

// 1. Fresh synthetic data + fresh cache DB (the cache lives under .demo/, never ~/.claude-analyzer).
run("node", [join(ROOT, "scripts/demo/generate.mjs"), HOME]);
rmSync(join(DEMO, "cache"), { recursive: true, force: true });

// 2. Build the analyzer package if missing, and the Next app into its own dist dir.
if (!existsSync(join(ROOT, "packages/analyzer/dist"))) run("npm", ["run", "build:analyzer"]);
const env = {
  ...process.env,
  CLAUDE_HOME_DIR: HOME,
  CLAUDE_DATA_DIR: join(HOME, "projects"),
  CLAUDE_HISTORY_FILE: join(HOME, "history.jsonl"),
  CLAUDE_JOBS_DIR: join(HOME, "jobs"),
  CLAUDE_SESSIONS_DIR: join(HOME, "sessions"),
  CLAUDE_STATS_CACHE_FILE: join(HOME, "stats-cache.json"),
  CLAUDE_ANALYZER_CACHE_DIR: join(DEMO, "cache"),
  NEXT_DIST_DIR: DIST,
  NEXT_TELEMETRY_DISABLED: "1",
};
const nextDir = join(ROOT, "next-app");
const nextRequire = createRequire(join(nextDir, "package.json"));
const nextBin = nextRequire.resolve("next/dist/bin/next");
// A bundle built by another Next version won't start (e.g. after a dependency upgrade), so rebuild when it changes.
const nextVersion = nextRequire("next/package.json").version;
const versionFile = join(nextDir, DIST, "next-version");
const builtWith = existsSync(versionFile) ? readFileSync(versionFile, "utf8").trim() : null;
if (rebuild || !existsSync(join(nextDir, DIST, "BUILD_ID")) || builtWith !== nextVersion) {
  console.log("Building the demo bundle (first run or after a Next upgrade; use --rebuild to refresh)...");
  // next build rewrites these two tracked files for the custom distDir; put them back afterwards.
  const touched = ["next-env.d.ts", "tsconfig.json"].map((f) => [join(nextDir, f), readFileSync(join(nextDir, f), "utf8")]);
  run("node", [nextBin, "build"], { cwd: nextDir, env });
  for (const [f, c] of touched) writeFileSync(f, c);
  writeFileSync(versionFile, nextVersion);
}

// 3. Serve.
console.log(`\nDemo running at http://localhost:${PORT}  (synthetic data in ${HOME})\n`);
const child = spawn("node", [nextBin, "start", "-p", PORT], { cwd: nextDir, env, stdio: "inherit" });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code) => process.exit(code ?? 0));

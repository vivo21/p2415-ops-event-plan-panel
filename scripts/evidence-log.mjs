/**
 * Writes evidence/test-raw.log: the exact commands, their unedited stdout, the
 * toolchain versions they ran on, and sha256 of every committed evidence file.
 *
 * Why a script instead of pasting terminal output into a file: a hand-copied
 * log is a claim. This one is produced by running the commands, and colour is
 * switched off so the log is plain text a reviewer can grep. If the code moves
 * and the log is not regenerated, `tests/evidence.spec.ts` and the sha256 list
 * here both go stale in an obvious way.
 *
 * Mutation testing (`npm run mutcheck`) is kept in its own log because it takes
 * minutes and rewrites source files temporarily; keep them separate so a
 * reviewer can re-run just the fast half:
 *   node scripts/evidence-log.mjs
 *   node scripts/mutcheck.mjs > evidence/mutcheck-raw.log 2>&1
 *
 * Run: `node scripts/evidence-log.mjs`
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

const ROOT = join(import.meta.dirname, "..");

/** Colours off, so the captured bytes are the text and nothing else.
 *  TEMP/TMPDIR point inside the repo: vitest's transform cache lives in
 *  os.tmpdir(), and a locked write there (%TEMP% on Windows) makes one spec
 *  file silently not run — the log must not record a run that skipped a file. */
const LOCAL_TMP = join(ROOT, ".vitest-tmp");
mkdirSync(LOCAL_TMP, { recursive: true });
const ENV = {
  ...process.env,
  NO_COLOR: "1",
  FORCE_COLOR: "0",
  VITEST_MAX_THREADS: "1",
  TMP: LOCAL_TMP,
  TEMP: LOCAL_TMP,
  TMPDIR: LOCAL_TMP
};

/**
 * Run a tool through the running Node binary rather than spawning `npx`: the
 * `.cmd` shims cannot be started by `spawnSync` without a shell, and their
 * quoting differs per shell, so the log would record the shim instead of the
 * tool. The path below is the same entry `npx <tool>` resolves to.
 */
function runNode(entry, args) {
  let out = "";
  let status = 0;
  try {
    out = execFileSync(process.execPath, [join(ROOT, "node_modules", entry), ...args], {
      cwd: ROOT,
      encoding: "utf8",
      env: ENV,
      maxBuffer: 64 * 1024 * 1024
    });
  } catch (err) {
    out = `${err.stdout ?? ""}${err.stderr ?? ""}`;
    status = err.status ?? 1;
  }
  return { out: String(out).replace(/\r\n/g, "\n"), status };
}

function versionOf(pkg) {
  return JSON.parse(readFileSync(join(ROOT, "node_modules", pkg, "package.json"), "utf8")).version;
}

/**
 * npm itself is not in this project's node_modules, and its executable is a
 * shell shim. The package beside the running Node binary is the npm those
 * commands used, so its package.json is the honest version source.
 */
function npmVersion() {
  const pkg = join(dirname(process.execPath), "node_modules", "npm", "package.json");
  try {
    return JSON.parse(readFileSync(pkg, "utf8")).version;
  } catch {
    return `unknown (no npm package.json beside ${process.execPath})`;
  }
}

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/**
 * Every evidence file except this log itself, sorted for diffability.
 *
 * The directory list is derived from what actually exists: a hard-coded list
 * picks up `evidence/exports`, which this ticket never produces, and readdirSync
 * on a missing directory throws — the log would die before writing a single
 * line. Perf evidence sits in its own directory, so it must be listed here or
 * the fps JSON ships without a hash.
 */
function evidenceDigests() {
  const rows = [];
  const seen = new Set();
  const add = (abs) => {
    const rel = relative(ROOT, abs).replace(/\\/g, "/");
    if (seen.has(rel)) return;
    seen.add(rel);
    rows.push({ path: rel, bytes: statSync(abs).size, sha256: sha256(abs) });
  };
  for (const name of readdirSync(join(ROOT, "evidence")).sort()) {
    const abs = join(ROOT, "evidence", name);
    if (statSync(abs).isDirectory()) {
      for (const inner of readdirSync(abs).sort()) add(join(abs, inner));
    }
  }
  // Files at the evidence root — but not the log being written right now:
  // hashing a file while appending to it is not reproducible.
  for (const name of readdirSync(join(ROOT, "evidence")).sort()) {
    const abs = join(ROOT, "evidence", name);
    if (statSync(abs).isFile() && name !== "test-raw.log") add(abs);
  }
  return rows;
}

const header = [
  `#2415 S5-OPS-012 — raw test output`,
  `generated: ${new Date().toISOString()}`,
  ``,
  `toolchain used for every command below`,
  `  node ${process.version} (${process.execPath})`,
  `  npm ${npmVersion()}`,
  ...["vitest", "vite", "typescript", "react", "tdesign-react", "@testing-library/react", "jsdom", "playwright-core"].map(
    (p) => `  ${p} ${versionOf(p)}`
  ),
  `  screenshots: playwright-core driving the machine's own Microsoft Edge`,
  ``,
  `Reverse verification runs separately (it rewrites source files temporarily):`,
  `  $ node scripts/mutcheck.mjs > evidence/mutcheck-raw.log 2>&1`,
  `  its output is committed as evidence/mutcheck-raw.log and listed in the`,
  `  digest at the end of this file.`,
  ``
].join("\n");

const steps = [
  { title: "$ node node_modules/typescript/bin/tsc -b --force", args: ["typescript/bin/tsc", ["-b", "--force"]] },
  {
    // --pool=forks: the default thread pool shares one temp cache file, and on
    // Windows a run this size intermittently dies on EPERM writing it. The log
    // must be reproducible, so it records the pool that actually runs reliably.
    title: "$ node node_modules/vitest/vitest.mjs run --pool=forks --reporter=verbose",
    args: ["vitest/vitest.mjs", ["run", "--pool=forks", "--reporter=verbose"]]
  }
];

const chunks = [header];
let allGreen = true;
for (const step of steps) {
  const { out, status } = runNode(step.args[0], step.args[1]);
  if (status !== 0) allGreen = false;
  chunks.push(`${step.title}\nexit=${status}\n${out.endsWith("\n") ? out : `${out}\n`}\n${"=".repeat(72)}\n\n`);
}

chunks.push(`committed evidence files (sha256 of exactly these bytes)\n`);
for (const r of evidenceDigests()) chunks.push(`${r.sha256}  ${String(r.bytes).padStart(6)}B  ${r.path}\n`);

writeFileSync(join(ROOT, "evidence", "test-raw.log"), chunks.join(""), "utf8");
console.log(`wrote evidence/test-raw.log (${chunks.join("").length} chars)`);
if (!allGreen) {
  console.error("a step exited non-zero — the log records the failure, fix the code not the log");
  process.exit(1);
}

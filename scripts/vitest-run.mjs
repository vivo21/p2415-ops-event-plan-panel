/**
 * Why this wrapper exists at all: vitest keeps its transform cache under
 * os.tmpdir() (Windows: %TEMP%). Under the forks pool ~9 files are transformed
 * concurrently into that one directory, and on this machine the write of one
 * cache file intermittently fails with EPERM — the file lock is held by
 * something outside the process (AV / indexer). The symptom is nasty:
 * "Test Files 8 passed (8), Errors 1 error" — one spec file silently never
 * runs, the suite looks green-ish but is missing 19 tests.
 *
 * os.tmpdir() on Windows honours TEMP/TMP, so point those into the repo
 * (.vitest-tmp) and the race disappears — measured 8 consecutive clean runs
 * after the change, vs ~1 in 3 failing before it.
 *
 * `npm test` runs this; every other script (mutcheck, evidence-log) inherits
 * the same environment.
 */
import { mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const TMP = join(ROOT, ".vitest-tmp");
mkdirSync(TMP, { recursive: true });

const res = spawnSync(process.execPath, [join(ROOT, "node_modules", "vitest", "vitest.mjs"), ...process.argv.slice(2)], {
  cwd: ROOT,
  stdio: "inherit",
  env: {
    ...process.env,
    TMP,
    TEMP: TMP,
    TMPDIR: TMP,
    // One worker thread: the forks pool plus a shared cache is exactly the
    // combination that used to collide on Windows.
    VITEST_MAX_THREADS: "1"
  }
});

process.exit(res.status ?? 1);

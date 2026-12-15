// Turning the selected features into the ordered list of checks to run, and the exit status of a run. Pure: the caller
// passes the tracked-file list and a file-exists probe. Node built-ins only.
import { matchesAny } from "./map.mjs";
import { makeSelection } from "./selection.mjs";

/** Exit codes of `npm run verify`. */
export const EXIT = { ok: 0, failed: 1, usage: 2, incomplete: 3, stale: 4 };

const MAX_CMD = 7000;
const CODE_EXT = /\.(?:[cm]?[jt]sx?)$/;
const isTestFile = (file) => file.startsWith("tests/");

/** The tracked files that match any of the globs. */
export function expandGlobs(globs, tracked) {
  return tracked.filter((file) => matchesAny(file, globs));
}

const quote = (file) => (/[\s"]/.test(file) ? `"${file}"` : file);

/** Check names in the map's own order (it is the run order: fast to slow). */
const orderOf = (map) => Object.keys(map.checks);

/** Pull in what each chosen check `needs`, so a plan never runs e2e without the build under it. */
function withNeeds(names, map) {
  const chosen = new Set();
  const add = (name) => {
    if (chosen.has(name)) return;
    chosen.add(name);
    for (const need of map.checks[name].needs ?? []) add(need);
  };
  for (const name of names) add(name);
  return orderOf(map).filter((name) => chosen.has(name));
}

/** Whether any selected feature carries an escalating check (`full`). */
export function escalates(features, map) {
  return features.some((feature) => feature.checks.some((name) => map.checks[name]?.escalate));
}

/**
 * The plan.
 * - `mode`: "default" (feature tests plus tests related to the changed sources), "fast" (feature tests only) or "full".
 * - `features`: the selected feature objects. `changed`: the changed files (may include deleted ones).
 * - `tracked`: every tracked file; `exists(file)`: whether it is on disk now; `platform`: process.platform; `ci`: whether CI is set
 * (a check marked `localOnly` is then not run); `browser`: whether checks marked `browser` (Playwright) run here. Off by
 * default locally (they run in CI's e2e and release workflows, and in `npm run ship`); CI runs them unless `noBrowser`
 * (VERIFY_BROWSER=0: the nightly runs them in shards of their own).
 */
export function buildPlan({ map, features, changed, mode, tracked, exists, platform, ci = false, browser = false, noBrowser = false }) {
  const escalated = mode === "full" || escalates(features, map);
  const effective = escalated ? "full" : mode;
  const present = changed.filter(exists);

  const runnable = (name) => !map.checks[name].escalate;
  const wanted = new Set();
  if (effective === "full") {
    for (const name of orderOf(map)) if (runnable(name)) wanted.add(name);
  } else {
    for (const feature of features) for (const name of feature.checks) if (runnable(name)) wanted.add(name);
  }
  for (const [name, check] of Object.entries(map.checks)) if (check.always) wanted.add(name);

  const steps = withNeeds([...wanted], map).map((name) => step(name, map.checks[name]));
  return { mode: effective, escalated, features: features.map((f) => f.id), changed, steps };

  function step(name, check) {
    const base = { id: name, cwd: check.cwd ?? ".", platform: check.platform ?? null, needs: check.needs ?? [] };
    if (check.browser && noBrowser) return { ...base, cmd: null, status: "skipped", reason: "browser check: VERIFY_BROWSER=0 (run on its own, as the nightly's e2e shards do)" };
    if (check.browser && !ci && !browser) return { ...base, cmd: null, status: "skipped", reason: "browser check: runs in CI and ship (VERIFY_BROWSER=1 runs it here)" };
    const notRun =
      check.platform && check.platform !== platform
        ? { status: "not-run", reason: `needs ${check.platform === "win32" ? "Windows" : check.platform}` }
        : check.localOnly && ci
          ? { status: "not-run", reason: "local only (CI is set)" }
          : {};
    if (effective === "full") return { ...base, ...notRun, cmd: check.fullCmd ?? check.cmd };
    if (check.files) {
      const files = present.filter((file) => matchesAny(file, check.files));
      if (files.length === 0) return { ...base, cmd: null, status: "skipped", reason: "no files it covers changed" };
      return { ...base, ...notRun, cmd: check.cmd.replace("{files}", files.map(quote).join(" ")), files };
    }
    if (check.tests) return withTests(name, check, base, notRun);
    return { ...base, ...notRun, cmd: check.cmd };
  }

  /**
   * A check that runs test files: the selected features' own, the changed test files, and for `related` the sources. A
   * check with a `smoke` list runs that list as well: what a change can break anywhere. The features' own are never dropped:
   * with smoke in their place (#376 to #480) a change to a widget or a Look skipped the specs that check it, and only the
   * nightly caught it, days later.
   */
  function withTests(name, check, base, notRun) {
    const eligible = (file) => matchesAny(file, check.tests) && !matchesAny(file, check.testsExclude);
    const own = [...expandGlobs(check.smoke ?? [], tracked), ...features.filter((feature) => feature.checks.includes(name)).flatMap((feature) => expandGlobs(feature.tests, tracked))];
    const tests = [...new Set([...own, ...present.filter(isTestFile)].filter(eligible))].filter(exists);
    const sources = check.related && effective === "default" ? present.filter((file) => CODE_EXT.test(file) && !isTestFile(file)) : [];
    const files = [...tests, ...sources];
    if (files.length === 0) {
      if (check.emptyMeansAll) return { ...base, ...notRun, cmd: check.fullCmd ?? check.cmd, note: "no listed specs: the whole suite" };
      return { ...base, cmd: null, status: "skipped", reason: "no tests listed for these features" };
    }
    const mode = effective === "fast" && check.fastCmd ? "exact" : "related";
    if (check.manifest) {
      // The selection travels in a manifest file (tools/verify/selection.mjs): the command stays short however many files.
      const selection = makeSelection({ check: name, mode, tests, related: sources });
      const cmd = check.manifest.replace("{manifest}", selection.path);
      return { ...base, ...notRun, cmd, files, selection, note: `${tests.length} test file(s)${sources.length ? ` + ${sources.length} source(s) in related mode` : ""}, by manifest` };
    }
    const template = mode === "exact" ? check.fastCmd : check.cmd;
    const cmd = template.replace("{tests}", files.map(quote).join(" "));
    // A command line past what cmd.exe takes: the whole suite is the safe answer.
    if (cmd.length > MAX_CMD && check.fullCmd) return wholeSuite(base, notRun, check, tracked, "too many files for one command line");
    return { ...base, ...notRun, cmd, files };
  }
}

/** The whole-suite step for a check, with why and what it should cost (printed in the plan, kept in the plan JSON). */
export function wholeSuite(base, notRun, check, tracked, reason) {
  const count = expandGlobs(check.tests ?? [], tracked).filter((file) => !matchesAny(file, check.testsExclude)).length;
  const cost = check.fullSeconds ? `, about ${check.fullSeconds} s` : "";
  return { ...base, ...notRun, cmd: check.fullCmd, fallback: { reason, files: count, estimatedSeconds: check.fullSeconds ?? null }, note: `whole suite: ${reason} (${count} file(s)${cost})` };
}

/**
 * The status of the whole run from its checks' statuses ("passed", "failed", "not-run", "skipped", "incomplete").
 * `incomplete` (no valid result for a check that had a command) is a failure, and `allowIncomplete` never clears it: it
 * only turns "a check could not run on this platform" (exit 3) into 0.
 */
export function exitCodeFor(results, { allowIncomplete = false } = {}) {
  if (results.some((result) => result.status === "failed" || result.status === "incomplete")) return EXIT.failed;
  if (results.some((result) => result.status === "not-run")) return allowIncomplete ? EXIT.ok : EXIT.incomplete;
  return EXIT.ok;
}

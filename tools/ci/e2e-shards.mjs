#!/usr/bin/env node
// F-024: which e2e tests each of the `n` shard jobs runs. Playwright's own `--shard` keeps a file whole and orders by file, which
// put 68% of the measured work (all of pack-selectors) in shard 1. Here the partition is weighted by seconds from
// tools/ci/e2e-weights.json, deterministic, and every shard computes the same one from the same discovery.
//   node tools/ci/e2e-shards.mjs plan <i/n> [--out <file>]   write shard i's `--test-list` file, print its load
//   node tools/ci/e2e-shards.mjs prove <n> [--log <file>]    list-only proof: disjoint, union == `--list` discovery, for each OS's weights
//   node tools/ci/e2e-shards.mjs weights <report.json> <linux|windows>   weights from a Playwright JSON report (measured run)
// A group is a spec file (all its tests together: serial files, hooks, shared state stay in one shard) unless the file is listed
// under `splittable` (independent read-only tests with a per-worker scratch server), where each test is a group. Extras (one-editor,
// the overflow probe) are groups too, so they land on the lightest shard. A test, file or extra the weights don't know gets a
// default weight and is still scheduled; a weight for a file that is gone is ignored. Node built-ins only.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Code-unit order, the same on every runner image (localeCompare depends on the ICU data). */
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const WEIGHTS_FILE = "tools/ci/e2e-weights.json";
const DELIMITER = "›";
export const PROJECT = "e2e";

/** The tests of a Playwright JSON report (`--list --reporter=json`): `{ file, titlePath, key }`, file repo-relative with forward slashes. */
export function casesOf(report) {
  const out = [];
  const walk = (suite, titles, file) => {
    for (const spec of suite.specs ?? []) {
      const titlePath = [...titles, spec.title];
      const where = (spec.file ?? file).replace(/\\/g, "/");
      out.push({ file: where, titlePath, key: `${where}${DELIMITER}${titlePath.join(DELIMITER)}` });
    }
    for (const child of suite.suites ?? []) walk(child, [...titles, child.title], file);
  };
  for (const top of report.suites ?? []) walk(top, [], top.file ?? top.title);
  return out;
}

/** The weights for one OS: the shared ones with that OS's entries laid over them. */
export function resolveWeights(weights, os) {
  const over = weights.os?.[os] ?? {};
  return {
    defaultCaseSeconds: over.defaultCaseSeconds ?? weights.defaultCaseSeconds ?? 3,
    extras: { ...weights.extras, ...over.extras },
    splittable: over.splittable ?? weights.splittable ?? [],
    files: { ...weights.files, ...over.files },
    cases: { ...weights.cases, ...over.cases },
    // false: this OS has no weights of its own yet and uses the shared ones (a local Windows run, see `source`)
    osSpecific: Object.keys(over).length > 0,
    source: weights.source ?? null,
  };
}

/** What `--test-list` can say for a test: its titles joined by the delimiter, so a title holding it cannot be told apart. */
const safeTitles = (titlePath) => titlePath.every((title) => !title.includes(DELIMITER) && !title.includes("\n") && !title.trim().startsWith("#") && title === title.trim());

/**
 * The partition. `cases`: discovered tests; `extras`: ids of the other commands a shard may run (`{ id, kind }`, kind picks the weight).
 * Returns `{ shards: [{ items, load }], stale }`: items are `{ id, file, titlePath?, weight }` (a test group) or `{ id, extra }`.
 * The specs longest weight first onto the lightest shard, then the extras the same way; ties by id and shard number, so the same input is always the same answer.
 */
export function partition({ cases, extras = [], weights, n }) {
  if (!Number.isInteger(n) || n < 1) throw new Error(`the shard count must be a positive integer, got ${n}`);
  const byFile = new Map();
  for (const test of cases) byFile.set(test.file, [...(byFile.get(test.file) ?? []), test]);
  const items = [];
  for (const [file, tests] of [...byFile].sort(([a], [b]) => compare(a, b))) {
    const known = weights.files[file];
    const fileWeight = known ?? weights.defaultCaseSeconds * tests.length;
    if (weights.splittable.includes(file)) {
      if (!tests.every((test) => safeTitles(test.titlePath))) throw new Error(`${file} is splittable but a test title holds "${DELIMITER}" or a leading "#": it cannot be listed one by one`);
      const groups = new Map();
      for (const test of tests) groups.set(test.titlePath.join(DELIMITER), test.titlePath);
      for (const [id, titlePath] of groups) items.push({ id: `${file}${DELIMITER}${id}`, file, titlePath, weight: weights.cases[`${file}${DELIMITER}${id}`] ?? (known ?? weights.defaultCaseSeconds * tests.length) / groups.size });
    } else {
      items.push({ id: file, file, weight: fileWeight });
    }
  }
  const shards = Array.from({ length: n }, () => ({ items: [], load: 0 }));
  const place = (item) => {
    const lightest = shards.reduce((best, shard, i) => (shard.load < shards[best].load ? i : best), 0);
    shards[lightest].items.push(item);
    shards[lightest].load += item.weight;
  };
  const heaviest = (a, b) => b.weight - a.weight || compare(a.id, b.id);
  for (const item of items.sort(heaviest)) place(item);
  // the extras after the specs, each on the then lightest shard
  for (const item of extras.map((extra) => ({ id: `extra:${extra.id}`, extra: extra.id, weight: weights.extras[extra.kind] ?? weights.extras.other ?? 60 })).sort(heaviest)) place(item);
  const seen = new Set(cases.map((test) => test.file));
  return { shards, stale: Object.keys(weights.files).filter((file) => !seen.has(file)) };
}

/** `--test-list` lines for the test groups of one shard: a whole file, or one test (its title path) of a file. */
export function testListText(items) {
  return `${items.filter((item) => !item.extra).map((item) => [`[${PROJECT}]`, item.file, ...(item.titlePath ?? [])].join(` ${DELIMITER} `)).sort().join("\n")}\n`;
}

/** The tests a shard's list selects, by Playwright's own rule: same file, and the listed titles a prefix of the test's titles. */
export function selectedBy(items, cases) {
  return cases.filter((test) => items.some((item) => !item.extra && item.file === test.file && (item.titlePath ?? []).every((title, i) => test.titlePath[i] === title)));
}

const extraKind = (command) => (/overflow/.test(command) ? "overflow" : /one-editor/.test(command) ? "one-editor" : "other");

const discoverCases = () => {
  const run = spawnSync(`npx playwright test --project=${PROJECT} --list --reporter=json`, { cwd: ROOT, shell: true, encoding: "utf8", maxBuffer: 1 << 28 });
  if (run.status !== 0) throw new Error(`playwright --list failed (exit ${run.status}): ${run.stderr.slice(0, 300)}`);
  return casesOf(JSON.parse(run.stdout));
};
const loadWeights = (os) => resolveWeights(JSON.parse(fs.readFileSync(path.join(ROOT, WEIGHTS_FILE), "utf8")), os);
export const osName = (platform = process.platform) => (platform === "win32" ? "windows" : "linux");

/**
 * What a shard job runs: `{ testList: <file or null>, extraShard(command) }`. `extraCommands` are the non-spec commands of the job
 * (one-editor, overflow): each runs in the shard the partition gave it. Throws when discovery or the weights cannot be read; the
 * caller then falls back to Playwright's own `--shard`.
 */
export function planShard({ shard, extraCommands, platform = process.platform, discover = discoverCases, weights = () => loadWeights(osName(platform)), out, listCount = listedCount }) {
  const [index, count] = shard.split("/").map(Number);
  const cases = discover();
  const used = weights();
  const { shards, stale } = partition({ cases, extras: extraCommands.map((command) => ({ id: command, kind: extraKind(command) })), weights: used, n: count });
  const mine = shards[index - 1];
  const extraShard = (command) => shards.findIndex((s) => s.items.some((item) => item.extra === command)) + 1;
  let testList = null;
  if (mine.items.some((item) => !item.extra)) {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, testListText(mine.items));
    testList = out;
  }
  const tests = selectedBy(mine.items, cases).length;
  // Playwright ignores a line it cannot match, without an error: what it lists must be what was planned, an empty list included.
  if (testList) {
    const listed = listCount(testList);
    if (listed !== tests) throw new Error(`Playwright lists ${listed} test(s) for this part, the partition planned ${tests}: the list file and Playwright's matching disagree`);
  }
  return { testList, extraShard, shards, stale, tests, weightsNote: used.osSpecific ? "weights of this OS" : `shared weights (${used.source ?? "unknown source"}); this OS has none of its own yet` };
}

/** How many tests Playwright lists for a `--test-list` file (list only, nothing runs). */
function listedCount(file) {
  const run = spawnSync(`npx playwright test --project=${PROJECT} --list --reporter=json --test-list "${file}"`, { cwd: ROOT, shell: true, encoding: "utf8", maxBuffer: 1 << 28 });
  if (run.status !== 0) throw new Error(`playwright --list --test-list failed (exit ${run.status}): ${run.stderr.slice(0, 300)}`);
  return casesOf(JSON.parse(run.stdout)).length;
}

/** Why a run's JSON report (`stats`) does not match the plan, or null. Every planned test counts once: passed, failed, flaky or skipped. */
export function ranShortfall(report, planned) {
  const stats = report?.stats;
  if (!stats) return "no report of the run, so what ran is unknown";
  const ran = (stats.expected ?? 0) + (stats.unexpected ?? 0) + (stats.flaky ?? 0) + (stats.skipped ?? 0);
  return ran === planned ? null : `the run ran ${ran} test(s), ${planned} planned`;
}

/** Weights from a Playwright JSON report of a run: seconds per file, and per test for the `splittable` files. */
export function weightsFromReport(report, splittable = []) {
  const files = {};
  const cases = {};
  const walk = (suite, titles, file) => {
    for (const spec of suite.specs ?? []) {
      const seconds = spec.tests.flatMap((t) => t.results).reduce((sum, r) => sum + r.duration, 0) / 1000;
      const where = (spec.file ?? file).replace(/\\/g, "/");
      files[where] = +((files[where] ?? 0) + seconds).toFixed(2);
      if (splittable.includes(where)) cases[`${where}${DELIMITER}${[...titles, spec.title].join(DELIMITER)}`] = +seconds.toFixed(2);
    }
    for (const child of suite.suites ?? []) walk(child, [...titles, child.title], file);
  };
  for (const top of report.suites ?? []) walk(top, [], top.file ?? top.title);
  return { files, cases };
}

/** Disjoint and exact: every discovered test in exactly one shard's selection. */
export function compareUnion(cases, selections) {
  const count = new Map();
  for (const selected of selections) for (const test of selected) count.set(test.key, (count.get(test.key) ?? 0) + 1);
  const all = new Set(cases.map((test) => test.key));
  return {
    missing: [...all].filter((key) => !count.has(key)),
    extra: [...count.keys()].filter((key) => !all.has(key)),
    repeated: [...count].filter(([, times]) => times > 1).map(([key]) => key),
  };
}

function prove(n, logFile) {
  const lines = [];
  const say = (text) => {
    lines.push(text);
    console.log(text);
  };
  let ok = true;
  const check = (pass, text) => {
    say(`${pass ? "PASS" : "FAIL"}  ${text}`);
    ok &&= pass;
  };
  const head = spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).stdout.trim();
  say(`# F-024 partition proof, ${new Date().toISOString()}, head ${head}, node ${process.version}, ${spawnSync("npx playwright --version", { shell: true, encoding: "utf8" }).stdout.trim()}`);
  const cases = discoverCases();
  say(`discovery: ${cases.length} tests in ${new Set(cases.map((t) => t.file)).size} files (npx playwright test --project=${PROJECT} --list)`);
  const old = Array.from({ length: n }, (_, i) => casesOf(JSON.parse(spawnSync(`npx playwright test --project=${PROJECT} --list --reporter=json --shard=${i + 1}/${n}`, { cwd: ROOT, shell: true, encoding: "utf8", maxBuffer: 1 << 28 }).stdout)));
  say(`playwright --shard=i/${n} gives ${old.map((s) => s.length).join(" / ")} tests`);
  check(compareUnion(cases, old).missing.length === 0, "the old --shard partition covers the discovery (sanity)");
  for (const os of ["linux", "windows"]) {
    const weights = loadWeights(os);
    const extras = [{ id: "npm run test:one-editor", kind: "one-editor" }, { id: "overflow", kind: "overflow" }];
    const { shards, stale } = partition({ cases, extras, weights, n });
    say(`\n== ${os}: loads (model, case-seconds) ${shards.map((s) => s.load.toFixed(0)).join(" / ")}; stale weights: ${stale.length}`);
    const results = shards.map((shard, i) => {
      const file = path.join(ROOT, `.cache/e2e-shard-proof-${os}-${i + 1}.txt`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, testListText(shard.items));
      // list only: nothing runs. The round trip is Playwright's own reading of the file, not ours.
      const run = spawnSync(`npx playwright test --project=${PROJECT} --list --reporter=json --test-list "${file}"`, { cwd: ROOT, shell: true, encoding: "utf8", maxBuffer: 1 << 28 });
      fs.rmSync(file, { force: true });
      return run.status === 0 ? casesOf(JSON.parse(run.stdout)) : null;
    });
    check(results.every(Boolean), `${os}: every shard's --test-list was accepted by Playwright ${spawnSync("npx playwright --version", { shell: true, encoding: "utf8" }).stdout.trim()}`);
    const real = results.map((r) => r ?? []);
    say(`${os}: Playwright lists ${real.map((r) => r.length).join(" / ")} tests per shard (sum ${real.reduce((s, r) => s + r.length, 0)} of ${cases.length})`);
    const own = shards.map((shard) => selectedBy(shard.items, cases));
    const verdict = compareUnion(cases, real);
    check(!verdict.missing.length && !verdict.extra.length && !verdict.repeated.length, `${os}: disjoint, union == discovery (missing ${verdict.missing.length}, extra ${verdict.extra.length}, repeated ${verdict.repeated.length})`);
    check(real.every((r, i) => r.length === own[i].length && r.every((t) => own[i].some((o) => o.key === t.key))), `${os}: each shard's real list equals the partition's own selection`);
    const split = shards.flatMap((s, i) => s.items.filter((item) => item.titlePath).map(() => i + 1));
    say(`${os}: ${split.length} tests listed one by one, in shards ${[...new Set(split)].join(",")}; extras in shards ${extras.map((e) => shards.findIndex((s) => s.items.some((item) => item.extra === e.id)) + 1).join(",")}`);
    const again = partition({ cases: [...cases].reverse(), extras, weights, n });
    check(JSON.stringify(again.shards.map((s) => s.items.map((i) => i.id))) === JSON.stringify(shards.map((s) => s.items.map((i) => i.id))), `${os}: the partition does not depend on discovery order`);
  }
  say(`\n${ok ? "ALL PROVEN" : "DISCREPANCY"}`);
  if (logFile) fs.writeFileSync(logFile, `${lines.join("\n")}\n`);
  return ok ? 0 : 1;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const [command, arg] = process.argv.slice(2);
  const flag = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
  if (command === "plan") {
    const result = planShard({ shard: arg, extraCommands: [], out: flag("--out") ?? ".cache/e2e-shard.txt" });
    console.log(JSON.stringify({ testList: result.testList, tests: result.tests, loads: result.shards.map((s) => +s.load.toFixed(1)), stale: result.stale }));
  } else if (command === "prove") process.exit(prove(Number(arg) || 3, flag("--log")));
  else if (command === "weights") {
    const weights = JSON.parse(fs.readFileSync(path.join(ROOT, WEIGHTS_FILE), "utf8"));
    console.log(JSON.stringify(weightsFromReport(JSON.parse(fs.readFileSync(arg, "utf8")), weights.splittable)));
  } else {
    console.error("usage: e2e-shards.mjs plan <i/n> [--out f] | prove <n> [--log f] | weights <report.json>");
    process.exit(2);
  }
}

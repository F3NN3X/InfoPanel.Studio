#!/usr/bin/env node
// F-023 identity proof: for real selections, the planned file set against what Vitest collects and executes, plus negative
// controls. It RUNS the selected tests (that is how "executed" is read), so run it on a machine that is free for it.
//   node tools/verify/prove-selection.mjs [--cases widgets,studio,looks,related,changed] [--no-run]
// Per case it prints the planned, collected (non-executing glob) and executed counts, the project of every file and a verdict.
// Exit 0 when every case is identical and every negative control is detected, else 1. Node built-ins only.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { quarantinedFiles } from "../ci/quarantine.mjs";
import { trackedFiles } from "./git.mjs";
import { loadMap, resolveChanges } from "./map.mjs";
import { buildPlan } from "./plan.mjs";
import { compareSelection, expectedFiles, isIdentical, makeSelection, writeSelection } from "./selection.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const RUNNER = path.join(ROOT, "tools/verify/run-vitest.mjs");
const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const noRun = process.argv.includes("--no-run");
const wanted = (arg("--cases") ?? "widgets,studio,looks,related,changed").split(",");

const map = loadMap(ROOT);
const tracked = trackedFiles(ROOT);
const exists = (file) => fs.existsSync(path.join(ROOT, file));
const held = quarantinedFiles(ROOT);
const posix = (file) => file.replace(/\\/g, "/").replace(`${ROOT.replace(/\\/g, "/")}/`, "");

/** The unit step of a plan for features (by id) and/or changed files. */
function unitStep({ featureIds = [], changed = [], mode }) {
  const ids = new Set(featureIds);
  for (const id of resolveChanges(changed, map).byFeature.keys()) ids.add(id);
  const features = [...ids].map((id) => map.features.find((f) => f.id === id));
  const plan = buildPlan({ map, features, changed, mode, tracked, exists, platform: process.platform });
  return plan.steps.find((step) => step.id === "unit");
}

const CASES = {
  widgets: () => unitStep({ featureIds: ["widgets"], mode: "fast" }),
  studio: () => unitStep({ featureIds: ["studio"], mode: "fast" }),
  looks: () => unitStep({ featureIds: ["looks"], mode: "fast" }),
  related: () => unitStep({ changed: ["src/lib/config-drafts.ts", "src/lib/dashboard-server.ts"], mode: "default" }),
  changed: () => unitStep({ changed: ["tests/lib/dashboard-server.test.ts", "tests/looks/pack-script/gate.test.ts"], mode: "default" }),
};

const run = (args, env = {}) => spawnSync(process.execPath, [RUNNER, ...args], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28, env: { ...process.env, ...env } });
const lines = [];
const say = (text) => {
  lines.push(text);
  console.log(text);
};
let allGood = true;
const verdictText = (v) => `omitted ${v.omitted.length} unexpected ${v.unexpected.length} duplicated ${v.duplicated.length}`;
const check = (ok, text) => {
  say(`${ok ? "PASS" : "FAIL"}  ${text}`);
  allGood &&= ok;
};

say(`# F-023 identity proof, ${new Date().toISOString()}, head ${spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).stdout.trim()}, ${process.platform}, node ${process.version}`);
say(`# quarantined files held out of every run: ${held.length}`);

for (const name of wanted) {
  const step = CASES[name]?.();
  say(`\n== case ${name}`);
  if (!step?.selection) {
    check(false, `${name}: the plan carries no selection (${step?.note ?? step?.reason ?? "no unit step"})`);
    continue;
  }
  const sel = step.selection;
  const expected = expectedFiles(sel, { exists, quarantined: held });
  say(`planned: mode ${sel.mode}, ${sel.tests.length} test file(s), ${sel.related.length} source(s), ${expected.length} expected after quarantine/existence; command: ${step.cmd}`);
  check(!step.fallback && step.cmd.length < 200, `${name}: no whole-suite fallback, command ${step.cmd.length} chars`);
  const manifest = writeSelection(ROOT, sel);

  if (sel.mode === "exact") {
    const listed = run([manifest, "--list"]);
    const collected = listed.status === 0 ? JSON.parse(listed.stdout.trim().split("\n").pop()).collected : [];
    const v = compareSelection(expected, collected);
    const projects = Object.entries(collected.reduce((n, c) => ({ ...n, [c.project]: (n[c.project] ?? 0) + 1 }), {})).map(([p, n]) => `${p}=${n}`).join(" ");
    say(`collected (non-executing): ${collected.length} file(s) [${projects}]`);
    check(listed.status === 0 && isIdentical(v), `${name}: planned == collected (${verdictText(v)})`);

    // oracle: the whole suite's own file list (no manifest), cut to the planned paths, is the same set
    const all = spawnSync(process.execPath, [path.join(ROOT, "node_modules/vitest/vitest.mjs"), "list", "--filesOnly", "--json"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28, env: { ...process.env, VERIFY_UNIT_MANIFEST: "" } });
    const everything = JSON.parse(all.stdout.slice(all.stdout.indexOf("[")));
    const oracle = everything.map((e) => ({ file: posix(e.file), project: e.projectName })).filter((e) => new Set(sel.tests).has(e.file));
    const o = compareSelection(expected, oracle);
    check(all.status === 0 && isIdentical(o), `${name}: planned == whole suite's list restricted to the planned paths (${everything.length} in the suite; ${verdictText(o)})`);
    const projectOf = new Map(oracle.map((e) => [e.file, e.project]));
    check(collected.every((c) => projectOf.get(c.file) === c.project), `${name}: every file keeps the project the whole suite gives it`);

    // negative controls: a manifest that drops a file is detected, and one edited by hand is refused
    if (expected.length > 1) {
      const drop = expected[Math.floor(expected.length / 2)];
      const dropped = makeSelection({ check: "unit", mode: "exact", tests: sel.tests.filter((file) => file !== drop) });
      const dFile = writeSelection(ROOT, dropped);
      const dl = run([dFile, "--list"]);
      const dv = compareSelection(expected, JSON.parse(dl.stdout.trim().split("\n").pop()).collected);
      check(dv.omitted.length === 1 && dv.omitted[0] === drop, `${name}: NEGATIVE CONTROL a manifest without ${drop} is detected (${verdictText(dv)})`);
      fs.rmSync(dFile);
      const tampered = path.join(ROOT, ".cache/verify/tampered.json");
      fs.writeFileSync(tampered, JSON.stringify({ ...sel, tests: sel.tests.slice(1) }));
      const t = run([tampered, "--list"]);
      check(t.status === 2 && /hash/.test(t.stderr), `${name}: NEGATIVE CONTROL a hand-edited manifest is refused (exit ${t.status})`);
      fs.rmSync(tampered);
    }
  }

  if (!noRun) {
    const report = path.join(ROOT, `.cache/verify/proof-${name}.json`);
    const started = Date.now();
    const out = run([manifest, "--report", report]);
    const got = JSON.parse(fs.readFileSync(report, "utf8"));
    const tests = got.ran.reduce((n, f) => n + f.tests, 0);
    const v = got.verdict;
    say(`executed: ${got.ran.length} file(s), ${tests} test(s), exit ${out.status}, ${((Date.now() - started) / 1000).toFixed(1)} s; passed tests are not the claim here, identity is`);
    const ranProjects = got.ran.reduce((n, c) => ({ ...n, [c.project]: (n[c.project] ?? 0) + 1 }), {});
    say(`executed per project: ${JSON.stringify(ranProjects)}`);
    const ok = sel.mode === "exact" ? isIdentical(v) : !v.omitted.length && !v.duplicated.length;
    check(ok, `${name}: planned == executed (${verdictText(v)}${sel.mode === "related" ? "; related mode may add the tests that import a source, unexpected is informational" : ""})`);
    if (sel.mode === "related") say(`related mode ran ${v.unexpected.length} file(s) beyond the manifest's tests (they import a changed source)`);
    check(out.status === 0, `${name}: the selection's tests pass (exit ${out.status})`);
    fs.rmSync(report);
  }
}
say(`\n${allGood ? "ALL IDENTICAL" : "DISCREPANCY"}`);
if (arg("--log")) fs.writeFileSync(arg("--log"), `${lines.join("\n")}\n`);
process.exit(allGood ? 0 : 1);

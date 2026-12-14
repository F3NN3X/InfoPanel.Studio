#!/usr/bin/env node
// F-023 timing: the whole-suite fallback (A) against the manifest runner (B) for the same selection, alternating, in fresh
// processes. One command:
//   node tools/verify/measure-selection.mjs [--cases widgets,studio] [--pairs 6] [--out <file.json>]
// Run it ONLY on an otherwise idle machine (no other builds, tests or browsers). It executes the real tests.
// Protocol (also in _docs/audit/2026-12-14/remediation/evidence/phase2-perf-design.md):
// - Per case, `pairs` pairs run in order (A,B), (B,A), (A,B)...: the first arm alternates, so neither arm owns the "after the other" slot.
// - Pair 1 is the cold pair: the first run of each arm in this script's process after an idle gap (`--idle <s>`, default 20) with
//   nothing of ours warming the OS file cache for that arm. Pairs 2..N are warm. Cold and warm are never pooled; with the default
//   6 pairs there are 5 warm pairs per arm. (Vitest keeps no persistent transform cache by default, so the OS file cache is the cold/warm difference.)
// - Both arms use Vitest's JSON reporter written to a file, so reporter cost is alike. A = `vitest run` (the old fallback), B = run-vitest.mjs.
// - Per run: wall ms (spawn to exit), exit code, files and tests executed (from the JSON), and for A also how many of the
//   planned files it executed (selected vs executed). A run with a non-zero exit is kept and flagged, and excluded from p50/p90.
// - Summary: per case, arm and temperature: n, p50, p90 (nearest rank), min, max, executed counts. The raw runs go to --out.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { trackedFiles } from "./git.mjs";
import { loadMap } from "./map.mjs";
import { buildPlan } from "./plan.mjs";
import { writeSelection } from "./selection.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const cases = arg("--cases", "widgets,studio").split(",");
const pairs = Number(arg("--pairs", "6"));
const idle = Number(arg("--idle", "20"));
const out = arg("--out", path.join(ROOT, ".cache/verify/measure-selection.json"));
if (!(pairs >= 2)) throw new Error("--pairs must be at least 2 (one cold pair and at least one warm)");

const map = loadMap(ROOT);
const tracked = trackedFiles(ROOT);
const exists = (file) => fs.existsSync(path.join(ROOT, file));
const vitest = path.join(ROOT, "node_modules/vitest/vitest.mjs");
const sleep = (s) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, s * 1000);
const nearest = (sorted, p) => sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
const posix = (file) => file.replace(/\\/g, "/").replace(`${ROOT.replace(/\\/g, "/")}/`, "");

function planned(id) {
  const feature = map.features.find((f) => f.id === id);
  if (!feature) throw new Error(`no feature ${id}`);
  const step = buildPlan({ map, features: [feature], changed: [], mode: "fast", tracked, exists, platform: process.platform }).steps.find((s) => s.id === "unit");
  if (!step?.selection) throw new Error(`${id}: the plan has no selection (${step?.note ?? step?.reason})`);
  return step.selection;
}

function one(arm, sel, manifest, json) {
  fs.rmSync(json, { force: true });
  const args = arm === "A" ? [vitest, "run", "--reporter=json", `--outputFile=${json}`] : [path.join(ROOT, "tools/verify/run-vitest.mjs"), manifest, "--json", json];
  const started = process.hrtime.bigint();
  const run = spawnSync(process.execPath, args, { cwd: ROOT, stdio: "ignore", env: { ...process.env, VERIFY_UNIT_MANIFEST: "" } });
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  let files = null;
  let tests = null;
  let plannedExecuted = null;
  try {
    const report = JSON.parse(fs.readFileSync(json, "utf8"));
    files = report.testResults.length;
    tests = report.numTotalTests;
    const set = new Set(sel.tests);
    plannedExecuted = report.testResults.filter((r) => set.has(posix(r.name))).length;
  } catch {}
  return { arm, ms: Math.round(ms), exit: run.status, files, tests, plannedExecuted, selected: sel.tests.length };
}

const result = { when: new Date().toISOString(), host: { os: `${os.type()} ${os.release()}`, cpus: os.availableParallelism(), freeMemGB: +(os.freemem() / 2 ** 30).toFixed(1), node: process.version, vitest: JSON.parse(fs.readFileSync(path.join(ROOT, "node_modules/vitest/package.json"), "utf8")).version }, head: spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).stdout.trim(), pairs, idle, runs: [], summary: [] };
for (const id of cases) {
  const sel = planned(id);
  const manifest = writeSelection(ROOT, sel);
  const json = path.join(ROOT, `.cache/verify/measure-${id}.json`);
  console.error(`\n== ${id}: ${sel.tests.length} selected file(s); ${pairs} pairs, first after ${idle} s idle`);
  sleep(idle);
  for (let pair = 1; pair <= pairs; pair++) {
    for (const arm of pair % 2 === 1 ? ["A", "B"] : ["B", "A"]) {
      const run = { case: id, pair, temperature: pair === 1 ? "cold" : "warm", ...one(arm, sel, manifest, json) };
      result.runs.push(run);
      console.error(`  pair ${pair} ${arm}: ${run.ms} ms, exit ${run.exit}, ${run.files} files / ${run.tests} tests (${run.plannedExecuted} of the ${run.selected} planned)`);
    }
  }
  for (const temperature of ["cold", "warm"]) {
    for (const arm of ["A", "B"]) {
      const rows = result.runs.filter((r) => r.case === id && r.arm === arm && r.temperature === temperature);
      const good = rows.filter((r) => r.exit === 0).map((r) => r.ms).sort((a, b) => a - b);
      result.summary.push({ case: id, arm, temperature, n: good.length, failed: rows.length - good.length, p50: good.length ? nearest(good, 50) : null, p90: good.length ? nearest(good, 90) : null, min: good[0] ?? null, max: good.at(-1) ?? null, filesExecuted: rows[0]?.files ?? null, testsExecuted: rows[0]?.tests ?? null, plannedFilesExecuted: rows[0]?.plannedExecuted ?? null, selected: sel.tests.length });
    }
  }
}
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, `${JSON.stringify(result, null, 1)}\n`);
console.log("case      arm temp  n fail    p50    p90    min    max  files tests planned-run/selected");
for (const s of result.summary) console.log(`${s.case.padEnd(9)} ${s.arm}   ${s.temperature.padEnd(5)} ${String(s.n).padStart(2)} ${String(s.failed).padStart(3)} ${String(s.p50).padStart(6)} ${String(s.p90).padStart(6)} ${String(s.min).padStart(6)} ${String(s.max).padStart(6)} ${String(s.filesExecuted).padStart(5)} ${String(s.testsExecuted).padStart(5)} ${s.plannedFilesExecuted}/${s.selected}`);
console.log(`\nraw runs: ${out}`);

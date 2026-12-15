#!/usr/bin/env node
// Runs the unit selection a plan wrote to a manifest (tools/verify/selection.mjs) through Vitest's Node API, so no file list
// travels on a command line (F-023).
//   node tools/verify/run-vitest.mjs <manifest> [--list] [--report <file>] [--json <file>]
// exact: vite.config.ts runs only the listed files (VERIFY_UNIT_MANIFEST). related: Vitest's `related` with tests + sources.
// Afterwards the files Vitest ran are compared with the manifest's: an omission, an unexpected file or a duplicate fails the run.
// --list collects nothing and runs nothing: it prints the files the projects would run. --report writes what ran, as JSON; --json swaps the reporter for Vitest's JSON one, written to a file (the timing script's).
// Exit: 0 passed, 1 failed (tests, or the identity check), 2 an unusable manifest, 3 an exact selection with nothing left to run. Node built-ins and vitest only.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { quarantinedFiles } from "../ci/quarantine.mjs";
import { compareSelection, expectedFiles, isIdentical, readSelection, SELECTION_ENV, SELECTION_RUN_ENV } from "./selection.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const posix = (file) => path.relative(ROOT, file).split(path.sep).join("/");

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const manifestArg = args.find((arg, i) => !arg.startsWith("--") && args[i - 1] !== "--report" && args[i - 1] !== "--json");

let sel;
try {
  if (!manifestArg) throw new Error("no manifest given");
  sel = readSelection(path.resolve(ROOT, manifestArg));
} catch (error) {
  console.error(`run-vitest: ${error.message}`);
  process.exit(2);
}

process.chdir(ROOT);
if (sel.mode === "exact") {
  process.env[SELECTION_ENV] = path.resolve(ROOT, manifestArg);
  process.env[SELECTION_RUN_ENV] = String(process.pid); // vite.config.ts applies the manifest only with this (a hand-exported one is ignored)
} else {
  delete process.env[SELECTION_ENV];
  delete process.env[SELECTION_RUN_ENV];
}
if (process.env.QUARANTINE === "only") {
  console.error("run-vitest: a selection manifest does not combine with QUARANTINE=only");
  process.exit(2);
}
const held = quarantinedFiles(ROOT);
const expected = expectedFiles(sel, { exists: (file) => fs.existsSync(path.join(ROOT, file)), quarantined: held });
const jsonOut = value("--json");
if (sel.mode === "exact" && expected.length === 0 && !flag("--list")) {
  console.error("run-vitest: nothing to run: every test in the selection is quarantined or gone (exit 3, not a pass)");
  process.exit(3);
}
const options = { run: true, ...(jsonOut ? { reporters: ["json"], outputFile: path.resolve(ROOT, jsonOut) } : {}), passWithNoTests: sel.mode === "related" || expected.length === 0, ...(sel.mode === "related" ? { related: [...sel.tests, ...sel.related] } : {}) };

const { createVitest, startVitest } = await import("vitest/node");
const verdictLine = (verdict) => `omitted ${verdict.omitted.length}, unexpected ${verdict.unexpected.length}, duplicated ${verdict.duplicated.length}`;

if (flag("--list")) {
  if (sel.mode !== "exact") {
    console.error("run-vitest: --list needs an exact selection (related mode is decided while running)");
    process.exit(2);
  }
  const ctx = await createVitest("test", { ...options, watch: false });
  const specs = await ctx.globTestSpecifications();
  const collected = specs.map((spec) => ({ file: posix(spec.moduleId), project: spec.project.name }));
  console.log(JSON.stringify({ mode: sel.mode, expected: expected.length, collected }));
  await ctx.close();
  process.exit(0);
}

const ctx = await startVitest("test", [], options);
const ran = ctx.state.getFiles().map((file) => ({ file: posix(file.filepath), project: file.projectName ?? file.project?.name ?? "", tests: countTests(file) }));
function countTests(task) {
  return task.tasks ? task.tasks.reduce((n, child) => n + countTests(child), 0) : task.type === "test" ? 1 : 0;
}
// related mode adds the tests that import a changed source, so only the manifest's own tests are required; exact mode must match both ways.
const verdict = compareSelection(expected, ran);
const identical = sel.mode === "exact" ? isIdentical(verdict) : !verdict.omitted.length && !verdict.duplicated.length;
if (value("--report")) fs.writeFileSync(path.resolve(ROOT, value("--report")), `${JSON.stringify({ mode: sel.mode, expected, ran, verdict, identical }, null, 1)}\n`);
if (!identical) {
  console.error(`run-vitest: the files Vitest ran differ from the selection (${verdictLine(verdict)})`);
  for (const key of ["omitted", "unexpected", "duplicated"]) for (const file of verdict[key].slice(0, 20)) console.error(`  ${key}: ${file}`);
  process.exitCode = 1;
}
if (!ctx.shouldKeepServer()) await ctx.exit();

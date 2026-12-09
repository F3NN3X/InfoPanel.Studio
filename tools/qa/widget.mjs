#!/usr/bin/env node
// One widget on the Widget QA page, everything about it in one folder: every frame (each size, view and layout, and the free-size
// frame with --free) read by the report (issues, empty states, theme flags under --look, notes), a PNG of each frame, and the Copy
// for Claude text, printed and saved. The loop for working on a widget: run it, read report.md and the shots, change the widget,
// run it again. It is report.mjs with these flags set; any other report flag passes through (--look, --ws, --wdata, --spans, …).
//   npm run qa:widget -- <Id> [report flags]        (on a Vite dev server: no build, no ips-server)
//   npm run qa:widget -- <Id> --server              (on a scratch debug server instead: `npm run build` and the ips-server first)
//   --dir <dir>   where it writes (default .cache/qa/<Id>/: report.md, report.json, shots/)
// Exit: report.mjs's (0, 1 with --fail-on, 2 bad arguments or the page did not load).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const argv = process.argv.slice(2);
const id = argv[0] && !argv[0].startsWith("--") ? argv.shift() : "";
if (!id || argv.includes("--help")) {
  console.error("usage: npm run qa:widget -- <WidgetId> [--server] [--dir <dir>] [report flags: --look id/variant, --ws '{json}', --wdata Id:empty, --focus Id --free 360x228, …]\n(node tools/qa/report.mjs --help lists the report flags)");
  process.exit(id ? 0 : 2);
}

const take = (name) => {
  const at = argv.indexOf(name);
  if (at < 0) return undefined;
  const [, value] = argv.splice(at, 2);
  return value;
};
const server = argv.includes("--server");
if (server) argv.splice(argv.indexOf("--server"), 1);
const dir = path.resolve(take("--dir") ?? path.join(ROOT, ".cache", "qa", id.replace(/[^\w.-]+/g, "_")));
// the shots of the run before would read as this run's
fs.rmSync(path.join(dir, "shots"), { recursive: true, force: true });

const where = server || argv.includes("--url") ? [] : ["--vite"];
const run = spawnSync(process.execPath, [path.join(ROOT, "tools/qa/report.mjs"), "--module", id, "--all", "--md", "--shots-all", path.join(dir, "shots"), "--out", dir, ...where, ...argv], { cwd: ROOT, stdio: "inherit" });
if (run.status === 0 || run.status === 1) console.error(`\nqa:widget: ${path.relative(ROOT, dir) || dir}/ holds report.md, report.json and shots/`);
process.exit(run.status ?? 2);

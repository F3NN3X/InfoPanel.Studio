#!/usr/bin/env node
// CI check of the deterministic bundle budgets (tools/perf/budgets.json) against the build in dist/: the kiosk and
// studio entry closures' gzip bytes against their warn/fail bands, no React server renderer in the kiosk closure, and no
// debug-only globals in either. With --idle [file]: the heavy kiosk screen's idle cost from a perf run (`kioskIdleWarn`,
// report-only). Exit 1 on a breach; a warning alone exits 0. No theme pack ships with the app, so no pack is measured here:
// a pack's size cap is `packs.packCeilingBytes`, which the import holds every pack to (PACK_CEILING_BYTES, pack-validate.ts).
//   npm run build && node tools/perf/check-budgets.mjs [--idle [.cache/perf/<label>/kiosk-idle.json]]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const budgets = JSON.parse(fs.readFileSync(path.join(ROOT, "tools/perf/budgets.json"), "utf8"));

const ENTRY_BUDGETS = { kiosk: "kioskEntryGzipBytes", studio: "studioEntryGzipBytes" };

/** An entry's band `{ warn, fail }` from `b`, or null when it is not two positive integers with warn <= fail. */
export function bandOf(name, b = budgets) {
  const band = b[ENTRY_BUDGETS[name]];
  const ok = band && Number.isInteger(band.warn) && Number.isInteger(band.fail) && band.warn > 0 && band.warn <= band.fail;
  return ok ? band : null;
}

/**
 * A bundle report against the entry bands and the hard rules, as `{ warnings, breaches }` of messages. Over `warn` is a
 * warning (the check still passes); over `fail`, a malformed band, the server renderer in the kiosk or a debug-only global
 * is a breach.
 */
export function check(result, b = budgets) {
  const warnings = [];
  const out = [];
  for (const name of Object.keys(ENTRY_BUDGETS)) {
    const size = result.entries[name].jsGzip;
    const band = bandOf(name, b);
    if (!band) out.push(`${name} entry has no { warn, fail } band in budgets.json (${ENTRY_BUDGETS[name]})`);
    else if (size > band.fail) out.push(`${name} entry ${size} B gzip > fail ${band.fail}`);
    else if (size > band.warn) warnings.push(`${name} entry ${size} B gzip > warn ${band.warn} (fail at ${band.fail})`);
  }
  const { kiosk, studio } = result.entries;
  if (kiosk.serverRenderer && !b.kioskServerRendererAllowed) out.push("react-dom/server code is in the kiosk closure");
  for (const [name, e] of Object.entries({ kiosk, studio })) for (const s of e.debugSymbols ?? []) out.push(`debug-only ${s} is in the ${name} closure`);
  return { warnings, breaches: out };
}

/** The breaches of a bundle report, as messages (empty when within the fail bands). */
export const breaches = (result, b = budgets) => check(result, b).breaches;

/**
 * The built files (anywhere under `dist`) that carry a widget's source location, the `data-src="src/widgets/…:<line>"` that Widget QA's
 * dev-only transform stamps (src/qa/data/src-dev.ts): a build has none. The built JSX is `"data-src":"src/widgets/…"`.
 */
export function stampedSources(dist) {
  const stamped = /"data-src"\s*:\s*"src\/widgets\//;
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : /\.(js|mjs|html)$/.test(e.name) ? [path.join(dir, e.name)] : []));
  return fs.existsSync(dist) ? walk(dist).filter((file) => stamped.test(fs.readFileSync(file, "utf8"))).map((file) => path.relative(dist, file).replace(/\\/g, "/")) : [];
}

/** Warnings for the heavy kiosk screen's idle cost (a kiosk-idle perf result's `cases.heavy` medians) against `b.kioskIdleWarn`. Never a breach. */
export function idleWarnings(kioskIdle, b = budgets) {
  const lines = b.kioskIdleWarn ?? {};
  const heavy = kioskIdle?.cases?.heavy;
  if (!heavy) return ["the perf result has no heavy kiosk case to compare"];
  const out = [];
  const task = heavy.TaskDurationMsPerS?.median;
  const heap = heavy.jsHeapUsedMB?.median;
  if (Number.isFinite(lines.taskMsPerS) && task > lines.taskMsPerS) out.push(`heavy kiosk idles at ${task} ms/s of task time > warn ${lines.taskMsPerS}`);
  if (Number.isFinite(lines.jsHeapMB) && heap > lines.jsHeapMB) out.push(`heavy kiosk holds ${heap} MB of JS heap > warn ${lines.jsHeapMB}`);
  return out;
}

const warn = (title, w) => console.log(process.env.GITHUB_ACTIONS === "true" ? `::warning title=${title}::${w}` : `warning: ${w}`);

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const idle = process.argv.indexOf("--idle");
  if (idle !== -1) {
    // the newest kiosk-idle result unless a file is named (`.cache/perf/<label>/kiosk-idle.json`, tests/perf/measure.ts)
    const named = process.argv[idle + 1];
    const dir = path.join(ROOT, ".cache", "perf");
    const newest = () =>
      fs.existsSync(dir)
        ? fs.readdirSync(dir).map((d) => path.join(dir, d, "kiosk-idle.json")).filter((f) => fs.existsSync(f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0]
        : undefined;
    const file = named && !named.startsWith("--") ? path.resolve(named) : newest();
    if (!file) {
      console.log("no kiosk-idle perf result to read (run npm run perf:all)");
      process.exit(0);
    }
    const result = JSON.parse(fs.readFileSync(file, "utf8"));
    const heavy = result.cases?.heavy;
    console.log(`${path.relative(ROOT, file)}: heavy kiosk ${heavy?.TaskDurationMsPerS?.median} ms/s task time (warn ${budgets.kioskIdleWarn?.taskMsPerS}), ${heavy?.jsHeapUsedMB?.median} MB heap (warn ${budgets.kioskIdleWarn?.jsHeapMB})`);
    for (const w of idleWarnings(result)) warn("Kiosk idle", w);
    process.exit(0);
  }
  // Loaded here, so the tests import `breaches` without the report (Vitest can't transform it; Node runs it).
  const { report } = await import("./bundle-report.mjs");
  const result = report({ dist: path.join(ROOT, "dist") });
  const { warnings, breaches: found } = check(result);
  for (const file of stampedSources(path.join(ROOT, "dist"))) found.push(`data-src (Widget QA's dev-only source location) is in the build: ${file}`);
  const { kiosk, studio } = result.entries;
  const band = (name) => bandOf(name) ?? { warn: "?", fail: "?" };
  console.log(
    `kiosk ${kiosk.jsGzip} B gzip (warn ${band("kiosk").warn}, fail ${band("kiosk").fail}), studio ${studio.jsGzip} B gzip (warn ${band("studio").warn}, fail ${band("studio").fail}), server renderer in kiosk: ${kiosk.serverRenderer}`
  );
  // An Actions annotation puts the warning on the run's summary page without turning the job red.
  for (const w of warnings) warn("Bundle budget", w);
  for (const b of found) console.error(`over budget: ${b}`);
  process.exit(found.length ? 1 : 0);
}

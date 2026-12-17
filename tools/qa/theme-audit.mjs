#!/usr/bin/env node
// The theme audit (docs/theming.md): every widget on Widget QA (`?qa`) under every Look the app can wear, read with the page's own checks
// through Check all (`window.__qa2.checkAll`, then `findings`) and each widget's views drawn alone (`views`): the overflow probe (`issues`) and the theme check (`flags`: colours that
// are not the Look's, text outside a pack's fonts, pack decoration on chrome, and text that does not read on its ground: `contrast`). One
// scratch server (DASHBOARD_DEBUG=1, the seeded fixture data) with every theme package of a themes checkout installed (and, with
// --plugins, the widget packages of a plugins checkout: installed only; a plugin is checked under themes by the plugins repository's
// scripts/render.mjs); then per Look (the built-in ones, each installed package and each of its variants) a report. The frames are drawn
// on 110 px cells with a gap of 8 (`QA_PANEL`). Needs `npm run build` and the debug sidegrid-server.
//   node tools/qa/theme-audit.mjs --themes ../infopanel-themes [--plugins ../infopanel-plugins] [--looks a,b] [--no-variants]
//                                 [--spans 2x2,4x2] [--module a,b] [--jobs 8] [--out .cache/theme-audit] [--resume]
// The page palettes went with the old page (?qa wears Looks, not page palettes); an old --no-palettes is still taken and changes nothing.
// --resume keeps every run whose report <out> already holds (a run cut short, e.g. by a timeout, goes on where it stopped); the
// summary is always made from the reports on disk, so it covers the kept runs too.
// Writes <out>/<look>[--<variant>].json (the report) and <out>/summary.json and summary.txt: per run the frames with issues or flags,
// and the flags grouped by widget and kind across runs, and each run's frames read before they settled. Exit 1 when any run has a
// flag, an issue or a frame read before it settled.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { LOOK_IDS } from "../../src/looks/ids.ts";
import { eachView, flagOf, issueOf, listedWidgets, openQaPage, QA_PANEL, qaReady, qaUrl, startQa, viewKey } from "./qa-page.mjs";

const argv = process.argv.slice(2);
const opt = (k) => {
  const i = argv.indexOf(`--${k}`);
  return i < 0 ? undefined : argv[i + 1];
};
const has = (k) => argv.includes(`--${k}`);
const themesDir = opt("themes") && path.resolve(opt("themes"));
const pluginsDir = opt("plugins") && path.resolve(opt("plugins"));
const out = path.resolve(opt("out") ?? ".cache/theme-audit");
fs.mkdirSync(out, { recursive: true });
const extra = { panel: QA_PANEL, ...(opt("spans") ? { spans: opt("spans") } : {}), ...(opt("module") ? { module: opt("module") } : {}) };

const qa = await startQa({});
const WRITE = { "Content-Type": "application/json", "X-Dashboard-Package": "1" };
const install = async (folder) => {
  const r = await fetch(`${qa.base}/api/packages/unpacked`, { method: "POST", headers: WRITE, body: JSON.stringify({ path: folder }) });
  if (!r.ok) throw new Error(`install ${folder}: ${r.status} ${await r.text()}`);
  return (await r.json()).id;
};
const packages = [];
if (themesDir) for (const name of fs.readdirSync(path.join(themesDir, "themes")).sort()) packages.push(await install(path.join(themesDir, "themes", name)));
if (pluginsDir) for (const name of fs.readdirSync(path.join(pluginsDir, "plugins")).sort()) if (fs.existsSync(path.join(pluginsDir, "plugins", name, "widget.json"))) await install(path.join(pluginsDir, "plugins", name));

const looks = opt("looks") ? opt("looks").split(",") : [...LOOK_IDS, ...packages];
const browser = await chromium.launch({ headless: true });
const runs = [];
const summary = { looks: looks.length, runs: [] };
try {
  const file = (label) => path.join(out, `${label.replace(/[^\w.-]+/g, "_")}.json`);
  const record = (label, report, settled) => {
    const frames = report.frames ?? [];
    const flagged = frames.filter((f) => (f.flags?.length ?? 0) > 0 || (f.issues?.length ?? 0) > 0);
    const run = { label, settled, frames: report.summary?.frames ?? frames.length, flagged: flagged.length, issues: flagged.reduce((n, f) => n + (f.issues?.length ?? 0), 0), flags: flagged.reduce((n, f) => n + (f.flags?.length ?? 0), 0), unsettled: report.unsettled ?? [], list: flagged };
    runs.push(run);
    console.log(`${label}: ${run.flagged} frame(s) with ${run.issues} issue(s), ${run.flags} flag(s)${report.unsettled?.length ? `, ${report.unsettled.length} read before settled` : ""}${settled ? "" : " (did not settle)"}`);
  };
  // a Look's variants, from a page with one small widget: the Variant picker's (a kept run's report may predate `audit.variants`)
  const variantsOf = async (look) => {
    const page = await openQaPage(browser, { base: qa.base, viewport: { width: 800, height: 600 }, clock: "2026-01-15T12:00:00Z", stubImages: true });
    await page.goto(qaUrl(qa.base, { look, w: "Clock", panel: QA_PANEL }), { timeout: 120_000 });
    await page.waitForFunction(() => window.__qa2);
    // a package's Look names its variants once the package has registered, after the page loads: wait for them (a Look with none
    // waits out the 20 s)
    const picker = page.locator('select[aria-label="Variant"] option:not([value=""])');
    await picker.first().waitFor({ state: "attached", timeout: 20_000 }).catch(() => {});
    const variants = await picker.evaluateAll((options) => options.map((o) => o.value));
    await page.close();
    return variants;
  };
  /** Check all's findings as the old report's frames: each frame with an issue or a flag, by its name (`CpuMonitor 2x2`). */
  const reportOf = (summary, total, found) => {
    const byFrame = new Map();
    for (const f of found.filter((x) => x.kind === "overflow" || x.kind === "bleed" || x.kind === "flag")) {
      const frame = byFrame.get(f.frameKey) ?? { frame: f.frameKey.replace("@", " "), module: f.widget, key: f.frameKey.slice(f.frameKey.indexOf("@") + 1), issues: [], flags: [] };
      if (f.kind === "flag") frame.flags.push(flagOf(f));
      else frame.issues.push(issueOf(f));
      byFrame.set(f.frameKey, frame);
    }
    // a frame read before it settled is info beside them, not a flag: listed by name with why
    const unsettled = found.filter((x) => x.kind === "unsettled").map((x) => `${x.frameKey.replace("@", " ")}: ${x.detail}`);
    return { summary: { frames: total, ...summary }, frames: [...byFrame.values()], ...(unsettled.length ? { unsettled } : {}) };
  };
  const read = async (label, params) => {
    if (has("resume") && fs.existsSync(file(label))) {
      const report = JSON.parse(fs.readFileSync(file(label), "utf8"));
      record(label, report, report.audit?.settled ?? true);
      if (!params.look || params.variant) return [];
      return (report.audit?.variants ?? (await variantsOf(params.look))).filter(Boolean);
    }
    const page = await openQaPage(browser, { base: qa.base, viewport: { width: 1800, height: 1000 }, clock: "2026-01-15T12:00:00Z", stubImages: true });
    const t0 = Date.now();
    const log = (what) => process.env.AUDIT_DEBUG && console.log(`  ${label}: ${what} +${Math.round((Date.now() - t0) / 1000)} s`);
    await page.goto(qaUrl(qa.base, { ...params, ...extra }), { timeout: 120_000 });
    log("loaded");
    const loaded = await qaReady(page, { timeout: 180_000 });
    const summary = await page.evaluate(() => window.__qa2.checkAll());
    const { state, total } = await page.evaluate(() => window.__qa2.progress());
    let settled = loaded && state === "done";
    log(`checked (settled ${settled})`);
    const found = await page.evaluate(() => window.__qa2.findings());
    const variants = params.look && !params.variant ? await page.locator('select[aria-label="Variant"] option:not([value=""])').evaluateAll((options) => options.map((o) => o.value)) : [];
    // each widget's views, a page each (Check all draws spans): their findings keyed `<widget>@view:<id>`
    let views = 0;
    for (const widget of await listedWidgets(page))
      await eachView(page, qa.base, { ...params, ...extra }, widget, async (view, ok) => {
        settled &&= ok;
        views++;
        const keys = new Set((await page.evaluate(() => window.__qa2.frames())).map((f) => f.key));
        found.push(...(await page.evaluate(() => window.__qa2.findings())).filter((f) => keys.has(f.frameKey)).map((f) => ({ ...f, frameKey: viewKey(f.frameKey, view) })));
      });
    log(`views read (${views})`);
    const report = reportOf(summary, total + views, found);
    log("reported");
    await page.close();
    fs.writeFileSync(file(label), JSON.stringify({ ...report, audit: { settled, variants } }, null, 1));
    record(label, report, settled);
    return (variants ?? []).filter(Boolean);
  };
  // a queue of runs, `--jobs` at a time (default 8): each Look's variants join it once the Look has loaded and named them
  const queue = looks.map((look) => ({ label: look, params: { look }, variants: !has("no-variants") }));
  const jobs = Number(opt("jobs")) || 8;
  await Promise.all(
    Array.from({ length: jobs }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const variants = await read(next.label, next.params).catch((e) => {
          console.log(`${next.label}: FAILED ${String(e).slice(0, 200)}`);
          runs.push({ label: next.label, settled: false, failed: String(e).slice(0, 300), frames: 0, flagged: 1, issues: 0, flags: 0, list: [] });
          return [];
        });
        if (next.variants) for (const v of variants) queue.push({ label: `${next.params.look}--${v}`, params: { look: next.params.look, variant: v }, variants: false });
      }
    }),
  );
} finally {
  await browser.close();
  await qa.stop?.();
}

// the flags across runs, by widget and kind, worst first
const byWidget = new Map();
for (const r of runs)
  for (const f of r.list)
    for (const flag of [...(f.flags ?? []), ...(f.issues ?? []).map((i) => ({ kind: `issue:${i.kind ?? "overflow"}`, at: i.selector ?? "", value: "" }))]) {
      const widget = f.module || String(f.frame ?? "");
      const key = `${widget}|${flag.kind}`;
      const e = byWidget.get(key) ?? { widget, kind: flag.kind, count: 0, runs: new Set(), samples: new Set() };
      e.count++;
      e.runs.add(r.label);
      if (e.samples.size < 4) e.samples.add(`${f.frame ?? f.key}: ${flag.prop ?? ""} ${flag.value ?? ""} at ${flag.at ?? ""}`.trim());
      byWidget.set(key, e);
    }
const grouped = [...byWidget.values()].sort((a, b) => b.runs.size - a.runs.size || b.count - a.count).map((e) => ({ ...e, runs: [...e.runs], samples: [...e.samples] }));
summary.runs = runs.map(({ list: _l, ...r }) => r);
summary.byWidget = grouped;
fs.writeFileSync(path.join(out, "summary.json"), JSON.stringify(summary, null, 1));
const text = [
  `${runs.length} runs, ${runs.filter((r) => r.flagged).length} with findings, ${runs.filter((r) => r.unsettled?.length).length} with frames read before they settled`,
  // a run read in a fallback face's metrics or mid-motion is not clean: its frames by name, so it can be run again
  ...runs.filter((r) => r.unsettled?.length).map((r) => `${r.label} read before settled: ${r.unsettled.length}\n    ${r.unsettled.slice(0, 6).join("\n    ")}`),
  ...grouped.map((e) => `${e.widget} ${e.kind}: ${e.count} in ${e.runs.length} run(s) [${e.runs.slice(0, 6).join(", ")}${e.runs.length > 6 ? ", …" : ""}]\n    ${e.samples.join("\n    ")}`),
].join("\n");
fs.writeFileSync(path.join(out, "summary.txt"), `${text}\n`);
console.log(`wrote ${out}/summary.txt`);
process.exitCode = runs.some((r) => r.flagged || r.unsettled?.length) ? 1 : 0;

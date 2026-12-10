#!/usr/bin/env node
// The overflow runner: drives the Widget QA page (`?widget-qa`, a scratch server on seeded demo data with
// DASHBOARD_DEBUG=1) at 1x1, 2x2, 4x2 and 4x4, mounts every widget (`window.__qaMountAll`), reads the probe
// (`window.__qaOverflow`, src/widgets/widget-qa/probe.ts) and records, per widget and span, the card and body rects,
// the descendant count, the text and the issues. Two runs diff (diffRuns): a new issue, or any other change at a span
// that is not roomy (4x4 is), fails. Needs `npm run build` and the debug ips-server first (the `overflow` check does both).
//   node tools/qa/overflow.mjs                          run and print the issue count, exit 0
//   node tools/qa/overflow.mjs --save <file>            also write the run to <file> (how a baseline is refreshed)
//   node tools/qa/overflow.mjs --baseline <file>        diff against <file>; exit 1 on a failing change
//   --module a,b   only those widgets (ids, legacy ones too)      --spans 1x1,2x2   other spans
//   --same-boxes a,b   also run with each surface (`surface=a`) and fail where a card or body rect differs from the default
//                      run: a theme's card paints but never moves or resizes anything (G2)
// No theme pack ships with the app, so this runs under Classic only: the per-pack runs (--looks, and their markup baseline) went with
// the built-in packs.
// Known limit: the probe walks elements, so it cannot see pseudo-elements (::before, ::after); a widget that draws
// part of its content there is only checked through its element box.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import { diffRuns } from "./overflow-diff.mjs";
import { mountAll, openQaPage, startQa } from "./qa-page.mjs";

const VALUED = new Set(["--save", "--baseline", "--module", "--spans", "--same-boxes"]);
const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if (!VALUED.has(argv[i]) || !argv[i + 1]) {
    console.error(`overflow: unknown or incomplete argument: ${argv[i]}\nusage: node tools/qa/overflow.mjs [--save file] [--baseline file] [--module a,b] [--spans 1x1,2x2,4x2,4x4] [--same-boxes surface,surface]`);
    process.exit(2);
  }
  args[argv[i].slice(2)] = argv[++i];
}
const spans = args.spans ?? "1x1,2x2,4x2,4x4";

/** Runs in the page: one record per widget frame, keyed `<module>@<span>`. */
async function collect() {
  // A pack's motion is on the clock of the page: its boot staggers the cards in for over a second, and a glitch, a scramble, a
  // flicker, a sweep, a tear or a list row's slide runs now and then. A frame read mid-run carries the run (its attribute, its
  // timing, its shift), so the read waits for a frame where none is going (motion-runtime.ts, motion-list.ts), 10 s at most.
  const RUNNING = "[data-mo-boot], [data-mo-boot-line], [data-mo-glitch], [data-mo-on], [data-mo-mark], [data-mo-flicker], [data-mo-sweep], [data-mo-torn], [data-mo-row-in], [data-mo-row-move], [data-mo-row-hi]";
  for (const until = performance.now() + 10_000; document.querySelector(RUNNING) && performance.now() < until; ) await new Promise((r) => requestAnimationFrame(r));
  const report = window.__qaOverflow();
  // the page's widget frames, then a screen's zones: the order `__qaOverflow` reports them in
  const figs = [...document.querySelectorAll("figure[data-qa-module]"), ...document.querySelectorAll("figure[data-qa-zone]")];
  const round = (v) => Math.round(v * 100) / 100;
  const frames = {};
  report.forEach((r, i) => {
    const box = figs[i].querySelector("[data-qa-box]");
    const rect = (el) => {
      if (!el) return null;
      const a = el.getBoundingClientRect();
      const o = box.getBoundingClientRect();
      return [a.left - o.left, a.top - o.top, a.width, a.height].map(round);
    };
    const card = box.querySelector("[data-wp-tier]");
    frames[`${r.module}@${r.span}`] = {
      span: r.span,
      issues: r.issues.map((x) => `${x.kind}|${x.selector}|${x.dx}|${x.dy}`),
      card: rect(card),
      body: rect(box.querySelector("[data-wp-body]")),
      n: box.querySelectorAll("*").length,
      text: box.textContent.replace(/\s+/g, " ").trim(),
      view: card?.getAttribute("data-wp-view") ?? null,
    };
  });
  return frames;
}

const scratch = await startQa();
const browser = await chromium.launch({ headless: true });
let frames;
const withSurface = {};
try {
  // A fixed clock and zone, and off-site images answered here: the text is the same on every run and machine.
  const newQaPage = () => openQaPage(browser, { base: scratch.base, viewport: { width: 1800, height: 1000 }, clock: "2026-01-15T12:00:00Z", stubImages: true });
  const module = args.module ? `&module=${args.module}` : "";
  const run = async (page, surface) => {
    await page.goto(`${scratch.base}/?widget-qa${module}&spans=${spans}&eager=1${surface ? `&surface=${surface}` : ""}`);
    // A page that never settled would be read half-built (ledger L50): fail rather than diff it.
    if (!(await mountAll(page, { needs: ["__qaMountAll", "__qaOverflow"], timeout: 30_000 }))) throw new Error(`overflow: the Widget QA page did not settle${surface ? ` (surface ${surface})` : ""}`);
    // A name the page does not know falls back to the default card, which would pass for the right one.
    if (surface && !(await page.evaluate((name) => !!document.querySelector(`[data-wp-tier][data-mat="${name}"]`), surface))) throw new Error(`overflow: no card drew the surface ${surface}`);
    const found = await page.evaluate(collect);
    return found;
  };
  // Each run is its own page load with the same fixed clock, so they go side by side: a page per eight cores, up to
  // four (one on a 4 vCPU CI runner, where they ran one after another before).
  const surfaces = (args["same-boxes"] ?? "").split(",").filter(Boolean);
  const done = new Map();
  const jobs = [
    async (page) => { frames = await run(page); },
    ...surfaces.map((surface) => async (page) => done.set(`surface:${surface}`, await run(page, surface))),
  ];
  const lanes = Math.min(jobs.length, 4, Math.max(1, Math.floor(os.availableParallelism() / 8)));
  let next = 0;
  await Promise.all(Array.from({ length: lanes }, async () => {
    const page = await newQaPage();
    while (next < jobs.length) await jobs[next++](page);
  }));
  // In the order asked for, whichever finished first: the reports keep their order.
  for (const surface of surfaces) withSurface[surface] = done.get(`surface:${surface}`);
} finally {
  await browser.close();
  scratch.stop();
}

const issueCount = Object.values(frames).reduce((n, f) => n + f.issues.length, 0);
console.log(`overflow: ${Object.keys(frames).length} frames, ${issueCount} issues`);
if (args.save) {
  fs.mkdirSync(path.dirname(path.resolve(args.save)), { recursive: true });
  fs.writeFileSync(args.save, `${JSON.stringify({ version: 1, spans, frames }, null, 1)}\n`);
  console.log(`overflow: saved ${args.save}`);
}
if (args.baseline) {
  const base = JSON.parse(fs.readFileSync(args.baseline, "utf8"));
  // A partial run (--module) compares only the frames it made.
  const scoped = args.module ? Object.fromEntries(Object.entries(base.frames).filter(([k]) => k in frames)) : base.frames;
  const d = diffRuns(scoped, frames);
  const show = (title, list) => list.length && console.log(`${title} (${list.length}):\n${list.slice(0, 40).map((x) => `  ${x.slice(0, 240)}`).join("\n")}`);
  show("new issues", d.newIssues);
  show("issues gone", d.goneIssues);
  show("changed", d.changes);
  for (const x of d.details.slice(0, 40)) console.log(`  ${x}`);
  show("missing frames", d.missing);
  show("added frames", d.added);
  if (d.failing.length) {
    console.error(`overflow: ${d.failing.length} failing change(s) against ${args.baseline}; if they are intended, refresh it with --save`);
    process.exit(1);
  }
  console.log(`overflow: matches ${args.baseline}`);
}

if (args["same-boxes"]) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  let moved = 0;
  for (const [surface, run] of Object.entries(withSurface)) {
    const bad = Object.entries(frames).filter(([key, f]) => !same(f.card, run[key]?.card) || !same(f.body, run[key]?.body));
    moved += bad.length;
    console.log(`overflow: ${surface}: ${Object.keys(run).length} frames, ${bad.length} with a card or body rect that differs from the default`);
    for (const [key, f] of bad.slice(0, 20)) console.error(`  ${key}: card ${JSON.stringify(f.card)} -> ${JSON.stringify(run[key]?.card)}, body ${JSON.stringify(f.body)} -> ${JSON.stringify(run[key]?.body)}`);
  }
  if (moved) process.exit(1);
}

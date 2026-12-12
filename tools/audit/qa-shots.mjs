#!/usr/bin/env node
// Screenshots of Widget QA (`?qa`), one PNG per widget and span, per skin, for comparing a redesign before and after. Report-only: it
// never gates. Runs on a scratch server (DASHBOARD_DEBUG=1, fixture data) and serves dist/, so run `npm run build` first. The frames are
// drawn on 110 px cells with a gap of 8 (`QA_PANEL`), each widget on the stage in turn.
//   npm run qa:shots -- [--label before] [--skins default,cyber|all] [--spans 2x2,4x4] [--module CpuMonitor,Clock] [--data stress] [--frames-only]
// Writes .cache/qa-shots/<label>/<skin>/<module>_<span>.png and <module>_view-<id>.png (each view drawn alone, `__qa2.views`; label:
// the short commit); a skin is the Look every card wears (`settings=`
// `{"lookId": <skin>}`), and `all` is every Look the page's picker offers. Each shot is the whole figure (its caption too); --frames-only
// crops it to the frame's box (`[data-qa2-box]`), so a change to the page's captions leaves the shots alike: the check that a redesign
// of the page draws its frames as before.
//   npm run qa:shots -- --pages [all|screens,edit,…] [--label before]
// Writes .cache/qa-shots/<label>/pages/<page>.png: the Studio views, browser Settings pages and ?ui-preview (qa-shots-pages.mjs).
//   npm run qa:shots -- --compare before after
// Writes .cache/qa-shots/compare-<before>-<after>.html: each shot of both runs side by side, the changed ones first.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import { startScratch } from "../perf/scratch.mjs";
import { eachView, listedWidgets, QA_PANEL, qaReady, qaUrl, showWidget } from "../qa/qa-page.mjs";
import { compareRuns } from "./qa-shots-compare.mjs";
import { shootPages } from "./qa-shots-pages.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const { values: opts, positionals } = parseArgs({
  options: {
    label: { type: "string" },
    skins: { type: "string", default: "default" },
    spans: { type: "string", default: "2x2,4x4" },
    module: { type: "string", default: "" },
    data: { type: "string", default: "fixtures" },
    compare: { type: "boolean", default: false },
    "frames-only": { type: "boolean", default: false },
    pages: { type: "string" },
  },
  allowPositionals: true,
});
const SHOTS = path.join(ROOT, ".cache/qa-shots");

if (opts.compare) {
  const [before, after] = positionals;
  if (!before || !after) {
    console.error("qa-shots: --compare needs two labels, e.g. --compare before after");
    process.exit(2);
  }
  for (const label of [before, after])
    if (!fs.existsSync(path.join(SHOTS, label))) {
      console.error(`qa-shots: no run labelled ${label} in .cache/qa-shots/`);
      process.exit(2);
    }
  const { file, changed, total } = compareRuns(SHOTS, before, after);
  console.log(`qa-shots: ${changed} of ${total} shots differ; ${path.relative(ROOT, file)}`);
  process.exit(0);
}

if (!fs.existsSync(path.join(process.env.DASHBOARD_DIST ?? path.join(ROOT, "dist"), "index.html"))) {
  console.error("qa-shots: no built page in dist/; run `npm run build` first.");
  process.exit(2);
}
const label = opts.label ?? execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
const outDir = path.join(SHOTS, label);
const fileSafe = (s) => s.replace(/[^\w.-]+/g, "-");

const qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
const browser = await chromium.launch();
if (opts.pages !== undefined) {
  try {
    const only = opts.pages === "all" || opts.pages === "" ? [] : opts.pages.split(",").map((s) => s.trim());
    const count = await shootPages(browser, qa.base, path.join(outDir, "pages"), only);
    console.log(`qa-shots: ${count} page PNGs in ${path.relative(ROOT, path.join(outDir, "pages"))}`);
  } finally {
    await browser.close();
    qa.stop();
  }
  process.exit(0);
}
try {
  // Reduced motion stops the ticker-driven motion (pulse dots, marquees) that animations: "disabled" cannot reach.
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 }, reducedMotion: "reduce" });
  // One fixed time for every run, so clocks, countdowns and "x min ago" draw the same and --compare shows real changes.
  await page.clock.setFixedTime(new Date("2026-06-01T12:00:00"));
  const paramsOf = (skin) => ({ panel: QA_PANEL, spans: opts.spans, ...(skin !== "default" && { settings: JSON.stringify({ lookId: skin }) }), ...(opts.module && { module: opts.module }), ...(opts.data !== "fixtures" && { data: opts.data }) });
  const load = async (skin) => {
    await page.goto(qaUrl(qa.base, paramsOf(skin)));
    await qaReady(page);
  };
  const shoot = async (fig, file) => {
    const target = opts["frames-only"] ? fig.locator("[data-qa2-box]").first() : fig;
    await target.screenshot({ path: file, animations: "disabled" });
  };

  await load("default");
  // "all" reads the Looks the page's picker offers, so new ones are covered without touching this script.
  const skins =
    opts.skins === "all"
      ? ["default", ...(await page.locator('select[aria-label="Look"] option:not([value=""])').evaluateAll((options) => options.map((o) => o.value)))]
      : opts.skins.split(",").map((s) => s.trim()).filter(Boolean);

  let count = 0;
  for (const skin of skins) {
    // the first skin is drawn already; any other (or default again, after the views) loads
    if (skin !== skins[0] || skin !== "default") await load(skin);
    const dir = path.join(outDir, fileSafe(skin));
    const widgets = await listedWidgets(page);
    for (const widget of widgets) {
      await showWidget(page, widget);
      // The issue marks land as each frame is checked; give the last ones time to draw.
      await page.waitForTimeout(500);
      // Placeholders below a widget's minimum have no box, so they are skipped.
      for (const fig of await page.locator("figure[data-qa2-frame]:has([data-qa2-box])").all()) {
        await shoot(fig, path.join(dir, `${fileSafe(((await fig.getAttribute("data-qa2-frame")) ?? "").replace("@", "_"))}.png`));
        count++;
      }
    }
    // each widget's views, a page each
    for (const widget of widgets)
      await eachView(page, qa.base, paramsOf(skin), widget, async (view) => {
        await page.waitForTimeout(500);
        await shoot(page.locator("figure[data-qa2-frame]:has([data-qa2-box])").first(), path.join(dir, `${fileSafe(`${widget}_view-${view.id}`)}.png`));
        count++;
      });
    console.log(`qa-shots: ${skin} done`);
  }
  console.log(`qa-shots: ${count} PNGs in ${path.relative(ROOT, outDir)}`);
} finally {
  await browser.close();
  qa.stop();
}

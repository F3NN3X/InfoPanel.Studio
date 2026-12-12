#!/usr/bin/env node
// Screenshots of every widget kind on a material: one PNG per widget (per span with several --spans) under <outdir>/<surface>/ (the Look System P6 record;
// tools/qa/p6-sheet.py joins them into a sheet), each drawn on Widget QA (`?qa`) on 110 px cells with a gap of 8.
//   node tools/qa/p6-shots.mjs <outdir> <surface>[,<surface>...] [--spans 2x2] [--widgets A,B]
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { listedWidgets, QA_PANEL, qaReady, qaUrl, showWidget, startQa } from "./qa-page.mjs";

const [outDir, surfaces = "matte-light"] = process.argv.slice(2);
const flag = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const spans = flag("spans", "2x2");
const only = flag("widgets", "");
fs.mkdirSync(outDir, { recursive: true });
const scratch = await startQa();
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1800, height: 1000 }, timezoneId: "UTC", locale: "en-US" });
  await page.clock.setFixedTime(new Date("2026-01-15T12:00:00Z"));
  for (const surface of surfaces.split(",")) {
    await page.goto(qaUrl(scratch.base, { panel: QA_PANEL, spans, surface, ...(only ? { module: only } : {}) }));
    await qaReady(page);
    const dir = path.join(outDir, surface);
    fs.mkdirSync(dir, { recursive: true });
    const widgets = await listedWidgets(page);
    for (const name of widgets) {
      await showWidget(page, name);
      // one shot per span (`<widget>_<span>.png`; one span: `<widget>.png`, as before)
      const boxes = await page.locator("[data-qa2-box]").all();
      for (const box of boxes) {
        const span = (await box.getAttribute("data-qa2-box"))?.split("@")[1] ?? "";
        await box.screenshot({ path: path.join(dir, boxes.length > 1 ? `${name}_${span}.png` : `${name}.png`) });
      }
    }
    console.log(`p6-shots: ${widgets.length} widgets in ${dir}`);
  }
} finally {
  await browser.close();
  scratch.stop();
}

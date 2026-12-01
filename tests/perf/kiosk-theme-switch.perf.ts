import fs from "node:fs";
import path from "node:path";
import { installSamplePack, manifest, test } from "../e2e/fixtures";
import { summarize, writeResult, type Sample } from "./measure";

// The cost of switching a screen's Look on a kiosk-sized page (docs/theming.md, "Speed"): the heavy screen at 1920x550 with the CPU
// slowed 4x (a kiosk's low-power PC), its Look switched between a light pack (Anime) and a dark one (Cyberspec) through the config, as
// a pick in the studio reaches a kiosk. Per switch: the time from the write until every card wears the new Look and a frame is drawn,
// and the main thread's style, layout, script and task time in that span (CDP Performance metrics). Report-only, like the other perf specs:
// compare two builds with DASHBOARD_DIST (tools/perf/compare.mjs).
const PACKS = ["f3nn3x-anime", "cyberspec"] as const;
const SWITCHES = Number(process.env.PERF_SWITCHES) || 8;
const THROTTLE = Number(process.env.PERF_CPU_THROTTLE) || 4;
const METRICS = ["RecalcStyleDuration", "LayoutDuration", "ScriptDuration", "TaskDuration", "RecalcStyleCount", "LayoutCount"] as const;

test("kiosk-theme-switch", async ({ browser, scratch }, info) => {
  test.setTimeout(10 * 60_000);
  const viewport = info.project.use.viewport ?? { width: 1920, height: 550 };
  for (const id of PACKS) await installSamplePack(scratch.base, id);
  const file = path.join(scratch.dataDir, "config.json");
  const wear = async (lookId: string) => {
    const stored = JSON.parse(fs.readFileSync(file, "utf8"));
    stored.profiles = stored.profiles.map((p: { widgetTheme?: { values?: object } }) => ({ ...p, widgetTheme: { ...p.widgetTheme, values: { ...p.widgetTheme?.values, lookId } } }));
    const r = await fetch(`${scratch.base}/api/config`, { method: "POST", headers: { "Content-Type": "application/json", "x-dashboard-config": "1" }, body: JSON.stringify(stored) });
    if (!r.ok) throw new Error(`the config was refused: ${r.status}`);
  };
  await wear(PACKS[0]);

  const page = await browser.newPage({ viewport });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  await page.goto(`${scratch.base}/?kiosk=1&profile=${manifest.profiles.heavy}`);
  await page.locator(`[data-part="card"][data-look="${PACKS[0]}"]`).first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(3000);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: THROTTLE });

  const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  const samples: Sample[] = [];
  for (let i = 1; i <= SWITCHES; i++) {
    const to = PACKS[i % PACKS.length];
    const before = await metrics();
    const start = Date.now();
    await wear(to);
    // every card wears the new Look, and a frame has been drawn with it
    await page.waitForFunction((id) => {
      const cards = [...document.querySelectorAll('[data-part="card"]')];
      return cards.length > 0 && cards.every((c) => !c.hasAttribute("data-look") || c.getAttribute("data-look") === id);
    }, to, { timeout: 60_000, polling: 16 });
    await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
    const wall = Date.now() - start;
    const after = await metrics();
    samples.push({ switchMs: wall, ...Object.fromEntries(METRICS.map((k) => [k.endsWith("Count") ? k : `${k}Ms`, k.endsWith("Count") ? after[k] - before[k] : (after[k] - before[k]) * 1000])) });
    // let the page settle before the next switch, so each one is measured alone
    await page.waitForTimeout(1500);
  }
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  const cards = await page.locator('[data-part="card"]').count();
  await page.close();
  const out = writeResult("kiosk-theme-switch", { viewport, cpuThrottle: THROTTLE, switches: SWITCHES, cards, cases: { "heavy-switch": summarize(samples) } });
  console.log(`kiosk-theme-switch: ${out}`);
});

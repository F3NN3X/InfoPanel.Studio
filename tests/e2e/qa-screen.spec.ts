import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { startScratch, type Scratch } from "../../tools/perf/scratch.mjs";
import { expect, qaReady, settledFindings, test } from "./fixtures";

// Widget QA's Screen canvas (`?qa&canvas=screen`, src/qa/page/ScreenCanvas.tsx): MyDefault drawn as the kiosk draws it on a Panel, a
// frame per zone, the checks run on each zone, a widget package a placeholder on fixture data. Ported from the old page's screen view
// (its screen spec); its zone note is qa-notes.spec.ts's, and its refused grid qa-page.spec.ts's.

// Known results on fixture data (find today's with `node tools/qa/report.mjs --vite --screen my-default --page N --panel <panel>`):
// zone placement id -> why its finding is expected. A zone with an issue, bleed or theme flag that is not here fails the test.
const KNOWN: Record<string, string> = {
  // the track row is cut by its card (clipped 36x7 px at 475x87): a real widget clip, not fixed here
  "NowPlaying-mv6n6z2q-368": "NowPlaying clips its track row at 475x87",
};
/** MyDefault's own Panel: 1920x550, 12x12, gap and padding 4. */
const MY_DEFAULT = "1920x550/12x12/4,4";

// The page is served in debug mode only, so this runs on its own scratch server with DASHBOARD_DEBUG=1.
let qa: Scratch;
test.beforeAll(async () => {
  qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
});
test.afterAll(() => qa.stop());
test.use({ viewport: { width: 1920, height: 1080 } });

interface Placed {
  module: string;
  visible?: boolean;
}
const profile = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "../../src/widgets/__fixtures__/screens/my-default.json"), "utf8")).profile as { pages: { placements: Placed[] }[] };
const visible = (page: number) => profile.pages[page - 1].placements.filter((p) => p.visible !== false);

const open = async (page: Page, query: string) => {
  await page.goto(`${qa.base}/?qa&data=fixtures&canvas=screen&layout=my-default&${query}`);
  await qaReady(page);
};

/** Every zone drawn: a widget zone has its kiosk frame, a package zone its placeholder; all of them checked (`qaReady`). */
async function zonesSettled(page: Page, count: number) {
  await expect(page.locator("[data-qa-zone]")).toHaveCount(count);
  await expect(page.locator("figure[data-qa-zone] > [data-zone-id], [data-qa2-placeholder]")).toHaveCount(count);
  await qaReady(page);
}

/**
 * The zones with an issue, a bleed or a theme flag the page found, apart from the known ones, and any read before it settled (once more
 * after a fresh load, `settledFindings`): its probe read a fallback face or a frame mid-motion, so it passes nothing.
 */
async function unexpected(page: Page) {
  const found = (await settledFindings(page)).filter((f) => f.kind === "overflow" || f.kind === "bleed" || f.kind === "flag" || f.kind === "unsettled");
  return found.filter((f) => f.kind === "unsettled" || !(f.frameKey.slice(f.frameKey.indexOf("@zone:") + 6) in KNOWN)).map((f) => `${f.frameKey}: ${f.kind} ${f.title}`);
}

// the page at its own px: the stage zooms it (Screen opens fitted), which a transform leaves out of the layout size
const gridSize = (page: Page) => page.locator("[data-qa-screen-grid]").evaluate((el) => [(el as HTMLElement).offsetWidth, (el as HTMLElement).offsetHeight]);

for (const n of [1, 2, 3]) {
  test(`MyDefault page ${n} at its own size: 1920x550, every visible placement a zone, nothing but the known issues`, async ({ page }) => {
    test.setTimeout(90_000);
    await open(page, `page=${n}&panel=${MY_DEFAULT}`);
    expect((await page.evaluate(() => window.__qa2!.state())).page).toBe(n);
    expect(await gridSize(page)).toEqual([1920, 550]);
    await zonesSettled(page, visible(n).length);
    await expect.poll(() => unexpected(page), { timeout: 15_000 }).toEqual([]);
    if (n === 2) {
      const fps = page.locator('figure[data-qa-zone][data-qa-widget="FpsMonitor"]');
      await expect(fps).toHaveCount(2);
      const ids = await fps.evaluateAll((els) => els.map((el) => el.getAttribute("data-qa-zone")));
      expect(new Set(ids).size).toBe(2);
    }
  });
}

// another size with the layout's own grid and spacing (the old page's `size=`)
for (const size of ["1024x600", "600x1024"]) {
  test(`a Panel of ${size}: the grid is that size, every zone mounts, nothing but the known issues`, async ({ page }) => {
    test.setTimeout(90_000);
    await open(page, `page=1&panel=${size}/12x12/4,4`);
    expect(await gridSize(page)).toEqual(size.split("x").map(Number));
    await zonesSettled(page, visible(1).length);
    await expect.poll(() => unexpected(page), { timeout: 15_000 }).toEqual([]);
  });
}

test("a 16x12 grid: MyDefault page 1 builds and every zone mounts", async ({ page }) => {
  test.setTimeout(90_000);
  await open(page, "page=1&panel=1920x550/16x12/4,4");
  await expect(page.locator("[data-qa2-refused]")).toHaveCount(0);
  await zonesSettled(page, visible(1).length);
});

test("a package page: its zones are placeholders on fixture data", async ({ page }) => {
  test.setTimeout(60_000);
  await open(page, `page=5&panel=${MY_DEFAULT}`);
  await expect(page.locator("[data-qa-zone]")).toHaveCount(visible(5).length);
  const packages = page.locator("[data-qa-zone][data-qa2-placeholder]");
  await expect(packages).toHaveCount(visible(5).filter((p) => p.module.startsWith("plugin.")).length);
  await expect(packages.first()).toHaveAttribute("data-qa-widget", /^plugin\./);
});

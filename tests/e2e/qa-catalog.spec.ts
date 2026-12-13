import { startScratch, type Scratch } from "../../tools/perf/scratch.mjs";
import { eachView, eachWidget, expect, installSamplePack, QA_PANEL, qaReady, test } from "./fixtures";

// Widget QA (`?qa`) as the reference page for every widget, ported from the old page's specs (its parity, adoption and list specs):
// every widget draws content on fixture data, the theme check reads the mixers and a hidden ring label as a person would, and the list
// stays the page's own chrome under a worn Look.

// The page is served in debug mode only, so this runs on its own scratch server with DASHBOARD_DEBUG=1.
let qa: Scratch;
test.beforeAll(async () => {
  qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
  // no pack ships with the app: the Cyberspec sample (tests/fixtures/packs/sample) is a user pack of this server
  await installSamplePack(qa.base, "cyberspec");
});
test.afterAll(() => qa.stop());
test.use({ viewport: { width: 1800, height: 1100 } });

const WORN = "look=cyberspec&variant=crimson";
type Report = { frame: string; flags: { kind: string; prop: string; value: string; at: string }[] }[];
const report = (page: import("@playwright/test").Page, only = ""): Promise<Report> => page.evaluate((o) => window.__qa2!.adoption(o).report, only);
const flagsOf = (r: Report, frame: (name: string) => boolean) => r.filter((x) => frame(x.frame)).flatMap((x) => x.flags.map((f) => `${x.frame}: ${f.kind} ${f.prop} ${f.value} at ${f.at}`));

// Every widget draws content from the fixture data (and the demo streams and settings): a frame with nothing in it, or an empty state
// (`Empty`, marked `data-wp-empty` inside the QA frames), fails. 2x2 and 4x4 between them fit every widget's minimum.
test("every widget on the QA page draws content on fixture data", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto(`${qa.base}/?qa&data=fixtures&panel=${QA_PANEL}&spans=2x2,4x4&w=CpuMonitor`);
  const read = await eachWidget(page, (widget, on) =>
    on.evaluate((w) => {
      const frames = window.__qa2!.frames().map((f) => {
        const box = document.querySelector(`[data-qa2-box="${CSS.escape(f.key)}"]`);
        return { name: `${w} ${f.span}`, empty: !box || box.childElementCount === 0, emptyState: !!box?.querySelector("[data-wp-empty]") };
      });
      return { widget: w, frames };
    }, widget)
  );
  expect(read.length).toBeGreaterThan(60);
  // Every widget has at least one span at or over its minimum.
  expect(read.filter((r) => !r.frames.length).map((r) => r.widget)).toEqual([]);
  const frames = read.flatMap((r) => r.frames);
  expect(frames.filter((f) => f.empty).map((f) => f.name)).toEqual([]);
  expect(frames.filter((f) => f.emptyState).map((f) => f.name)).toEqual([]);
  // The views: every view of every widget with more than one, drawn alone at its span, draws something too.
  const views = await eachView(page, (widget, view, on) =>
    on.evaluate((name) => {
      const box = document.querySelector("[data-qa2-box]");
      return { name, blank: !box || box.childElementCount === 0 || !!box.querySelector("[data-wp-empty]") };
    }, `${widget} ${view.id}`)
  );
  expect(views.length).toBeGreaterThan(20);
  expect(views.filter((v) => v.blank).map((v) => v.name)).toEqual([]);
});

test("the mixers draw in the Look's colours and fonts under a pack", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto(`${qa.base}/?qa&${WORN}&panel=${QA_PANEL}&module=StreamMixer,VolumeMixer,WaveLink&spans=2x2,4x2&w=StreamMixer`);
  await expect(page.locator('[data-wp-tier][data-look="cyberspec"]').first()).toBeAttached({ timeout: 15_000 });
  const r = (await eachWidget(page, (_widget, on) => report(on))).flat();
  expect(r).toHaveLength(6);
  expect(flagsOf(r, () => true)).toEqual([]);
  // and each of their views, drawn alone at its span: read, and nothing flagged
  const views = await eachView(page, (_widget, _view, on) => on.evaluate(() => window.__qa2!.adoption()));
  expect(views.length).toBeGreaterThan(0);
  expect(views.flatMap((v) => v.skipped)).toEqual([]);
  expect(flagsOf(views.flatMap((v) => v.report), () => true)).toEqual([]);
  // the strips' fader caps take the Look's square knob (the Stream Mixer's strips view on every frame)
  await page.goto(`${qa.base}/?qa&${WORN}&panel=${QA_PANEL}&w=StreamMixer&spans=4x2&settings=${encodeURIComponent('{"view":"strips"}')}`);
  await qaReady(page);
  const thumb = page.locator('[data-qa2-box="StreamMixer@4x2"] [data-slot="fader-thumb"]').first();
  await expect(thumb).toBeAttached();
  expect(await thumb.evaluate((el) => getComputedStyle(el).borderRadius)).toBe("0px");
});

test("a label cut to keep its box (a ring's, at opacity 0) is not drawn, so it is not read for contrast", async ({ page }) => {
  test.setTimeout(90_000);
  // the theme audit read the GPU rings' hidden "VRAM" at 1.00:1 under every Look (GPU Rings is GPU Monitor's rings view since config v19)
  await page.goto(`${qa.base}/?qa&look=ink&panel=${QA_PANEL}&w=GpuMonitor&spans=1x2&settings=${encodeURIComponent('{"view":"rings"}')}`);
  await qaReady(page);
  await expect(page.locator("span.truncate.opacity-0").first()).toBeAttached({ timeout: 15_000 });
  expect(flagsOf(await report(page), (f) => f.startsWith("GpuMonitor")).filter((f) => f.includes(" contrast "))).toEqual([]);
});

test("an inactive control's text is not held to contrast (WCAG 1.4.3 leaves it out)", async ({ page }) => {
  test.setTimeout(90_000);
  // the OBS buttons with OBS not connected: faded, nothing to press (the theme audit read them at 3.1:1 on a light ground; the old page's
  // Paper palette is gone, the light matte surface gives the same)
  await page.goto(`${qa.base}/?qa&surface=matte-light&panel=${QA_PANEL}&w=ObsButton&spans=1x1,2x1`);
  await qaReady(page);
  await expect(page.locator("button:disabled").first()).toBeAttached({ timeout: 15_000 });
  const r = await report(page);
  expect(r).toHaveLength(2);
  expect(flagsOf(r, (f) => f.startsWith("ObsButton")).filter((f) => f.includes(" contrast "))).toEqual([]);
});

test("the list is the page's own chrome: no worn Look reaches it", async ({ page }) => {
  test.setTimeout(60_000);
  const list = page.locator("[data-qa2-list]");
  await page.goto(`${qa.base}/?qa&panel=${QA_PANEL}&w=CpuMonitor&spans=2x1`);
  await qaReady(page);
  const bg = () => list.evaluate((a) => getComputedStyle(a).backgroundColor);
  const before = await bg();
  await page.goto(`${qa.base}/?qa&panel=${QA_PANEL}&w=CpuMonitor&spans=2x1&${WORN}`);
  await qaReady(page);
  await expect(page.locator('[data-look="cyberspec"]').first()).toBeAttached({ timeout: 15_000 });
  expect(await list.evaluate((a) => !a.closest("[data-look]") && !a.querySelector("[data-look]") && !a.contains(document.querySelector("[data-qa2-box]")))).toBe(true);
  expect(await bg()).toBe(before);
});

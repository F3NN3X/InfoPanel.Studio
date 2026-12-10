import type { Page } from "@playwright/test";
import { startScratch, type Scratch } from "../../tools/perf/scratch.mjs";
import { expect, test } from "./fixtures";

// One widget at a time on the Widget QA page (src/widgets/widget-qa/inspector/Settings.tsx, WidgetPart.tsx, Section.tsx, Focus.tsx):
// the inspector's Settings rows set that widget's own values (ws=) and redraw it alone, its Data draws it with no data (wdata=),
// a frame that draws its empty state gets an "empty" badge, and focus mode's free-size frame resizes by dragging its corner (free=).

// The QA page is served in debug mode only, so this runs on its own scratch server with DASHBOARD_DEBUG=1.
let qa: Scratch;
test.beforeAll(async () => {
  qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
});
test.afterAll(() => qa.stop());

const open = async (page: Page, query: string) => {
  await page.goto(`${qa.base}/?widget-qa&${query}`);
  await page.waitForFunction(() => window.__qa);
};
const inspector = (page: Page) => page.getByRole("complementary", { name: "Inspector" });
const search = (page: Page, key: string) => new URL(page.url()).searchParams.get(key) ?? "";

test("a widget's own setting redraws it alone, and its × puts the page's back", async ({ page }) => {
  test.setTimeout(60_000);
  // the demo settings pick PresentMon for every frame-rate widget, so FPS Monitor and the OSD strip draw a game
  await open(page, "module=FpsMonitor,OsdStrip&spans=2x2");
  const fps = page.locator("#FpsMonitor--2x2");
  const osd = page.locator("#OsdStrip--2x2");
  await expect(fps.locator("[data-qa-box]")).toContainText("118");
  await expect(fps.locator("[data-qa-empty]")).toHaveCount(0);
  await fps.locator("[data-qa-box]").click();
  // Auto with both families in the fixtures: the widget waits for a pick, its empty state, and says so in a badge
  await inspector(page).getByRole("combobox", { name: "Data source" }).selectOption("auto");
  await expect.poll(() => search(page, "ws")).toBe(JSON.stringify({ FpsMonitor: { fpsSource: "auto" } }));
  await expect(fps.locator("[data-qa-box]")).toContainText("Pick a data source");
  await expect(fps.locator("[data-qa-empty]")).toBeVisible();
  // the other widget keeps the page's settings
  await expect(osd.locator("[data-qa-box]")).toContainText("118");
  await expect(osd.locator("[data-qa-empty]")).toHaveCount(0);
  // the report and Copy for Claude say the same
  // (every frame of it: its views and layouts draw the same pick)
  const report = await page.evaluate(() => window.__qa!.report({ module: "FpsMonitor" }));
  expect(report.summary.withEmpty).toBeGreaterThan(0);
  expect(report.frames.find((f) => f.key === "2x2")?.empty).toContain("Pick a data source");
  await inspector(page).getByRole("button", { name: "Reset fpsSource" }).click();
  await expect.poll(() => search(page, "ws")).toBe("");
  await expect(fps.locator("[data-qa-box]")).toContainText("118");
});

test("a widget's own data: Empty draws it from no sensors, and the page's again", async ({ page }) => {
  test.setTimeout(60_000);
  await open(page, "module=CpuMonitor,Clock&spans=2x2");
  await page.locator("#CpuMonitor--2x2 [data-qa-box]").click();
  await inspector(page).getByRole("radio", { name: "Empty" }).click();
  await expect.poll(() => search(page, "wdata")).toBe("CpuMonitor:empty");
  await expect(page.locator("#CpuMonitor--2x2 [data-qa-empty]")).toBeVisible();
  // the clock draws without sensors either way, and is not touched
  await expect(page.locator("#Clock--2x2 [data-qa-empty]")).toHaveCount(0);
  await inspector(page).getByRole("radio", { name: "Page's" }).click();
  await expect.poll(() => search(page, "wdata")).toBe("");
  await expect(page.locator("#CpuMonitor--2x2 [data-qa-empty]")).toHaveCount(0);
});

test("focus mode's free-size frame resizes by dragging its corner, and lands in the URL", async ({ page }) => {
  test.setTimeout(60_000);
  await open(page, "module=Clock&focus=Clock");
  await page.getByRole("button", { name: "Free size" }).click();
  await expect.poll(() => search(page, "free")).toMatch(/^\d+x\d+$/);
  const [w0, h0] = search(page, "free").split("x").map(Number);
  const frame = page.locator("#Clock--free");
  await expect(frame.locator("[data-qa-box]")).toHaveCSS("width", `${w0}px`);
  const handle = page.getByRole("separator", { name: "Resize the free frame" });
  await handle.scrollIntoViewIfNeeded();
  const b = (await handle.boundingBox())!;
  await page.mouse.move(b.x + 4, b.y + 4);
  await page.mouse.down();
  await page.mouse.move(b.x + 84, b.y + 44, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => search(page, "free")).toBe(`${w0 + 80}x${h0 + 40}`);
  await expect(frame.locator("[data-qa-box]")).toHaveCSS("width", `${w0 + 80}px`);
  // its reference opens the widget focused at the free frame
  const ref = await page.evaluate(() => window.__qa!.select("Clock free"));
  expect(ref?.link).toMatch(/focus=Clock.*#Clock--free$/);
  await page.getByRole("button", { name: /^Free \d+x\d+ ×$/ }).click();
  await expect.poll(() => search(page, "free")).toBe("");
  await expect(frame).toHaveCount(0);
});

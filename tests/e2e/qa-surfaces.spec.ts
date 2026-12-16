import type { Page } from "@playwright/test";
import { startScratch, type Scratch } from "../../tools/perf/scratch.mjs";
import { expect, installSamplePack, test } from "./fixtures";
import { expandGroups } from "./qa-list";

// Widget QA v2's Surfaces canvas (`?qa&canvas=surfaces`, src/qa/page/SurfacesCanvas.tsx; the surfaces are the engine's `SURFACES`): the
// page rail, the alerts, the toast and the island in each state, each a frame that is checked, listed and takes notes. It carries the old
// page's Surfaces assertions (its adoption and inspector specs). The page is served in debug mode only, so this runs
// on its own scratch server (and data folder) with DASHBOARD_DEBUG=1.

const MY_DEFAULT = "1920x550/12x12/4,4";
const WORN = "look=cyberspec&variant=crimson";
const ISLAND_STATES = ["idle", "idle-date", "line", "skin", "expanded-info", "expanded-warning", "expanded-critical", "compact", "activity"];
const SURFACES = ["rail", "rail-kiosk", "alerts", "toast", ...ISLAND_STATES.map((s) => `island-${s}`)];

let qa: Scratch;
test.beforeAll(async () => {
  qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
  // no pack ships with the app: the Cyberspec sample (tests/fixtures/packs/sample) is a user pack of this server
  await installSamplePack(qa.base, "cyberspec");
});
test.afterAll(() => qa.stop());
test.use({ viewport: { width: 1920, height: 1080 } });

const open = async (page: Page, query: string) => {
  await page.goto(`${qa.base}/?qa&data=fixtures&${query}`);
  await page.waitForFunction(() => window.__qa2);
  await expect(page.locator("[data-qa2-canvas]")).toBeVisible();
};
const frame = (id: string) => `[data-qa2-frame^="AppSurfaces@surface:${id}:"]`;

test("opens Surfaces: a frame for every surface, drawn at its px and checked, on the 4 key too", async ({ page }) => {
  test.setTimeout(90_000);
  await open(page, `w=Clock&panel=${MY_DEFAULT}`);
  await page.keyboard.press("4");
  await expect(page).toHaveURL(/canvas=surfaces/);
  // the list is the surfaces by kind, and its way back leads to the widget list, where a widget picked leaves Surfaces
  await expect(page.locator('[data-qa2-frame-list="surfaces"] [data-qa2-frame-row]')).toHaveCount(SURFACES.length);
  expect((await page.evaluate(() => window.__qa2!.state())).w).toBe("AppSurfaces");
  await expect(page.locator("[data-qa2-frame]")).toHaveCount(SURFACES.length);
  expect(await page.evaluate(() => window.__qa2!.ready())).toBe(true);
  await expect(page.locator("[data-qa2-frame]:not([data-qa2-checked])")).toHaveCount(0);
  const frames = await page.evaluate(() => window.__qa2!.frames());
  expect(frames.map((f) => f.key.replace(/^AppSurfaces@surface:([^:]+):.*$/, "$1"))).toEqual(SURFACES);
  expect(frames.every((f) => f.widget === "AppSurfaces")).toBe(true);
  expect(frames[0].key).toMatch(/^AppSurfaces@surface:rail:\d+x\d+$/);
  // Surfaces opens fitted to the stage: the rail's px are its own at 100 %
  await expect(page.locator("[data-qa2-zoom]")).not.toHaveAttribute("data-qa2-zoom", "100");
  await page.getByRole("radio", { name: "100 %" }).click();
  await expect(page.locator("[data-qa2-zoom]")).toHaveAttribute("data-qa2-zoom", "100");
  const rail = await page.locator('[data-qa-surface="rail"]').boundingBox();
  expect([Math.round(rail!.width), Math.round(rail!.height)]).toEqual([84, 1500]);
  // every surface drew something
  for (const id of SURFACES) expect(await page.locator(`[data-qa-surface="${id}"]`).evaluate((el) => el.childElementCount), id).toBeGreaterThan(0);
  await expect(page.locator('[data-qa-surface="alerts"] [data-part="alert"]').first()).toBeAttached();
  await page.locator("[data-qa2-list-back]").click();
  await page.locator('[data-qa2-widget="Clock"]').click();
  await expect(page).toHaveURL(/w=Clock/);
  expect((await page.evaluate(() => window.__qa2!.state())).canvas).toBe("sizes");
  await expandGroups(page);
  await page.locator('[data-qa2-widget="AppSurfaces"]').click();
  await expect(page).toHaveURL(/canvas=surfaces/);
  await expect(page.locator("[data-qa2-frame]")).toHaveCount(SURFACES.length);
});

test("canvas=surfaces with a widget lands on App surfaces, and the entry opens the canvas from any other", async ({ page }) => {
  await open(page, `w=Clock&canvas=surfaces&panel=${MY_DEFAULT}`);
  await expect(page.locator('[data-qa2-frame-list="surfaces"]')).toBeVisible();
  expect((await page.evaluate(() => window.__qa2!.state())).w).toBe("AppSurfaces");
  await page.keyboard.press("2");
  await expect(page.locator("[data-qa2-screen]")).toBeVisible();
  await page.keyboard.press("4");
  await expect(page).toHaveURL(/canvas=surfaces/);
  // Sizes comes back to the widget the address had
  await page.keyboard.press("1");
  await expect(page.locator('[data-qa2-widget="Clock"]')).toHaveAttribute("aria-current", "true");
});

test("Back and Forward cross the Surfaces canvas, and its entry opens by name when module= leaves it off the list", async ({ page }) => {
  await open(page, `w=Clock&panel=${MY_DEFAULT}`);
  await page.keyboard.press("4");
  await expect(page).toHaveURL(/canvas=surfaces/);
  await page.goBack();
  await expect(page).not.toHaveURL(/canvas=surfaces/);
  await expect(page.locator('[data-qa2-widget="Clock"]')).toHaveAttribute("aria-current", "true");
  await page.goForward();
  await expect(page.locator('[data-qa2-frame-list="surfaces"]')).toBeVisible();
  expect(await page.evaluate(() => window.__qa2!.state())).toMatchObject({ canvas: "surfaces", w: "AppSurfaces" });
  // module=Clock lists only Clock, yet the entry can still be asked for by name (and a state handed back keeps its canvas)
  await open(page, `module=Clock&panel=${MY_DEFAULT}`);
  await expect(page.locator('[data-qa2-widget="AppSurfaces"]')).toHaveCount(0);
  await expect(page.locator("[data-qa2-relay]")).toHaveAttribute("data-qa2-relay", "open");
  const res = await fetch(`${qa.base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "qa_open", arguments: { widget: "AppSurfaces" } } }) });
  expect(((await res.json()) as { result: { isError: boolean } }).result.isError).toBe(false);
  await expect(page).toHaveURL(/canvas=surfaces/);
  await page.evaluate(() => window.__qa2!.set({ ...window.__qa2!.state(), canvas: "free" }));
  expect((await page.evaluate(() => window.__qa2!.state())).canvas).toBe("free");
});

test("a note row for a surface selects its frame", async ({ page }) => {
  test.setTimeout(90_000);
  await open(page, `w=Clock&canvas=surfaces&panel=${MY_DEFAULT}`);
  await expect(page.locator('[aria-label="Notes"][data-qa2-notes]')).toHaveAttribute("data-qa2-notes", "app");
  await page.locator('[data-qa-surface="alerts"]').click();
  await page.keyboard.press("n");
  await page.getByRole("textbox", { name: "Note on surface alerts" }).fill("Banner overlaps.");
  await page.keyboard.press("Control+Enter");
  await expect(page.locator("[data-qa2-notice]")).toHaveText("Saved.");
  await page.keyboard.press("Escape");
  await page.locator("[data-qa2-list-back]").click();
  await expandGroups(page);
  await page.locator('[data-qa2-widget="Clock"]').click();
  await page.getByRole("tab", { name: /^Findings/ }).click();
  await page.locator('[data-qa2-chip="notes"]').click();
  await page.locator("[data-qa2-all-notes]").click();
  await page.locator('[data-qa2-note-row="AppSurfaces view:surface-alerts"]').click();
  await expect(page).toHaveURL(/canvas=surfaces/);
  await page.getByRole("tab", { name: "Inspect" }).click();
  await expect(page.locator("[data-qa2-inspector]")).toHaveAttribute("data-qa2-inspector", /^AppSurfaces@surface:alerts:/);
});

test("Check all on the whole list takes the surfaces in once", async ({ page }) => {
  test.setTimeout(90_000);
  const started = async (query: string) => {
    await open(page, `${query}&panel=${MY_DEFAULT}`);
    await page.keyboard.press("c");
    await expect.poll(() => page.evaluate(() => window.__qa2!.progress().total)).toBeGreaterThan(0);
    const total = await page.evaluate(() => window.__qa2!.progress().total);
    await page.keyboard.press("c");
    return total;
  };
  // the same widgets without the entry, then with it: the difference is the surfaces, counted once
  const without = await started("module=Clock,CpuMonitor");
  const withSurfaces = await started("module=Clock,CpuMonitor,AppSurfaces");
  expect(withSurfaces - without).toBe(SURFACES.length);
  // the whole list takes them in as well
  expect(await started("w=Clock")).toBeGreaterThanOrEqual(SURFACES.length + without);
});

test("Check all started before the saved screens are read still takes their sizes", async ({ page }) => {
  test.setTimeout(90_000);
  const total = async () => {
    await page.keyboard.press("c");
    await expect.poll(() => page.evaluate(() => window.__qa2!.progress().total)).toBeGreaterThan(0);
    return page.evaluate(() => window.__qa2!.progress().total);
  };
  // the header names the sizes the saved screens add, once they are read
  await open(page, `module=Clock&panel=${MY_DEFAULT}`);
  await expect(page.getByText(/from your screens/).first()).toBeVisible();
  const withScreens = await total();
  // then the config answer is held back until Check all was asked for
  let answer = () => {};
  const asked = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/config", async (route) => {
    await asked;
    await route.continue();
  });
  await open(page, `module=Clock&panel=${MY_DEFAULT}`);
  await page.keyboard.press("c");
  await expect.poll(() => page.evaluate(() => window.__qa2!.progress().state)).toBe("starting");
  answer();
  await expect.poll(() => page.evaluate(() => window.__qa2!.progress().total)).toBe(withScreens);
});

test("Check all includes the surfaces once, and their findings and repro read as the app's", async ({ page }) => {
  test.setTimeout(90_000);
  await open(page, `module=AppSurfaces&canvas=surfaces&panel=${MY_DEFAULT}`);
  const done = await page.evaluate(async () => {
    await window.__qa2!.checkAll();
    return window.__qa2!.progress();
  });
  expect(done).toMatchObject({ state: "done", total: SURFACES.length });
  await page.keyboard.press("Shift+C");
  await expect(page.locator("[data-qa2-send-context]")).toContainText("Repro: none: ");
});

test("the page rail draws every slot kind and every rail widget", async ({ page }) => {
  await open(page, `w=Clock&canvas=surfaces&panel=${MY_DEFAULT}`);
  const rail = page.locator('[data-qa-surface="rail"]');
  await expect(rail.locator('[data-rail-slot^="widget:DeviceBatteries"]').first()).toBeAttached({ timeout: 15_000 });
  for (const kind of ["page:", "action:", "widget:", "logo"]) await expect(rail.locator(`[data-rail-slot^="${kind}"]`).first()).toBeAttached();
});

test("the rail's items wear no pack frame or card edge under a worn Look, and the alerts' text is not flagged", async ({ page }) => {
  test.setTimeout(90_000);
  await open(page, `w=Clock&canvas=surfaces&panel=${MY_DEFAULT}&${WORN}`);
  const rail = page.locator('[data-qa-surface="rail"]');
  await expect(rail.locator('[data-wp-tier][data-look="cyberspec"]').first()).toBeAttached({ timeout: 15_000 });
  expect(await rail.locator("[data-rail-slot] [data-pack-decor]").count()).toBe(0);
  expect(await page.evaluate(() => window.__qa2!.ready())).toBe(true);
  const rails = await page.evaluate(() => window.__qa2!.adoption("AppSurfaces surface:rail"));
  expect(rails.report.map((r) => r.frame.replace(/:\d+x\d+$/, ""))).toEqual(["AppSurfaces surface:rail", "AppSurfaces surface:rail-kiosk"]);
  expect(rails.report.flatMap((r) => r.flags).filter((f) => f.kind === "frame")).toEqual([]);
  const alerts = await page.evaluate(() => window.__qa2!.adoption("AppSurfaces surface:alerts"));
  expect(alerts.report).toHaveLength(1);
  expect(alerts.report[0].flags.filter((f) => f.kind === "colour")).toEqual([]);
});

test("a surface selects as a frame, and its inspector keeps its own colours under a worn Look", async ({ page }) => {
  test.setTimeout(60_000);
  await open(page, `w=Clock&canvas=surfaces&panel=${MY_DEFAULT}&${WORN}`);
  await page.locator('[data-qa-surface="toast"]').click();
  await page.getByRole("tab", { name: "Inspect" }).click();
  const inspector = page.locator("[data-qa2-inspector]");
  await expect(inspector).toHaveAttribute("data-qa2-inspector", /^AppSurfaces@surface:toast:/);
  await expect(page.locator('[data-look="cyberspec"]').first()).toBeAttached({ timeout: 15_000 });
  expect(await inspector.evaluate((a) => !a.closest("[data-look]") && !a.querySelector("[data-look], [data-qa2-box]"))).toBe(true);
});

test("a note on a surface frame is kept in the app's store and survives a reload", async ({ page }) => {
  test.setTimeout(90_000);
  const text = "The toast hides the corner.";
  await open(page, `w=Clock&canvas=surfaces&panel=${MY_DEFAULT}`);
  await expect(page.locator('[aria-label="Notes"][data-qa2-notes]')).toHaveAttribute("data-qa2-notes", "app");
  await page.locator('[data-qa-surface="toast"]').click();
  await page.keyboard.press("n");
  await page.getByRole("textbox", { name: "Note on surface toast" }).fill(text);
  await page.keyboard.press("Control+Enter");
  await expect(page.locator("[data-qa2-notice]")).toHaveText("Saved.");
  await expect(page.locator("[data-qa2-finding]", { hasText: text })).toHaveCount(1);
  await page.reload();
  await page.waitForFunction(() => window.__qa2);
  await expect(page.locator("[data-qa2-finding]", { hasText: text })).toHaveCount(1);
  // the note is on the toast's frame, not on every frame of its span
  await expect(page.locator(frame("toast"))).toBeAttached();
  await page.locator("[data-qa2-finding]", { hasText: text }).click();
  await page.getByRole("tab", { name: "Inspect" }).click();
  await expect(page.locator("[data-qa2-inspector]")).toHaveAttribute("data-qa2-inspector", /^AppSurfaces@surface:toast:/);
});

test("qa_open {canvas: surfaces} and {widget: AppSurfaces} over MCP move the page to Surfaces", async ({ page }) => {
  test.setTimeout(60_000);
  await open(page, `w=Clock&panel=${MY_DEFAULT}`);
  await expect(page.locator("[data-qa2-relay]")).toHaveAttribute("data-qa2-relay", "open");
  const mcp = async (name: string, args: Record<string, unknown>) => {
    const res = await fetch(`${qa.base}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
    const { result } = (await res.json()) as { result: { isError: boolean } };
    expect(result.isError).toBe(false);
  };
  await mcp("qa_open", { canvas: "surfaces" });
  await expect(page).toHaveURL(/canvas=surfaces/);
  await expect(page.locator("[data-qa2-frame]")).toHaveCount(SURFACES.length);
  expect(await page.evaluate(() => window.__qa2!.state())).toMatchObject({ canvas: "surfaces", w: "AppSurfaces" });
  // the entry by name opens it too, from another canvas
  await mcp("qa_open", { widget: "Clock" });
  await expect(page.locator('[data-qa2-widget="Clock"]')).toHaveAttribute("aria-current", "true");
  await mcp("qa_open", { widget: "AppSurfaces" });
  await expect(page).toHaveURL(/canvas=surfaces/);
});

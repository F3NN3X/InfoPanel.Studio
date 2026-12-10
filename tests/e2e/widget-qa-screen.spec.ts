import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { startScratch, type Scratch } from "../../tools/perf/scratch.mjs";
import { expect, test } from "./fixtures";

// The Widget QA page's screen view (`screen=`, src/widgets/widget-qa/ScreenView.tsx): MyDefault and the templates drawn as the kiosk
// draws them, a figure per zone, the checks run on each zone, a widget package a placeholder on fixture data.

// Known results on fixture data (find today's with `node tools/qa/report.mjs --vite --screen my-default --page N --data fixtures`):
// zone placement id -> why its issue is expected. A zone with an issue or theme flag that is not here fails the test.
const KNOWN: Record<string, string> = {
  // the track row is cut by its card (clipped 36x7 px at 475x87): a real widget clip, not fixed here
  "NowPlaying-mv6n6z2q-368": "NowPlaying clips its track row at 475x87",
};

// The QA page is served in debug mode only, so this runs on its own scratch server with DASHBOARD_DEBUG=1.
let qa: Scratch;
test.beforeAll(async () => {
  qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
});
test.afterAll(() => qa.stop());

interface Placed {
  module: string;
  visible?: boolean;
}
const profile = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "../../src/widgets/__fixtures__/screens/my-default.json"), "utf8")).profile as { pages: { placements: Placed[] }[] };
const visible = (page: number) => profile.pages[page - 1].placements.filter((p) => p.visible !== false);

const open = async (page: Page, query: string) => {
  await page.goto(`${qa.base}/?widget-qa&data=fixtures&${query}`);
  await page.waitForFunction(() => window.__qa);
  await expect(page.locator("[data-qa-screen]")).toBeVisible();
};

/** Every zone mounted: a widget zone has its kiosk frame and has settled (its checks have run), a package zone its placeholder. */
async function zonesSettled(page: Page, count: number) {
  const zones = page.locator("[data-qa-zone]");
  await expect(zones).toHaveCount(count);
  await expect(page.locator("[data-qa-zone] [data-zone-id], [data-qa-placeholder]")).toHaveCount(count);
  await page.evaluate(() => window.__qaMountAll?.());
}

/** The zones' ids, with the issues and theme flags the page found, apart from the known ones. */
async function unexpected(page: Page) {
  const found = await page.locator("figure[data-qa-zone]").evaluateAll((els) => els.map((el) => ({ id: el.getAttribute("data-qa-zone") ?? "", widget: el.getAttribute("data-qa-widget") ?? "", issues: el.getAttribute("data-qa-issues"), flags: el.getAttribute("data-qa-flags") })));
  return found.filter((z) => (z.issues || z.flags) && !(z.id in KNOWN)).map((z) => `${z.widget} ${z.id}: ${z.issues ?? 0} issues, ${z.flags ?? 0} flags`);
}

const gridSize = (page: Page) => page.locator("[data-qa-screen-grid]").evaluate((el) => [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)]);

for (const n of [1, 2, 3]) {
  test(`MyDefault page ${n} at its own size: 1920x550, every visible placement a zone, nothing but the known issues`, async ({ page }) => {
    test.setTimeout(90_000);
    await open(page, `screen=my-default&page=${n}`);
    await expect(page.locator("[data-qa-screen-page]")).toHaveAttribute("data-qa-screen-page", String(n));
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

for (const size of ["1024x600", "600x1024"]) {
  test(`size=${size}: the grid is that size, every zone mounts, nothing but the known issues`, async ({ page }) => {
    test.setTimeout(90_000);
    await open(page, `screen=my-default&page=1&size=${size}`);
    expect(await gridSize(page)).toEqual(size.split("x").map(Number));
    await zonesSettled(page, visible(1).length);
    await expect.poll(() => unexpected(page), { timeout: 15_000 }).toEqual([]);
  });
}

test("cells=12x6: MyDefault page 1 is is refused (a widget spans more than 6 rows), no zones", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto(`${qa.base}/?widget-qa&data=fixtures&screen=my-default&page=1&cells=12x6`);
  await page.waitForFunction(() => window.__qa);
  await expect(page.locator("[data-qa-screen]")).toBeVisible();
  await expect(page.locator("[data-qa-refused]")).toHaveCount(1);
  expect(await page.locator("[data-qa-refused]").textContent()).toMatch(/\w/);
  await expect(page.locator("[data-qa-zone]")).toHaveCount(0);
});

test("cells=16x12: the grid builds and every zone mounts", async ({ page }) => {
  test.setTimeout(90_000);
  await open(page, "screen=my-default&page=1&cells=16x12");
  await expect(page.locator("[data-qa-refused]")).toHaveCount(0);
  await zonesSettled(page, visible(1).length);
});

test("a zone's note: filed under its span with where it was seen, a badge on the zone, a row in Notes on this page that selects it", async ({ page, context }) => {
  test.setTimeout(90_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript((n) => (window.__qaNotes = n as typeof window.__qaNotes), { CodingAgents: { "4x4": "Room for a sparkline." } });
  await open(page, "screen=my-default&page=1");
  await zonesSettled(page, visible(1).length);
  // the badge is on the one zone whose widget has a note for its span; the list has its row
  const agents = page.locator('figure[data-qa-zone][data-qa-widget="CodingAgents"]');
  await expect(page.locator("[data-qa-zone-note]")).toHaveCount(1);
  const rows = page.locator("[data-qa-screen-notes] li");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("CodingAgents 4x4");
  await expect(rows.first()).toContainText("Room for a sparkline.");
  // a row selects its zone: the inspector's Note block is the span's, with the note
  await rows.first().getByRole("button").click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  const note = inspector.getByRole("group", { name: "Note", exact: true });
  await expect(note).toContainText("Room for a sparkline.");
  // a zone with no note takes one: it is filed under the zone's span and records where it was seen
  const weather = page.locator('figure[data-qa-zone][data-qa-widget="Weather"]');
  await weather.locator("[data-qa-box]").click();
  await expect(note).toContainText("No note for Weather 3x5.");
  await note.getByRole("button", { name: "Add a note" }).click();
  await expect(note).toContainText(/Seen at MyDefault 1920x550 p1 · \d+x\d+ px/);
  await note.getByRole("textbox", { name: "Note for Weather 3x5" }).fill("Needs a forecast strip.");
  await note.getByRole("button", { name: "Copy JSON" }).click();
  const copied = JSON.parse(await page.evaluate(async () => (await navigator.clipboard.readText()).replace(/\r\n/g, "\n")));
  expect(copied.Weather["3x5"]).toEqual({ text: "Needs a forecast strip.", at: expect.stringMatching(/^MyDefault 1920x550 p1 · \d+x\d+ px$/) });
  await expect(agents).toHaveCount(1);
});

test("a package page: its zones are placeholders on fixture data", async ({ page }) => {
  test.setTimeout(60_000);
  await open(page, "screen=my-default&page=5");
  await expect(page.locator("[data-qa-zone]")).toHaveCount(visible(5).length);
  const packages = page.locator("[data-qa-zone][data-qa-placeholder]");
  await expect(packages).toHaveCount(visible(5).filter((p) => p.module.startsWith("plugin.")).length);
  await expect(packages.first()).toHaveAttribute("data-qa-widget", /^plugin\./);
});

test("focus mode on a widget, then Esc: the screen comes back at the same page", async ({ page }) => {
  test.setTimeout(60_000);
  await open(page, "screen=my-default&page=2");
  await page.evaluate(() => window.__qa!.set({ focus: "CpuMonitor" }));
  await expect(page).toHaveURL(/[?&]focus=CpuMonitor(&|#|$)/);
  await expect(page.locator("[data-qa-screen]")).toHaveCount(0);
  await page.locator("body").press("Escape");
  await expect(page).toHaveURL(/[?&]screen=my-default(&|#|$)/);
  await expect(page).toHaveURL(/[?&]page=2(&|#|$)/);
  await expect(page).not.toHaveURL(/[?&]focus=/);
  await expect(page.locator("[data-qa-screen-page]")).toHaveAttribute("data-qa-screen-page", "2");
});

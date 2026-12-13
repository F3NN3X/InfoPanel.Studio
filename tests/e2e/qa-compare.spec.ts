import type { Page } from "@playwright/test";
import { startScratch, type Scratch } from "../../tools/perf/scratch.mjs";
import { expect, test as base } from "./fixtures";

// Widget QA's Compare screen (`?qa&view=compare`, src/qa/page/CompareScreen.tsx): one frame in two to four columns, each an embedded page
// of the QA page (`embed=1`, src/qa/page/EmbedView.tsx) that wears its own Look, Panel, setting or data.

const test = base.extend<{ qa: Scratch }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from this destructuring.
  qa: async ({}, use) => {
    const qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
    await use(qa);
    qa.stop();
  },
});
test.use({ viewport: { width: 1600, height: 900 } });

const rail = (page: Page, name: string) => page.getByRole("navigation", { name: "Views" }).getByRole("button", { name: new RegExp(`^${name}`) });
/** Every column read: its embedded page drawn, checked and measured. */
const columnsReady = (page: Page, n: number) =>
  expect
    .poll(() => page.evaluate(() => [...document.querySelectorAll("[data-qa2-compare-col]")].map((c) => c.getAttribute("data-qa2-compare-status"))), { timeout: 60_000 })
    .toEqual(Array(n).fill("ready"));
const SMALL = "?qa&data=stress&module=Thermals&w=Thermals";

test("Compare: two Looks side by side, a status and findings per column, what differs, and the Panel axis", async ({ page, qa }) => {
  // no embedded page asks the server for the agent's channel (the inbox probe, the event stream) or writes: the page that holds the columns is the only one that does
  const asked: string[] = [];
  page.on("request", (r) => r.url().includes("/api/qa/") && asked.push(`${r.frame() === page.mainFrame() ? "page" : "embed"} ${r.method()} ${new URL(r.url()).pathname}`));

  await page.goto(`${qa.base}/${SMALL}`);
  await page.waitForFunction(() => window.__qa2);
  await rail(page, "Compare").click();
  const view = page.locator('[data-qa2-view="compare"]');
  await expect(view).toBeVisible();
  await expect(page.locator("[data-qa2-view-title]")).toContainText("Compare");
  expect(page.url()).toContain("view=compare");
  // Look is the axis, with the page's Look and two more
  await expect(view).toHaveAttribute("data-qa2-compare-axis", "look");
  await expect(view.locator("[data-qa2-compare-col]")).toHaveCount(3);
  await view.locator('[data-qa2-compare-look="none"]').waitFor();

  // two Looks that exist: Classic and macos
  expect(page.url()).toContain("cols=");
  await page.goto(`${qa.base}/${SMALL}&view=compare&cmp=look&cols=classic,macos`);
  await page.waitForFunction(() => window.__qa2);
  await expect(view.locator("[data-qa2-compare-col]")).toHaveCount(2);
  await columnsReady(page, 2);
  await expect(view.locator("iframe[data-qa2-compare-frame]")).toHaveCount(2);
  for (const look of ["classic", "macos"]) {
    const col = view.locator(`[data-qa2-compare-col="${look}"]`);
    await expect(col.locator("[data-qa2-compare-line]")).toBeVisible();
    await expect(col.locator("[data-qa2-compare-findings]")).toBeAttached();
    // the iframe draws the one frame at its real px, scaled by the wrapper
    const frame = page.frameLocator(`iframe[data-qa2-compare-frame="${look}"]`);
    await expect(frame.locator("[data-qa2-embed] [data-qa2-box]")).toHaveCount(1);
    await expect(frame.locator("[data-qa2]")).toHaveCount(0);
  }
  // what differs: a table of parts, or a clean "No differences"
  const diff = view.locator("[data-qa2-compare-diff]");
  await expect(diff).toBeVisible();
  const n = Number(await diff.getAttribute("data-qa2-compare-diff"));
  if (n > 0) await expect(diff.locator("[data-qa2-compare-row]")).toHaveCount(n);
  else await expect(diff.locator("[data-qa2-compare-nodiff]")).toBeVisible();
  expect(n).toBeGreaterThan(0);
  await diff.locator("[data-qa2-compare-scope] [role=radio]", { hasText: "Everything" }).click();
  expect(await diff.locator("[data-qa2-compare-row]").count()).toBeGreaterThan(n);
  // the outlines over the parts that differ, and the summary
  await expect(view.locator("[data-qa2-compare-outline]").first()).toBeAttached();
  await expect(page.locator("[data-qa2-compare-summary]")).toContainText("Across 2 Looks");
  await expect(page.locator("[data-qa2-compare-preview]")).toContainText("Widget QA · Compare · Look");

  // Send to agent carries the compare context and the differences table on top of the page's own
  await page.locator("[data-qa2-compare-send]").click();
  await expect(page.locator("[data-qa2-send-context]")).toContainText("Widget QA · Compare · Look");
  await expect(page.locator("[data-qa2-send-context]")).toContainText("What differs");
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-qa2-send]")).toHaveCount(0);

  // Show differences off takes the outlines away
  await view.getByRole("switch", { name: "Show differences" }).click();
  await expect(view.locator("[data-qa2-compare-outline]")).toHaveCount(0);

  // Add column, and a column's ×
  await view.locator("[data-qa2-compare-add]").click();
  await expect(view.locator("[data-qa2-compare-col]")).toHaveCount(3);
  await view.locator("[data-qa2-compare-remove]").first().click();
  await expect(view.locator("[data-qa2-compare-col]")).toHaveCount(2);

  // the Panel axis: the same frame on two Panels, in the address
  await view.getByRole("radio", { name: "Panel" }).click();
  await expect(view).toHaveAttribute("data-qa2-compare-axis", "panel");
  await columnsReady(page, 3);
  expect(page.url()).toContain("cmp=panel");
  const px = await page.evaluate(() => [...document.querySelectorAll<HTMLIFrameElement>("iframe[data-qa2-compare-frame]")].map((f) => f.width || f.style.width));
  expect(new Set(px).size).toBeGreaterThan(1);

  expect(asked.filter((a) => a.startsWith("embed") && !a.startsWith("embed GET /api/qa/notes"))).toEqual([]);
  expect(asked.some((a) => a.startsWith("page GET /api/qa/events"))).toBe(true);
});

test("Compare: the Setting axis gives each column a value, and the Data axis loads the data of each", async ({ page, qa }) => {
  await page.goto(`${qa.base}/?qa&data=fixtures&module=Clock&w=Clock&view=compare&cmp=data`);
  await page.waitForFunction(() => window.__qa2);
  const view = page.locator('[data-qa2-view="compare"]');
  await expect(view.locator("[data-qa2-compare-col]")).toHaveCount(2);
  await columnsReady(page, 2);
  await expect(view.locator('[data-qa2-compare-col="stress"]')).toBeVisible();
  const src = await view.locator('iframe[data-qa2-compare-frame="stress"]').getAttribute("src");
  expect(src).toContain("data=stress");
  expect(src).toContain("embed=1");

  await view.getByRole("radio", { name: "Setting" }).click();
  await expect(view).toHaveAttribute("data-qa2-compare-axis", "setting");
  await expect(view.locator("[data-qa2-compare-setting]")).toHaveAttribute("data-qa2-compare-setting", /.+/);
  await columnsReady(page, await view.locator("[data-qa2-compare-col]").count());
  const srcs = await view.locator("iframe[data-qa2-compare-frame]").evaluateAll((fs) => fs.map((f) => f.getAttribute("src")));
  expect(new Set(srcs).size).toBe(srcs.length);
  for (const s of srcs) expect(s).toContain("settings=");
});

test("Compare: an embedded page draws one frame and does nothing else (no channel, no keys, no address writes)", async ({ page, qa }) => {
  const asked: string[] = [];
  page.on("request", (r) => r.url().includes("/api/qa/") && asked.push(`${r.method()} ${new URL(r.url()).pathname}`));
  await page.goto(`${qa.base}/?qa&embed=1&w=Clock&canvas=sizes&spans=2x1&panel=1920x550/12x6&look=macos&data=fixtures`);
  await page.waitForFunction(() => window.__qa2);
  expect(await page.evaluate(() => window.__qa2!.ready(30_000))).toBe(true);
  const before = page.url();
  await expect(page.locator("[data-qa2-embed] [data-qa2-box]")).toHaveCount(1);
  await expect(page.locator("[data-qa2]")).toHaveCount(0);
  expect(await page.evaluate(() => window.__qa2!.frames().map((f) => f.span))).toEqual(["2x1"]);
  // a key does nothing here, and nothing writes the address
  await page.keyboard.press("2");
  await page.keyboard.press("j");
  await page.waitForTimeout(500);
  expect(page.url()).toBe(before);
  // no probe of the channel and no event stream: this page can never receive the agent's commands
  expect(asked.filter((p) => /\/(inbox|events|proposals|results)/.test(p))).toEqual([]);
  // the notes are read (an accepted finding reads as accepted), never written
  expect(asked.every((p) => p === "GET /api/qa/notes")).toBe(true);
  // it still gives the parent what it reads
  expect(await page.evaluate(() => Array.isArray(window.__qa2!.findings({ detail: true, looks: true })))).toBe(true);
});

test("Compare: the frame toolbar's Compare opens the selected frame under the page's Look and others, and Note goes back to Widgets", async ({ page, qa }) => {
  await page.goto(`${qa.base}/?qa&data=fixtures&module=Clock&w=Clock&spans=1x1,2x1&look=macos`);
  await page.waitForFunction(() => window.__qa2);
  await page.locator('[data-qa2-frame="Clock@2x1"] [data-qa-mounted]').click();
  await page.locator('[data-qa2-frame-tool="compare"]').click();
  const view = page.locator('[data-qa2-view="compare"]');
  await expect(view).toBeVisible();
  await expect(view).toHaveAttribute("data-qa2-compare-axis", "look");
  await expect(view.locator('[data-qa2-compare-span="2x1"]')).toBeVisible();
  await expect(view.locator("[data-qa2-compare-col]").first()).toHaveAttribute("data-qa2-compare-col", "macos");
  await expect(view.locator("[data-qa2-compare-col]")).toHaveCount(3);
  await columnsReady(page, 3);
  // Note: the composer opens on that frame in Widgets
  await page.locator("[data-qa2-compare-note]").click();
  await expect(page.locator('[data-qa2-widgets-view="shown"]')).toBeAttached();
  expect(page.url()).not.toContain("view=compare");
  expect(await page.evaluate(() => window.__qa2!.state().w)).toBe("Clock");
  await expect(page.getByRole("textbox", { name: "Note on 2x1" })).toBeVisible();
});

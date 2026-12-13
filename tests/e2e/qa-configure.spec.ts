import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { startScratch, type Scratch } from "../../tools/perf/scratch.mjs";
import { expect, test } from "./fixtures";

// Widget QA's Configure popover (stage header): the Panel, the spans and the widget's view and settings, edited as a draft and written to the
// address by Apply (Ctrl+Enter), so a link reproduces the state. The levers (`below=`, `settings=`) are read as the page loads, so a change of
// them loads the page again.

const PANEL = "1920x550/12x12/4,4";

let qa: Scratch;
test.beforeAll(async () => {
  qa = await startScratch({ env: { DASHBOARD_DEBUG: "1" } });
  fs.copyFileSync(path.resolve("src/qa/data/notes.json"), path.join(qa.dataDir, "qa-notes.json"));
});
test.afterAll(() => qa.stop());
test.use({ viewport: { width: 1440, height: 900 } });

const open = async (page: Page, query: string) => {
  await page.goto(`${qa.base}/?qa&data=fixtures&${query}`);
  await page.waitForFunction(() => window.__qa2);
  await page.evaluate(() => window.__qa2!.ready());
};
const popover = (page: Page) => page.locator("[data-qa2-configure-popover]");
const configure = async (page: Page) => {
  await page.locator("[data-qa2-configure]").click();
  await expect(popover(page)).toBeVisible();
};
const search = (page: Page) => new URL(page.url()).searchParams;

test("Columns and Gap: the cell is shown live, Apply writes panel= and the cell readout follows", async ({ page }) => {
  await open(page, `w=Fans&panel=${PANEL}`);
  await expect(page.locator("[data-qa2-context]")).toContainText("cells 156×42");
  await configure(page);
  await page.locator('[data-qa2-configure-field="cols"]').fill("10");
  await page.locator('[data-qa2-configure-field="gap"]').fill("12");
  await expect(page.locator("[data-qa2-configure-cell]")).toHaveAttribute("data-qa2-configure-cell", "180×34");
  await expect(page.locator("[data-qa2-configure-was]")).toHaveText("Was 156×42 with gap 4.");
  await expect(page.locator("[data-qa2-configure-changes]")).toHaveAttribute("data-qa2-configure-changes", "2");
  // nothing is applied until Apply
  expect(search(page).get("panel")).toBe(PANEL);
  await page.locator("[data-qa2-configure-apply]").click();
  await expect(popover(page)).toHaveCount(0);
  expect(search(page).get("panel")).toBe("1920x550/10x12/12,4");
  await expect(page.locator("[data-qa2-context]")).toContainText("cells 180×34");
  expect(await page.evaluate(() => window.__qa2!.state().panel.gap)).toBe(12);
});

test("a value out of bounds blocks Apply, Esc closes without applying and Ctrl+Enter applies", async ({ page }) => {
  await open(page, `w=Fans&panel=${PANEL}`);
  await configure(page);
  await page.locator('[data-qa2-configure-field="rows"]').fill("40");
  await expect(page.locator("[data-qa2-configure-apply]")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(popover(page)).toHaveCount(0);
  expect(search(page).get("panel")).toBe(PANEL);
  await configure(page);
  // the popover starts from the page's state again
  await expect(page.locator('[data-qa2-configure-field="rows"]')).toHaveValue("12");
  await page.locator('[data-qa2-configure-field="padding"]').fill("10");
  await page.keyboard.press("Control+Enter");
  await expect(popover(page)).toHaveCount(0);
  expect(search(page).get("panel")).toBe("1920x550/12x12/4,10");
});

test("the preset select fills the fields, and Copy as URL copies the address Apply would write", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, `w=Fans&panel=${PANEL}`);
  await configure(page);
  await page.locator("[data-qa2-configure-preset]").selectOption("1024x600/12x6");
  await expect(page.locator('[data-qa2-configure-field="width"]')).toHaveValue("1024");
  await expect(page.locator('[data-qa2-configure-field="rows"]')).toHaveValue("6");
  await page.locator("[data-qa2-configure-copy]").click();
  const copied = new URL(await page.evaluate(() => navigator.clipboard.readText()));
  expect(copied.searchParams.get("panel")).toBe("1024x600/12x6");
  expect(copied.searchParams.get("w")).toBe("Fans");
});

test("a span toggles on the picker and in its chips, and Apply writes spans=", async ({ page }) => {
  await open(page, `w=Fans&panel=${PANEL}&sizes=classic`);
  await configure(page);
  await expect(page.locator("[data-qa2-configure-chip]")).toHaveCount(6);
  await page.locator('[data-qa2-configure-span="3x3"]').click();
  await expect(page.locator('[data-qa2-configure-chip="3x3"]')).toHaveCount(1);
  await page.locator('[data-qa2-configure-chip="4x2"] button').click();
  await expect(page.locator('[data-qa2-configure-chip="4x2"]')).toHaveCount(0);
  await page.locator("[data-qa2-configure-apply]").click();
  expect(search(page).get("spans")).toBe("1x1,2x1,3x1,1x2,2x2,3x3");
  expect(search(page).get("sizes")).toBeNull();
  await expect(page.locator('[data-qa2-frame="Fans@3x3"]')).toHaveCount(1);
});

test("the below lever loads the page again with below=1", async ({ page }) => {
  await open(page, `w=Fans&panel=${PANEL}`);
  await configure(page);
  await page.locator("[data-qa2-configure-below]").check();
  await page.locator("[data-qa2-configure-apply]").click();
  await page.waitForURL(/below=1/);
  await page.waitForFunction(() => window.__qa2);
  expect(search(page).get("panel")).toBe(PANEL);
});

test("a widget's view and settings go to settings=, and Reset takes them back to the defaults", async ({ page }) => {
  await open(page, "w=Countdown&panel=" + PANEL);
  await configure(page);
  await expect(page.locator("[data-qa2-configure-view]")).toBeVisible();
  await page.locator('[data-qa2-configure-view] [role="radio"]', { hasText: "Tiles" }).click();
  const toggle = page.locator('[data-qa2-configure-setting] [role="switch"]').first();
  await toggle.click();
  await page.locator("[data-qa2-configure-apply]").click();
  await page.waitForURL(/settings=/);
  await page.waitForFunction(() => window.__qa2);
  const set = JSON.parse(search(page).get("settings")!);
  expect(set.view).toBe("tiles");
  await configure(page);
  await expect(page.locator("[data-qa2-configure-changed]")).not.toHaveText("the defaults");
  await page.locator("[data-qa2-configure-reset]").click();
  await page.locator("[data-qa2-configure-apply]").click();
  await page.waitForFunction(() => !new URLSearchParams(location.search).has("settings"));
});

test("the Claude tab counts the proposal it shows, and the evidence tag stays clear of the frame toolbar", async ({ page }) => {
  await open(page, `w=CodingAgents&panel=${PANEL}&sel=CodingAgents@2x4&design=proposal`);
  await expect(page.getByRole("tab", { name: /^Claude/ })).toContainText("1");
  await open(page, "w=Fans&panel=1024x600/12x12/4,4&sizes=classic&sel=Fans@1x1");
  const id = await page.evaluate(() => window.__qa2!.findings().find((f) => f.frameKey === "Fans@1x1" && f.kind !== "note")!.id);
  await open(page, `w=Fans&panel=1024x600/12x12/4,4&sizes=classic&sel=${id}`);
  const tag = (await page.locator("[data-qa2-evidence] > span").nth(1).boundingBox())!;
  const bar = (await page.locator("[data-qa2-frame-toolbar]").boundingBox())!;
  expect(tag.y + tag.height <= bar.y || tag.x + tag.width <= bar.x || tag.y >= bar.y + bar.height).toBe(true);
});

import type { Page } from "@playwright/test";
import { startScratch, type Scratch } from "../../tools/perf/scratch.mjs";
import { expect, test as base } from "./fixtures";

// Widget QA's Runs and Settings screens (`?qa&view=runs|settings`, src/qa/page/RunsScreen.tsx, SettingsScreen.tsx): Check all keeps a
// summary in the browser (localStorage), and Settings' defaults are worn when the address does not set them.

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
const ready = async (page: Page, url: string) => {
  await page.goto(url);
  await page.waitForFunction(() => window.__qa2);
};
/** Check all on the few widgets a search lists, to its end. */
const checkAll = async (page: Page) => {
  await page.locator("[data-qa2-check-all]").click();
  await expect(page.locator("[data-qa2-check-all]")).toHaveAttribute("data-qa2-check-all", "idle", { timeout: 90_000 });
};
const SMALL = "?qa&data=fixtures&module=Clock,CpuMonitor&spans=1x1,2x1";

test("Runs: a Check all is kept, shown with its counts, set as the baseline, exported and read against another run", async ({ page, qa }) => {
  await ready(page, `${qa.base}/${SMALL}`);
  await rail(page, "Runs").click();
  const view = page.locator('[data-qa2-view="runs"]');
  await expect(view).toContainText("No runs yet");
  await expect(page.locator("[data-qa2-view-title]")).toContainText("Runs");

  await checkAll(page);
  await expect(view.locator("[data-qa2-run]")).toHaveCount(1);
  await expect(view.locator("[data-qa2-run-config]")).toContainText("Fixtures");
  await expect(view.locator("[data-qa2-run-config]")).toContainText("1×1 2×1");
  await expect(view.locator("[data-qa2-run-result]")).toContainText("2 widgets");
  await expect(view.locator("[data-qa2-run-result]")).toContainText("4 frames");
  await expect(view.locator("[data-qa2-run-row]")).toHaveCount(2);
  await expect(view.locator('[data-qa2-run-row="Clock"] [data-qa2-run-count="overflow"]')).toBeVisible();
  // a row says the widget's title (the id only where there is none), and the selects draw the browser's one arrow
  await expect(view.locator('[data-qa2-run-row="CpuMonitor"]')).toContainText("CPU Monitor");
  await expect(view.locator('[data-qa2-run-row="CpuMonitor"]')).not.toContainText("CpuMonitor");
  await expect(view.locator("[data-qa2-against] svg, [data-qa2-run-filters] label svg")).toHaveCount(0);
  // the stored summary: versioned key, the widgets with a count per kind
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("sidegrid.qa.runs.v1")!) as { runs: { config: { data: string }; widgets: Record<string, { c: object; ids: string[] }> }[]; baseline: string });
  expect(stored.runs).toHaveLength(1);
  expect(stored.runs[0].config.data).toBe("fixtures");
  expect(Object.keys(stored.runs[0].widgets).sort()).toEqual(["Clock", "CpuMonitor"]);

  // set as baseline: the history row says so
  await view.locator("[data-qa2-run-set-baseline]").click();
  await expect(view.locator("[data-qa2-run-baseline]")).toBeVisible();
  expect((await page.evaluate(() => JSON.parse(localStorage.getItem("sidegrid.qa.runs.v1")!).baseline)) as string).not.toBe("");

  // Export results downloads the run as JSON
  const [download] = await Promise.all([page.waitForEvent("download"), view.locator("[data-qa2-run-export]").click()]);
  expect(download.suggestedFilename()).toMatch(/^qa-run-.*\.json$/);

  // a second run is read against the baseline by finding id
  await checkAll(page);
  await expect(view.locator("[data-qa2-run]")).toHaveCount(2);
  await expect(view.locator("[data-qa2-against-select]")).toHaveValue(/.+/);
  await expect(view.locator("[data-qa2-diff]")).toContainText("+0 new");
  await expect(view.locator("[data-qa2-diff]")).toContainText("0 fixed");
  // nothing changed since: "Only changed" empties the table
  await view.locator("[data-qa2-only-changed]").check();
  await expect(view.locator("[data-qa2-run-row]")).toHaveCount(0);
  // the Kind select and the chips narrow the rows
  await view.locator("[data-qa2-only-changed]").uncheck();
  await view.locator("[data-qa2-run-chip=notes]").click();
  await expect(view.locator("[data-qa2-run-row]")).toHaveCount(0);

  // Open in Sizes leaves for the widget with the run's own Panel
  await view.locator("[data-qa2-run-chip=all]").click();
  await view.locator('[data-qa2-run-row="CpuMonitor"]').hover();
  await view.locator('[data-qa2-run-open="CpuMonitor"]').click();
  await expect(page.locator('[data-qa2-widgets-view="shown"]')).toBeAttached();
  expect(await page.evaluate(() => window.__qa2!.state().w)).toBe("CpuMonitor");
  expect(page.url()).not.toContain("view=runs");
});

test("Settings: a default Look is worn when the address sets none, the address wins, and the thresholds are read-only", async ({ page, qa }) => {
  await ready(page, `${qa.base}/${SMALL}&view=settings`);
  const view = page.locator('[data-qa2-view="settings"]');
  await expect(view).toBeVisible();
  await expect(rail(page, "Settings")).toHaveAttribute("aria-current", "page");
  await expect(view.locator("[data-qa2-unsaved]")).toContainText("No unsaved changes");
  // Data has no default: the page always starts on Fixtures
  await expect(view.locator('[data-qa2-settings-section="defaults"]')).toContainText("Always Fixtures");

  // the thresholds: the engine's values, nothing to edit
  const checks = view.locator('[data-qa2-settings-section="checks"]');
  await expect(checks).toContainText("The same values as report.mjs and the baselines.");
  await expect(checks.locator('[data-qa2-threshold="settle"]')).toContainText("1.5");
  await expect(checks.locator('[data-qa2-threshold="overflow"]')).toContainText("1");
  await expect(checks.locator('[data-qa2-threshold="contrast"]')).toContainText("4.5");
  await expect(checks.locator('[data-qa2-threshold="tiny"]')).toContainText("10");
  expect(await checks.locator("input, select, textarea, button").count()).toBe(0);

  // a change is counted, and discarded
  const look = await view.locator('[data-qa2-default="look"] option').evaluateAll((os) => (os as HTMLOptionElement[]).map((o) => o.value).filter(Boolean)[0]);
  await view.locator('[data-qa2-default="look"]').selectOption(look);
  await expect(view.locator("[data-qa2-unsaved]")).toContainText("1 unsaved change");
  await view.locator("[data-qa2-settings-discard]").click();
  await expect(view.locator("[data-qa2-unsaved]")).toContainText("No unsaved changes");
  expect(await page.evaluate(() => localStorage.getItem("sidegrid.qa.settings.v1"))).toBeNull();

  // Save: the look is kept in the browser
  await view.locator('[data-qa2-default="look"]').selectOption(look);
  await view.locator("[data-qa2-settings-save]").click();
  await expect(view.locator("[data-qa2-unsaved]")).toContainText("No unsaved changes");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("sidegrid.qa.settings.v1")!).look)).toBe(look);

  // an address with no look wears it; one with a look keeps its own
  await ready(page, `${qa.base}/?qa&data=fixtures&w=Clock`);
  expect(await page.evaluate(() => window.__qa2!.state().look)).toBe(look);
  expect(page.url()).toContain(`look=${encodeURIComponent(look)}`);
  expect(await page.evaluate(() => window.__qa2!.state().data)).toBe("fixtures");
  await ready(page, `${qa.base}/?qa&data=fixtures&w=Clock&look=classic`);
  expect(await page.evaluate(() => window.__qa2!.state().look)).toBe("classic");
});

test("Settings: the sections, the shortcuts, the server and a read switched off are kept", async ({ page, qa }) => {
  await ready(page, `${qa.base}/${SMALL}&view=settings`);
  const view = page.locator('[data-qa2-view="settings"]');
  for (const id of ["defaults", "checks", "reads", "notes", "agent", "server", "shortcuts"]) await expect(view.locator(`[data-qa2-settings-nav="${id}"]`)).toBeVisible();
  await view.locator('[data-qa2-settings-nav="shortcuts"]').click();
  await expect(view.locator('[data-qa2-shortcut="Check all"]')).toContainText("C");
  await expect(view.locator("[data-qa2-server-address]")).toContainText(new URL(qa.base).host);
  await expect(view.locator("[data-qa2-notes-path]")).toContainText("qa-notes.json");
  const strip = view.locator('[data-qa2-read="tiny"] [role="switch"]');
  await expect(strip).toHaveAttribute("aria-checked", "true");
  await strip.click();
  await view.locator("[data-qa2-settings-save]").click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("sidegrid.qa.settings.v1")!).reads.tiny)).toBe(false);
});

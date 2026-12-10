import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import type AxeBuilder from "@axe-core/playwright";
import { expect, manifest, test } from "./fixtures";

// axe on the kiosk and the studio's views: no serious or critical WCAG A/AA violation beyond the ones each view is known
// to have today (measured 2026-11-22, Gate 1). A rule that newly fails anywhere fails the spec; fixing one means taking it
// off its view's list, never adding to a list to get to green (AGENTS.md). Automated checks find only some issues.
// Widgets is run on both its tabs. (The old Gauges view was left out: axe's run there failed in Playwright's newPage, not on a rule.)

/** The serious and critical rules each view fails today: accessibility debt, to shrink. */
const KNOWN: Record<string, string[]> = {
  Screens: ["label-content-name-mismatch", "target-size"],
  Edit: ["aria-required-children", "label-content-name-mismatch"],
  Theme: ["label-content-name-mismatch"],
  Library: ["label-content-name-mismatch"],
  Widgets: ["label-content-name-mismatch"],
  "Widgets › Gauges": ["label-content-name-mismatch"],
  "Alerts & Island": ["label-content-name-mismatch"],
  "Data sources": ["label-content-name-mismatch"],
};

/** What shows once a view has loaded: its lazy parts (the Theme's Font row, the editor's canvas) are in before axe looks. */
const READY: Record<string, (page: Page) => Locator> = {
  Screens: (page) => page.getByRole("heading", { name: "Your screens" }),
  Edit: (page) => page.locator("[data-zone-id]").first(),
  Theme: (page) => page.getByRole("combobox", { name: "Font", exact: true }),
  Library: (page) => page.getByRole("button", { name: "Filter", exact: true }),
  Widgets: (page) => page.getByRole("tab", { name: /^Widgets/, selected: true }),
  "Widgets › Gauges": (page) => page.getByRole("tab", { name: /^Gauges/, selected: true }),
  "Alerts & Island": (page) => page.getByRole("heading", { level: 1, name: "Alerts & Island" }),
  "Data sources": (page) => page.getByRole("heading", { level: 1, name: "Data sources" }),
};

/** The ids of the serious and critical rules the page fails now. */
async function seriousRules(makeAxeBuilder: () => AxeBuilder): Promise<string[]> {
  // The gauge thumbnails are sandboxed blob: iframes (tabindex -1, a picture of the gauge): axe's run through them fails in Playwright's newPage, not on a rule.
  const { violations } = await makeAxeBuilder().exclude('iframe[title="SVG gauge"]').analyze();
  return violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id);
}

test("the kiosk has no serious or critical violation", async ({ page, scratch, makeAxeBuilder }) => {
  await page.goto(`${scratch.base}/?kiosk=1&profile=${manifest.profiles.heavy}`);
  await expect(page.locator(manifest.kioskZoneSelector)).toHaveCount(manifest.zones.heavy.length);
  expect(await seriousRules(makeAxeBuilder)).toEqual([]);
});

for (const [view, known] of Object.entries(KNOWN)) {
  test(`studio ${view}: no serious or critical violation beyond the known ones`, async ({ page, scratch, makeAxeBuilder }) => {
    const local = fs.readFileSync(path.join(scratch.dataDir, "config.json"), "utf8");
    await page.addInitScript((value) => localStorage.setItem("infopanel-dashboard:config:v1", value), local);
    await page.goto(`${scratch.base}/?studio=1`);
    const nav = page.getByRole("navigation", { name: "Studio views" });
    const [rail, tab] = view.split(" › ");
    const button = nav.getByRole("button", rail === "Edit" ? { name: /^Edit / } : { name: rail, exact: true });
    await button.click();
    if (tab) await page.getByRole("tablist", { name: "Widgets or gauges" }).getByRole("tab", { name: new RegExp(`^${tab}`) }).click();
    await expect(button).toHaveAttribute("aria-current", "page");
    await expect(READY[view](page)).toBeVisible();
    // a lazy view's placeholder (PageLoading) carries the same title as the view, so READY alone can match it: axe then ran while
    // the view mounted (Data sources on Windows: nested-interactive and target-size, from a page between the two)
    await expect(page.locator("[data-page-loading]")).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);
    expect((await seriousRules(makeAxeBuilder)).filter((id) => !known.includes(id))).toEqual([]);
  });
}

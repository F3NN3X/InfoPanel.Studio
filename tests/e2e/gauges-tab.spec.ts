import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, manifest, test } from "./fixtures";
import type { Scratch } from "../../tools/perf/scratch.mjs";

// Where Gauges went in the declutter: a tab of Widgets, not a sidebar item. The tab pair and its counts, the ⋯ with both imports,
// the remembered tab, an open gauge editor that outlives the page, Older versions, the placed-gauges line and its table, the
// detail's menu and the palette entries. Gauges are seeded through the API on the scratch server; the perf fixture's own
// screens hold a Custom gauge ("CPU gauge") and a ring widget ("GPU Rings") for the placed line.

const post = async (scratch: Scratch, body: object): Promise<{ id: string }> => {
  const made = await fetch(`${scratch.base}/api/library`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Dashboard-Library": "1" },
    body: JSON.stringify({ files: [], ...body }),
  });
  expect(made.ok).toBe(true);
  return (await made.json()) as { id: string };
};

async function seed(scratch: Scratch): Promise<void> {
  const data = { vector: {}, min: 0, max: 100, animationSpeed: 0 };
  const ring = await post(scratch, { kind: "gauge", name: "Saved ring", data });
  await post(scratch, { kind: "gauge", name: "Saved ring (before update)", data, meta: { backupOf: ring.id } });
  await post(scratch, { kind: "gauge", name: "Lost arc (before update)", data, meta: { backupOf: "gone" } });
}

/** The scratch config as it is: the perf fixture has a Custom gauge zone ("CPU gauge") and a GPU Rings widget on its screens. */
const configOf = (scratch: Scratch): string => fs.readFileSync(path.join(scratch.dataDir, "config.json"), "utf8");

async function openStudio(page: Page, scratch: Scratch): Promise<void> {
  await seed(scratch);
  const local = configOf(scratch);
  await page.addInitScript((value) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("infopanel-dashboard:config:v1", value);
  }, local);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`${scratch.base}/?studio=1&profile=${manifest.profiles.light}`);
  await expect(page.getByRole("navigation", { name: "Studio views" })).toBeVisible();
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Studio views" });
const tabs = (page: Page) => page.getByRole("tablist", { name: "Widgets or gauges" });

async function openGauges(page: Page, scratch: Scratch): Promise<void> {
  await openStudio(page, scratch);
  await nav(page).getByRole("button", { name: "Widgets", exact: true }).click();
  await tabs(page).getByRole("tab", { name: /^Gauges/ }).click();
  await expect(page.getByRole("region", { name: "Your gauges" })).toBeVisible();
}

const runCommand = async (page: Page, query: string) => {
  // A popover still closing keeps the page inert, and Ctrl+K with it.
  await expect(page.locator('[role="dialog"], [role="alertdialog"]')).toHaveCount(0);
  await page.keyboard.press("Control+K");
  await page.getByRole("combobox", { name: /command/i }).fill(query);
  await page.keyboard.press("Enter");
};

test("the sidebar has no Gauges, and Ctrl K Gauges opens Widgets on the Gauges tab", async ({ page, scratch }) => {
  await openStudio(page, scratch);
  await expect(nav(page).getByRole("button", { name: "Gauges", exact: true })).toHaveCount(0);
  await runCommand(page, "Gauges");
  await expect(nav(page).getByRole("button", { name: "Widgets", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(tabs(page).getByRole("tab", { name: /^Gauges/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("region", { name: "Your gauges" })).toBeVisible();
});

test("the tab pair counts both tabs, switches, and Widgets remembers the one last used", async ({ page, scratch }) => {
  await openStudio(page, scratch);
  await nav(page).getByRole("button", { name: "Widgets", exact: true }).click();
  const widgetsTab = tabs(page).getByRole("tab", { name: /^Widgets/ });
  const gaugesTab = tabs(page).getByRole("tab", { name: /^Gauges/ });
  await expect(widgetsTab).toHaveAttribute("aria-selected", "true");
  await expect(widgetsTab).toContainText(/\d+/);
  // Presets and the two saved gauges that are not older versions
  await expect(gaugesTab).toContainText(/\d{2}/);
  await expect(page.getByRole("button", { name: /New widget/ })).toBeVisible();

  await gaugesTab.click();
  await expect(gaugesTab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: /New gauge/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /New widget/ })).toHaveCount(0);

  await nav(page).getByRole("button", { name: /^Library/ }).click();
  await nav(page).getByRole("button", { name: "Widgets", exact: true }).click();
  await expect(gaugesTab).toHaveAttribute("aria-selected", "true");

  await page.reload();
  await nav(page).getByRole("button", { name: "Widgets", exact: true }).click();
  await expect(tabs(page).getByRole("tab", { name: /^Gauges/ })).toHaveAttribute("aria-selected", "true");
  await tabs(page).getByRole("tab", { name: /^Widgets/ }).click();
  await expect(page.getByRole("switch", { name: "Third-party code widgets" })).toBeVisible();
});

test("the ⋯ menu has both imports: a widget package picks a file, a gauge opens the Import door", async ({ page, scratch }) => {
  await openGauges(page, scratch);
  await page.getByRole("button", { name: "More: import" }).click();
  await page.getByRole("menuitem", { name: "Import a gauge…" }).click();
  await expect(page.getByRole("dialog", { name: "Import" })).toBeVisible();
  await page.keyboard.press("Escape");

  // From the Gauges tab, a widget package goes to the Widgets tab, which holds the file input.
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "More: import" }).click();
  await page.getByRole("menuitem", { name: "Import a widget package…" }).click();
  await chooser;
  await expect(tabs(page).getByRole("tab", { name: /^Widgets/ })).toHaveAttribute("aria-selected", "true");
});

test("New gauge opens the editor and hides the tab pair, and the editor survives leaving and coming back", async ({ page, scratch }) => {
  await openGauges(page, scratch);
  await page.getByRole("button", { name: /New gauge/ }).click();
  await expect(page.getByRole("textbox", { name: "Gauge name" })).toBeVisible();
  await expect(tabs(page)).toHaveCount(0);

  await nav(page).getByRole("button", { name: /^Library/ }).click();
  await expect(page.getByRole("textbox", { name: "Gauge name" })).toHaveCount(0);
  await nav(page).getByRole("button", { name: "Widgets", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Gauge name" })).toBeVisible();
  await expect(tabs(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Back to Gauges" }).click();
  await expect(tabs(page)).toBeVisible();
});

test("Older versions folds the (before update) copies, opens a list, and Duplicate brings one back", async ({ page, scratch }) => {
  await openGauges(page, scratch);
  const mine = page.getByRole("region", { name: "Your gauges" });
  await expect(mine.getByRole("button", { name: /Saved ring/ })).toHaveCount(1);
  await expect(mine.getByRole("button", { name: /before update/ })).toHaveCount(0);
  await mine.getByRole("button", { name: "2 older versions" }).click();
  const list = page.getByRole("dialog", { name: "Older versions" });
  await expect(list.getByText("A copy of Saved ring")).toBeVisible();
  await expect(list.getByText("Its gauge is not in your library any more")).toBeVisible();
  await list.getByRole("button", { name: "Duplicate Lost arc (before update) as a new gauge" }).click();
  await expect(mine.getByRole("button", { name: /Lost arc \(restored\)/ })).toBeVisible();

  // The same list from a gauge's detail, with its own versions only.
  await mine.getByRole("button", { name: /^Saved ring/ }).click();
  await page.getByRole("complementary", { name: "Gauge details" }).getByRole("button", { name: "1 older version" }).click();
  const own = page.getByRole("dialog", { name: "Older versions of Saved ring" });
  await own.getByRole("button", { name: "Open Saved ring (before update)" }).click();
  await expect(page.getByRole("textbox", { name: "Gauge name" })).toHaveValue("Saved ring (before update)");
});

test("the placed line opens the table, and Edit gauge and Open widget work", async ({ page, scratch }) => {
  await openGauges(page, scratch);
  await expect(page.getByText(/^\d+ gauges and rings on your screens$/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit gauge CPU gauge" })).toHaveCount(0);
  await page.getByRole("button", { name: "View where they are" }).click();
  await expect(page.getByRole("button", { name: "Open widget GPU Rings" })).toBeVisible();
  await page.getByRole("button", { name: "Open widget GPU Rings" }).click();
  await expect(nav(page).getByRole("button", { name: /^Edit/ })).toHaveAttribute("aria-current", "page");

  await nav(page).getByRole("button", { name: "Widgets", exact: true }).click();
  await page.getByRole("button", { name: "View where they are" }).click();
  await page.getByRole("button", { name: "Edit gauge CPU gauge" }).click();
  await expect(page.getByRole("textbox", { name: "Gauge name" })).toHaveValue("CPU gauge");
});

test("the detail has Edit first, Add to canvas, and a menu with Duplicate, Export, Rename and Delete", async ({ page, scratch }) => {
  await openGauges(page, scratch);
  const mine = page.getByRole("region", { name: "Your gauges" });
  await mine.getByRole("button", { name: /^Saved ring/ }).click();
  const detail = page.getByRole("complementary", { name: "Gauge details" });
  await expect(detail.getByText("Placed 0 times").or(detail.getByText("Not placed yet"))).toBeVisible();
  await expect(detail.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(detail.getByRole("button", { name: "Add to canvas" })).toBeVisible();
  await expect(detail.getByText("Preview with")).toBeVisible();

  await detail.getByRole("button", { name: "More gauge actions" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Export .gauge.json" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.gauge\.json$/);

  await detail.getByRole("button", { name: "More gauge actions" }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(mine.getByRole("button", { name: /Saved ring variant/ })).toBeVisible();

  await detail.getByRole("button", { name: "More gauge actions" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  const name = mine.getByRole("textbox", { name: "Gauge name" });
  await name.fill("Renamed ring");
  await name.press("Enter");
  await expect(mine.getByRole("button", { name: /Renamed ring/ })).toBeVisible();

  await detail.getByRole("button", { name: "More gauge actions" }).click();
  await page.getByRole("menuitem", { name: "Delete from library…" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(mine.getByRole("button", { name: /Renamed ring/ })).toHaveCount(0);
});

test("Ctrl K reaches Import a gauge, Import a widget package, Older versions and View where they are", async ({ page, scratch }) => {
  await openStudio(page, scratch);
  await runCommand(page, "Widgets › Import a gauge");
  await expect(page.getByRole("dialog", { name: "Import" })).toBeVisible();
  await page.keyboard.press("Escape");

  await runCommand(page, "Gauges › Older versions");
  await expect(page.getByRole("dialog", { name: "Older versions" })).toBeVisible();
  await page.keyboard.press("Escape");

  await runCommand(page, "Gauges › View where they are");
  await expect(page.getByRole("button", { name: "Open widget GPU Rings" })).toBeVisible();

  const chooser = page.waitForEvent("filechooser");
  await runCommand(page, "Widgets › Import a widget package");
  await chooser;
  await expect(tabs(page).getByRole("tab", { name: /^Widgets/ })).toHaveAttribute("aria-selected", "true");
});

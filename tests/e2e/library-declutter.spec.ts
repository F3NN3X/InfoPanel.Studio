import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, manifest, test } from "./fixtures";
import type { Scratch } from "../../tools/perf/scratch.mjs";

// Where the Library's controls went in the declutter: the tree's groups, Filter, Canvas files, the Clean up popover,
// Select mode, the detail's ⋯ menu and name field, and the palette entries. Items are seeded through the API on the
// scratch server; every test starts with a fresh browser, so the Library opens on All yours.

const H = (c: string) => c.repeat(64);

async function seed(scratch: Scratch): Promise<void> {
  const items = [
    { kind: "image", name: "Aurora blue", meta: { type: "png", width: 1920, height: 550, size: 2_500_000, hash: H("a"), tags: ["Wide", "Dark"] } },
    { kind: "image", name: "Aurora copy", meta: { type: "png", width: 1920, height: 550, size: 2_500_000, hash: H("a"), tags: ["Wide", "Dark"] } },
    { kind: "image", name: "Tiny icon", meta: { type: "png", width: 64, height: 64, size: 2048, hash: H("b"), tags: ["Icon"] } },
    { kind: "canvas", name: "Old profile", data: { format: "infopanel-canvas", version: 1 }, meta: { width: 800, height: 480 } },
    { kind: "canvas", name: "Desk (before update)", data: {}, meta: { width: 800, height: 480, backupOf: "gone", formatVersion: 1 } },
  ];
  for (const item of items) {
    const made = await fetch(`${scratch.base}/api/library`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Dashboard-Library": "1" },
      body: JSON.stringify({ data: {}, files: [], ...item }),
    });
    expect(made.ok).toBe(true);
  }
}

async function openLibrary(page: Page, scratch: Scratch): Promise<void> {
  await seed(scratch);
  const local = fs.readFileSync(path.join(scratch.dataDir, "config.json"), "utf8");
  await page.addInitScript((value) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("infopanel-dashboard:config:v1", value);
  }, local);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`${scratch.base}/?studio=1&profile=${manifest.profiles.light}`);
  await page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: /^Library/ }).click();
  await expect(page.getByRole("heading", { name: "All yours" })).toBeVisible();
}

const tree = (page: Page) => page.getByRole("navigation", { name: "Collections" });
const node = (page: Page, name: string) => tree(page).getByRole("button", { name: new RegExp(`^${name}`) });
const cards = (page: Page) => page.getByRole("option");
const card = (page: Page, name: string) => cards(page).filter({ hasText: name }).first();
const cleanup = (page: Page) => page.getByRole("button", { name: /^Clean up/ });

test("opens on All yours, with the groups Smart, Yours and Built-in, and a dimmed empty node", async ({ page, scratch }) => {
  await openLibrary(page, scratch);
  await expect(node(page, "All yours")).toHaveAttribute("aria-current", "page");
  await expect(tree(page).getByRole("button", { name: /^(Smart|Yours|Built-in)$/ })).toHaveText(["Smart", "Yours", "Built-in"]);
  await expect(node(page, "Videos")).toHaveClass(/text-ui-4/);
  await expect(card(page, "Aurora blue")).toContainText("PNG");
  await expect(card(page, "Aurora blue")).not.toContainText("Not used");
});

test("a folded group and the node last used are remembered", async ({ page, scratch }) => {
  await openLibrary(page, scratch);
  const builtIn = tree(page).getByRole("button", { name: "Built-in", exact: true });
  await expect(builtIn).toHaveAttribute("aria-expanded", "true");
  await builtIn.click();
  await expect(builtIn).toHaveAttribute("aria-expanded", "false");
  await expect(node(page, "Panels")).toBeHidden();
  await node(page, "Images").click();
  await expect(page.getByRole("heading", { name: "Images" })).toBeVisible();

  await page.reload();
  await page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: /^Library/ }).click();
  await expect(page.getByRole("heading", { name: "Images" })).toBeVisible();
  await expect(tree(page).getByRole("button", { name: "Built-in", exact: true })).toHaveAttribute("aria-expanded", "false");
});

test("Filter holds the tags and Used by, and Canvas files swaps the page", async ({ page, scratch }) => {
  await openLibrary(page, scratch);
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("button", { name: "Icon", exact: true }).click();
  await expect(page.getByRole("button", { name: "Filter · 1" })).toBeVisible();
  await expect(card(page, "Tiny icon")).toBeVisible();
  await expect(card(page, "Aurora blue")).toHaveCount(0);
  await page.getByRole("combobox", { name: "Used by" }).selectOption({ index: 1 });
  await expect(page.getByRole("button", { name: "Filter · 2" })).toBeVisible();
  await expect(card(page, "Tiny icon")).toHaveCount(0);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page.keyboard.press("Escape");
  await expect(card(page, "Aurora blue")).toBeVisible();

  const files = page.getByRole("button", { name: /^Canvas files/ });
  await files.click();
  await expect(files).toHaveAttribute("aria-pressed", "true");
  await expect(tree(page)).toHaveCount(0);
  await files.click();
  await expect(tree(page)).toBeVisible();
});

test("Clean up lists Not used, Large files, Duplicates and Older versions, and Update all and Remove these files work", async ({ page, scratch }) => {
  await openLibrary(page, scratch);
  await expect(page.getByText(/not used · /)).toHaveCount(0);
  await cleanup(page).click();
  const popover = page.getByRole("dialog");
  for (const name of [/^Not used/, /^Large files/, /^Duplicates/]) await expect(popover.getByRole("button", { name })).toBeEnabled();
  await expect(popover.getByText("Older versions")).toBeVisible();

  await popover.getByRole("button", { name: /^Large files/ }).click();
  await expect(page.getByRole("heading", { name: "Large files" })).toBeVisible();
  await expect(card(page, "Aurora blue")).toBeVisible();
  await expect(card(page, "Tiny icon")).toHaveCount(0);
  await cleanup(page).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Duplicates/ }).click();
  await expect(page.getByRole("heading", { name: "Duplicates" })).toBeVisible();
  await expect(card(page, "Aurora copy")).toBeVisible();
  await cleanup(page).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Not used/ }).click();
  await expect(page.getByRole("heading", { name: "Not used" })).toBeVisible();
  await expect(card(page, "Tiny icon")).toBeVisible();
  // The node header keeps its own Remove these files….
  await expect(page.getByRole("button", { name: "Remove these files…" })).toBeEnabled();

  await cleanup(page).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Remove these files/ }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel" }).click();

  await cleanup(page).click();
  await page.getByRole("dialog").getByRole("button", { name: "Update all" }).click();
  // Each item updated keeps a backup: Desk's was there, Old profile's is new.
  await expect(node(page, "Screen backups")).toContainText("2");
});

test("Select mode ticks cards and deletes them together", async ({ page, scratch }) => {
  await openLibrary(page, scratch);
  await expect(page.getByText(/ selected$/)).toHaveCount(0);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await card(page, "Aurora copy").click();
  await card(page, "Tiny icon").click();
  await expect(page.getByText("2 selected")).toBeVisible();
  await page.getByRole("button", { name: "Delete…", exact: true }).first().click();
  const confirm = page.getByRole("alertdialog");
  await confirm.getByRole("button", { name: /^Delete 2/ }).click();
  await expect(card(page, "Tiny icon")).toHaveCount(0);
  await expect(card(page, "Aurora copy")).toHaveCount(0);
  await expect(card(page, "Aurora blue")).toBeVisible();
});

test("the detail shows when a card is selected, renames in place, and its ⋯ menu duplicates and removes", async ({ page, scratch }) => {
  await openLibrary(page, scratch);
  await expect(page.getByRole("complementary", { name: "Item details" })).toHaveCount(0);
  await card(page, "Tiny icon").click();
  const detail = page.getByRole("complementary", { name: "Item details" });
  await expect(detail.getByText("PNG · 64 × 64 · 2.0 KB")).toBeVisible();
  await expect(detail.getByText("Not used by any screen")).toBeVisible();
  await expect(detail.getByRole("button", { name: "Set as background" })).toBeVisible();

  const name = detail.getByRole("textbox", { name: "Name" });
  await name.fill("Pixel icon");
  await name.press("Enter");
  await expect(card(page, "Pixel icon")).toBeVisible();

  await detail.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(cards(page).filter({ hasText: "Pixel icon" })).toHaveCount(2);

  await detail.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Remove from library" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove", exact: true }).click();
  await expect(cards(page).filter({ hasText: "Pixel icon" })).toHaveCount(1);
});

test("Ctrl K reaches Clean up, Select mode and the Screen backups node", async ({ page, scratch }) => {
  await openLibrary(page, scratch);
  const run = async (query: string) => {
    // A popover still closing keeps the page inert, and Ctrl+K with it.
    await expect(page.locator('[role="dialog"], [role="alertdialog"]')).toHaveCount(0);
    await page.keyboard.press("Control+K");
    await page.getByRole("combobox", { name: /command/i }).fill(query);
    await page.keyboard.press("Enter");
  };
  await run("Library › Clean up");
  await expect(page.getByRole("dialog").getByRole("button", { name: "Update all" })).toBeVisible();
  await page.keyboard.press("Escape");
  await run("Library › Select mode");
  await expect(page.getByRole("button", { name: "Select", exact: true })).toHaveAttribute("aria-pressed", "true");
  await run("Library › Screen backups");
  await expect(node(page, "Screen backups")).toHaveAttribute("aria-current", "page");
  await expect(card(page, "Desk (before update)")).toBeVisible();
});

test("Screens' Backups row lands on Screen backups", async ({ page, scratch }) => {
  await seed(scratch);
  const local = fs.readFileSync(path.join(scratch.dataDir, "config.json"), "utf8");
  await page.addInitScript((value) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("infopanel-dashboard:config:v1", value);
  }, local);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`${scratch.base}/?studio=1&profile=${manifest.profiles.light}`);
  await page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: /^Screens/ }).click();
  await page.getByRole("button", { name: /^Backups/ }).click();
  await expect(node(page, "Screen backups")).toHaveAttribute("aria-current", "page");
  await expect(card(page, "Desk (before update)")).toBeVisible();
  await expect(card(page, "Old profile")).toHaveCount(0);
});

test("a duplicated Screen backup becomes an InfoPanel profile, not one more backup", async ({ page, scratch }) => {
  await openLibrary(page, scratch);
  await node(page, "Screen backups").click();
  await card(page, "Desk (before update)").click();
  const detail = page.getByRole("complementary", { name: "Item details" });
  await detail.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(node(page, "Screen backups")).toContainText("1");
  await expect(card(page, "Desk (restored)")).toHaveCount(0);
  await node(page, "InfoPanel profiles").click();
  await expect(card(page, "Desk (restored)")).toBeVisible();
});

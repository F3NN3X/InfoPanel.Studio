import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, manifest, test } from "./fixtures";
import type { Scratch } from "../../tools/perf/scratch.mjs";

// Where Screens' controls went in the declutter: the header's ⋯ menu, the Add display popover, a display's ⋯ menu, the
// Show dropdown, the card menu with More ▸ and the Backups row. Each moved control is reached in its new home.

async function openScreens(page: Page, scratch: Scratch): Promise<void> {
  // A returning browser (as in studio-basics): its local copy already names the fake Data API.
  const local = fs.readFileSync(path.join(scratch.dataDir, "config.json"), "utf8");
  await page.addInitScript((value) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("infopanel-dashboard:config:v1", value);
  }, local);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`${scratch.base}/?studio=1&profile=${manifest.profiles.light}`);
  await page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: /^Screens/ }).click();
  await page.getByRole("heading", { name: "Your screens" }).waitFor();
}

const cards = (page: Page) => page.getByRole("list", { name: "Your screens" }).getByRole("listitem");
const card = (page: Page, name: string) => cards(page).filter({ hasText: name }).first();
const saved = async (scratch: Scratch) => JSON.parse(await (await fetch(`${scratch.base}/api/config`)).text()) as { activeProfile?: string; profiles: { id: string }[] };

test("the header's ⋯ menu holds Import, Import .infopanel and Export & back up, and New screen stays the one button", async ({ page, scratch }) => {
  await openScreens(page, scratch);
  await expect(page.getByRole("button", { name: "New screen", exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Import .infopanel" })).toHaveCount(0);
  const menu = () => page.getByRole("button", { name: "Import, export and back up" });

  await menu().click();
  await page.getByRole("menuitem", { name: "Import", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await menu().click();
  await page.getByRole("menuitem", { name: "Import .infopanel" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await menu().click();
  await page.getByRole("menuitem", { name: "Export & back up…" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(menu()).toBeFocused();
});

test("Add display opens a popover with the kiosk address, Copy and Open kiosk view", async ({ page, scratch, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openScreens(page, scratch);
  const add = page.getByRole("region", { name: "Displays" }).getByRole("button", { name: "Add display" });
  await add.click();
  const pop = page.getByRole("dialog", { name: "Add a display" });
  await expect(pop).toContainText("/?kiosk=1");
  await pop.getByRole("button", { name: "Copy" }).click();
  await expect(page.getByText("Kiosk link copied")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("/?kiosk=1");
  const [kiosk] = await Promise.all([context.waitForEvent("page"), pop.getByRole("button", { name: "Open kiosk view" }).click()]);
  await kiosk.waitForLoadState();
  expect(kiosk.url()).toContain("kiosk=1");
});

test("a display's ⋯ menu holds its own actions, with cycling first", async ({ page, scratch, context }) => {
  await openScreens(page, scratch);
  const kiosk = await context.newPage();
  await kiosk.goto(`${scratch.base}/?kiosk=1&display=wall&profile=${manifest.profiles.light}`);
  const row = page.getByRole("region", { name: "Displays" }).getByRole("listitem").filter({ hasText: "wall" });
  await expect(row).toBeVisible();
  await expect(row).toContainText("Live");
  await expect(row).toContainText(/connected .* · cycling/);
  const menu = () => row.getByRole("button", { name: "Display actions, wall" });

  await menu().click();
  await expect(page.getByRole("menuitem").first()).toHaveText(/^(Pause|Resume) cycling$/);
  for (const name of [/rotation settings…$/, /^Dim /, /Dynamic Island on /, /^Reload displays showing /, "Reload all kiosks", "Open kiosk view", "Forget display", "Set up touch"]) {
    await expect(page.getByRole("menuitem", { name })).toBeVisible();
  }
  // The screen is cycling or paused; the item flips it, and the line follows.
  const before = (await row.textContent())?.includes("cycling paused");
  await page.getByRole("menuitem", { name: /^(Pause|Resume) cycling$/ }).click();
  if (before) await expect(row).not.toContainText("cycling paused");
  else await expect(row).toContainText("cycling paused");

  await menu().click();
  await page.getByRole("menuitem", { name: "Set up touch" }).click();
  await expect(page.getByText(/Touch panels need/)).toContainText("Touch panels need the InfoPanel Studio desktop app");

  await menu().click();
  const [popup] = await Promise.all([context.waitForEvent("page"), page.getByRole("menuitem", { name: "Open kiosk view" }).click()]);
  await popup.waitForLoadState();
  expect(popup.url()).toContain("kiosk=1");

  await menu().click();
  await page.getByRole("menuitem", { name: "Forget display" }).click();
  await expect.poll(async () => (await (await fetch(`${scratch.base}/api/control/state`)).text()).includes('"name":"wall"'), { timeout: 5000 }).toBe(false);
});

test("the Show dropdown is one control beside sort, and a link that names InfoPanel sets it", async ({ page, scratch }) => {
  await openScreens(page, scratch);
  await expect(page.getByRole("combobox", { name: "Show" })).toHaveCount(0);
  await page.keyboard.press("Control+K");
  await page.getByRole("combobox", { name: /command/i }).fill("InfoPanel profiles");
  await page.keyboard.press("Enter");
  const show = page.getByRole("combobox", { name: "Show" });
  await expect(show).toHaveText("InfoPanel");
  await expect(page.getByRole("combobox", { name: "Sort screens" })).toBeVisible();
  await show.click();
  await expect(page.getByRole("listbox").getByRole("option")).toHaveText(["All", "Studio", "InfoPanel"]);
  await page.getByRole("listbox").getByRole("option", { name: "All" }).click();
  // With no InfoPanel screen to tell apart, the filter has nothing to say and goes away.
  await expect(show).toHaveCount(0);
  await expect(cards(page)).toHaveCount(Object.keys(manifest.profiles).length);
});

test("the card menu has four groups, and More holds Always open, Move earlier and later and Copy kiosk link", async ({ page, scratch, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openScreens(page, scratch);
  const actions = (name: string) => card(page, name).getByRole("button", { name: "Screen actions" });

  await actions("Perf light").click();
  await expect(page.getByRole("menuitem")).toHaveText(["Open", "Show on display", "Rename", "Duplicate", "Export", "Screen settings…", "More", "Delete"]);
  await expect(page.getByRole("separator")).toHaveCount(3);

  await page.getByRole("menuitem", { name: "More" }).click();
  await expect(page.getByRole("menuitem", { name: /^(Always open this one|Move earlier|Move later|Copy kiosk link)$/ })).toHaveCount(4);
  await page.getByRole("menuitem", { name: "Always open this one" }).click();
  await expect.poll(async () => (await saved(scratch)).activeProfile, { timeout: 5000 }).toBe(manifest.profiles.light);

  const order = async () => (await saved(scratch)).profiles.map((p) => p.id);
  const before = await order();
  await actions("Perf light").click();
  await page.getByRole("menuitem", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Move earlier" }).click();
  await expect.poll(order, { timeout: 5000 }).not.toEqual(before);
  const moved = await order();
  await actions("Perf light").click();
  await page.getByRole("menuitem", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Move later" }).click();
  await expect.poll(order, { timeout: 5000 }).not.toEqual(moved);

  await actions("Perf light").click();
  await page.getByRole("menuitem", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Copy kiosk link" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(`profile=${manifest.profiles.light}`);

  // Open, Rename, Duplicate, Export and Screen settings are top-level rows.
  await actions("Perf light").click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(card(page, "Perf light copy")).toHaveCount(1);
  await actions("Perf light").first().click();
  await page.getByRole("menuitem", { name: "Export" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await actions("Perf light").first().click();
  await page.getByRole("menuitem", { name: "Screen settings…" }).click();
  await expect(page.getByRole("dialog", { name: "Screen settings" })).toBeVisible();
});

test("the Backups row counts the saved profiles and opens the Library on Screen backups", async ({ page, scratch }) => {
  const item = { kind: "canvas", name: "Desk (before update)", data: {}, files: [], meta: { width: 800, height: 480, backupOf: "gone" } };
  const made = await fetch(`${scratch.base}/api/library`, { method: "POST", headers: { "Content-Type": "application/json", "X-Dashboard-Library": "1" }, body: JSON.stringify(item) });
  expect(made.ok).toBe(true);
  await openScreens(page, scratch);
  const row = page.getByRole("button", { name: /^Backups/ });
  await expect(row).toContainText("1 saved (1 backup)");
  await row.click();
  await expect(page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: /^Library/ })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("navigation", { name: "Collections" }).getByRole("button", { name: /^Screen backups/ })).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("Desk (before update)").first()).toBeVisible();
});

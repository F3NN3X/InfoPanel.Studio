import type { Page } from "@playwright/test";
import { expect, saveConfig, test, watchErrors } from "./fixtures";

// The editor canvas (Declutter D2): the floating page bar with 12+ pages, All pages, the Page / Pinned toggle, the bottom
// bar's zoom value, snap toggle and Live / Frozen button, no status bar on a desktop (one on a phone), and a palette
// entry for each control that became menu-only.

const W = 1024;
const H = 600;
const PAGES = 14;
const zone = (id: string) => ({ id, module: "Clock", colStart: 1, rowStart: 1, colSpan: 1, rowSpan: 1, visible: true });
const config = {
  version: 21,
  activeProfile: "desk",
  profiles: [
    {
      id: "desk",
      name: "Desk",
      width: W,
      height: H,
      cols: 2,
      rows: 2,
      fit: "fill",
      padding: 12,
      gap: 12,
      rotate: { enabled: true, seconds: 15 },
      pages: Array.from({ length: PAGES }, (_, i) => ({ id: `p${i + 1}`, name: `Page ${i + 1}`, placements: i === 0 ? [zone("a")] : [] })),
    },
  ],
};

async function openEdit(page: Page, base: string, dataApi: string, size = { width: 1440, height: 900 }) {
  expect((await saveConfig(base, { ...config, dataApiUrl: dataApi })).status).toBe(200);
  await page.setViewportSize(size);
  // the left panel starts collapsed on a first open: Pinned mode's list is in it
  await page.addInitScript(() => localStorage.setItem("studio.editor.leftPanelOpen", "1"));
  await page.goto(`${base}/?studio=1`);
  await page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: /^Edit / }).click();
  await expect(page.locator("[data-zone-id]")).toHaveCount(1);
}

const tabs = (page: Page) => page.getByRole("tablist", { name: "Pages" });
const names = async (page: Page) => (await tabs(page).getByRole("tab").allInnerTexts()).map((t) => t.trim());

test("the page bar holds 14 pages: it scrolls with a fade, keeps the page on the canvas in view, and arrow keys move between tabs", async ({ page, scratch }) => {
  const { errors } = watchErrors(page);
  await openEdit(page, scratch.base, scratch.dataApi);
  const bar = page.getByTestId("page-bar");
  await expect(bar).toBeVisible();
  // it never covers the screen: the canvas starts below it
  const [barBox, screenBox] = await Promise.all([bar.boundingBox(), page.locator("[data-studio-page]").boundingBox()]);
  expect(screenBox!.y).toBeGreaterThanOrEqual(barBox!.y + barBox!.height);
  await expect(page.getByTestId("tabs-fade-end")).toBeVisible();
  await expect(page.getByTestId("tabs-fade-start")).toHaveCount(0);

  // an arrow key from the first tab wraps to the last, which is scrolled into view and selected
  const first = tabs(page).getByRole("tab", { name: "Page 1", exact: true });
  await first.focus();
  await page.keyboard.press("ArrowLeft");
  const last = tabs(page).getByRole("tab", { name: `Page ${PAGES}`, exact: true });
  await expect(last).toHaveAttribute("aria-selected", "true");
  await expect(last).toBeFocused();
  const [list, tab] = await Promise.all([tabs(page).boundingBox(), last.boundingBox()]);
  expect(tab!.x).toBeGreaterThanOrEqual(list!.x);
  expect(tab!.x + tab!.width).toBeLessThanOrEqual(list!.x + list!.width + 1);
  await expect(page.getByTestId("tabs-fade-start")).toBeVisible();
  await expect(page.getByTestId("tabs-fade-end")).toHaveCount(0);

  // and back: Home selects the first
  await page.keyboard.press("Home");
  await expect(first).toHaveAttribute("aria-selected", "true");
  expect(errors).toEqual([]);
});

test("add page from the page bar selects the new page", async ({ page, scratch }) => {
  await openEdit(page, scratch.base, scratch.dataApi);
  await page.getByTestId("page-bar").getByRole("button", { name: "Add page" }).click();
  await expect(tabs(page).getByRole("tab")).toHaveCount(PAGES + 1);
  await expect(tabs(page).getByRole("tab").last()).toHaveAttribute("aria-selected", "true");
});

test("All pages: pick, reorder, rename, icon, duplicate, delete, the pinned layer on thumbnails", async ({ page, scratch }) => {
  const { errors } = watchErrors(page);
  await openEdit(page, scratch.base, scratch.dataApi);
  const open = async () => {
    await page.getByRole("button", { name: "All pages" }).click();
    return page.getByRole("dialog", { name: /^All pages in Desk/ });
  };
  let all = await open();
  await expect(all.getByRole("button", { name: "Page 1", exact: true })).toHaveAttribute("aria-current", "page");
  await all.getByRole("button", { name: "Page 3", exact: true }).click();
  await expect(tabs(page).getByRole("tab", { name: "Page 3", exact: true })).toHaveAttribute("aria-selected", "true");

  // reorder: drag Page 3's card before Page 1's
  const card = (n: number) => all.getByRole("button", { name: `Page ${n}`, exact: true });
  const [from, to] = await Promise.all([card(3).boundingBox(), card(1).boundingBox()]);
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(to!.x + 4, to!.y + to!.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await names(page)).slice(0, 3)).toEqual(["Page 3", "Page 1", "Page 2"]);

  // rename in place
  await all.getByRole("button", { name: "Actions for page Page 2", exact: true }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await all.getByRole("textbox", { name: "Page name" }).fill("Notes");
  await page.keyboard.press("Enter");
  await expect(tabs(page).getByRole("tab", { name: "Notes", exact: true })).toBeVisible();

  // duplicate
  await all.getByRole("button", { name: "Actions for page Notes", exact: true }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(tabs(page).getByRole("tab")).toHaveCount(PAGES + 1);

  // the pinned layer on thumbnails: a studio preference
  const thumbs = all.getByRole("switch", { name: "Show the pinned layer on thumbnails" });
  await expect(thumbs).toHaveAttribute("aria-checked", "true");
  await thumbs.click();
  await expect(thumbs).toHaveAttribute("aria-checked", "false");
  expect(await page.evaluate(() => localStorage.getItem("studio.pinnedThumbs"))).toBe("0");

  // icon: its dialog opens over the page, with All pages put away
  await all.getByRole("button", { name: "Actions for page Page 1", exact: true }).click();
  await page.getByRole("menuitem", { name: "Icon…" }).click();
  await expect(page.getByRole("dialog", { name: /^Icon for Page 1/ })).toBeVisible();
  await page.keyboard.press("Escape");

  // delete: the confirm dialog, then one page fewer
  all = await open();
  await all.getByRole("button", { name: "Actions for page Notes", exact: true }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete page" }).click();
  await expect(tabs(page).getByRole("tab")).toHaveCount(PAGES);
  expect(errors).toEqual([]);
});

test("All pages: Pause and Resume the rotation, and a link to the saved rotation", async ({ page, scratch }) => {
  await openEdit(page, scratch.base, scratch.dataApi);
  await page.getByRole("button", { name: "All pages" }).click();
  const all = page.getByRole("dialog", { name: /^All pages in Desk/ });
  await expect(all.getByRole("status")).toContainText("rotation every 15 s");
  await all.getByRole("button", { name: "Pause rotation" }).click();
  await expect(all.getByRole("status")).toContainText("rotation paused");
  await all.getByRole("button", { name: "Resume rotation" }).click();
  await expect(all.getByRole("status")).toContainText("rotation every 15 s");
  await all.getByRole("button", { name: "Rotation settings" }).click();
  await expect(page.getByRole("dialog", { name: /^All pages/ })).toHaveCount(0);
  // Screens, not Edit, is on now
  await expect(page.locator("[data-studio-page]")).toHaveCount(0);
});

test("Page / Pinned is at the page bar's right end", async ({ page, scratch }) => {
  await openEdit(page, scratch.base, scratch.dataApi);
  const toggle = page.getByTestId("page-bar").getByRole("radiogroup", { name: "Edit the page or the pinned layer" });
  await expect(toggle.getByRole("radio", { name: "Page" })).toBeChecked();
  await toggle.getByRole("radio", { name: "Pinned" }).click();
  await expect(toggle.getByRole("radio", { name: "Pinned" })).toBeChecked();
  await expect(page.getByRole("complementary", { name: "Pinned layer" })).toBeVisible();
  // the pages are the bar's: no strip under the canvas any more
  await expect(page.getByRole("region", { name: /^Pages in / })).toHaveCount(0);
  await expect(tabs(page)).toBeVisible();
});

test("the bottom bar: snap toggle, zoom value fits, Live / Frozen menu", async ({ page, scratch }) => {
  await openEdit(page, scratch.base, scratch.dataApi);
  const snap = page.getByRole("button", { name: "Snap to grid" });
  await expect(snap).toHaveAttribute("aria-pressed", "true");
  await expect(snap).toHaveAttribute("title", /hold Alt to place freely/);
  await snap.click();
  await expect(snap).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Control+z");
  await expect(snap).toHaveAttribute("aria-pressed", "true");

  const fit = page.getByRole("button", { name: /^Fit to the canvas/ });
  await expect(fit).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: /^Zoom in/ }).click();
  await expect(fit).toHaveAttribute("aria-pressed", "false");
  await fit.click();
  await expect(fit).toHaveAttribute("aria-pressed", "true");

  // no Add widget on this bar: the only one is the left panel's header button (declutter D3)
  await expect(page.getByRole("button", { name: "Add widget" })).toHaveCount(1);
  await expect(page.getByRole("complementary").filter({ has: page.getByRole("region", { name: "Layers" }) }).getByRole("button", { name: "Add widget" })).toHaveCount(1);

  // Live data, Freeze for this session, then Go live for this session
  await page.getByRole("button", { name: /^Live data/ }).click();
  await page.getByRole("menuitem", { name: /^Freeze for this session/ }).click();
  await expect(page.getByRole("button", { name: /^Frozen · / })).toBeVisible();
  await page.getByRole("button", { name: /^Frozen · / }).click();
  await page.getByRole("menuitem", { name: /^Go live for this session/ }).click();
  await expect(page.getByRole("button", { name: /^Live data/ })).toBeVisible();
});

test("the status bar is gone on a desktop and stays on a phone, with the save state", async ({ page, scratch }) => {
  await openEdit(page, scratch.base, scratch.dataApi);
  await expect(page.locator("footer")).toHaveCount(0);
  await expect(page.getByTestId("save-chip")).toHaveText("Saved");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("footer").getByRole("status")).toHaveText(/changes saved|Unsaved changes|Offline/);
});

/** Opens Edit, and gives what runs a command from the palette. */
async function openPalette(page: Page, base: string, dataApi: string) {
  await openEdit(page, base, dataApi);
  return async (label: string, option = new RegExp(`^${label}`)) => {
    await page.keyboard.press("Control+k");
    const field = page.getByRole("combobox", { name: "Command" });
    await field.fill(label);
    await page.getByRole("option", { name: option }).first().click();
    await expect(field).toHaveCount(0);
  };
}

// Each palette entry for the canvas controls runs: a test for the pages, one for the canvas and one for the pinned layer (together
// they are seventeen commands, 29 s of the 30 on a slow runner).
test("each palette entry for a page runs", async ({ page, scratch }) => {
  const { errors } = watchErrors(page);
  const run = await openPalette(page, scratch.base, scratch.dataApi);

  await run("Rename screen");
  await expect(page.getByRole("textbox", { name: "Screen name" })).toBeVisible();
  await page.keyboard.press("Escape");

  await run("All pages");
  await expect(page.getByRole("dialog", { name: /^All pages in Desk/ })).toBeVisible();
  await page.keyboard.press("Escape");

  await run("Page icon…");
  await expect(page.getByRole("dialog", { name: /^Icon for Page 1/ })).toBeVisible();
  await page.keyboard.press("Escape");

  await run("Page settings");
  await expect(page.getByRole("complementary", { name: "Inspector" })).toContainText("Page");

  await run("Move page right");
  await expect.poll(async () => (await names(page)).slice(0, 2)).toEqual(["Page 2", "Page 1"]);
  await run("Move page left");
  await expect.poll(async () => (await names(page)).slice(0, 2)).toEqual(["Page 1", "Page 2"]);

  await run("Pause rotation");
  await run("Resume rotation");
  await run("Show on kiosks now");
  expect(errors).toEqual([]);
});

test("each palette entry for the canvas runs", async ({ page, scratch }) => {
  const { errors } = watchErrors(page);
  const run = await openPalette(page, scratch.base, scratch.dataApi);

  await run("Show at 100%");
  await expect(page.getByRole("button", { name: /^Fit to the canvas, zoom 100%/ })).toHaveAttribute("aria-pressed", "false");
  await run("Show rulers");

  await run("Snap to grid off");
  await expect(page.getByRole("button", { name: "Snap to grid" })).toHaveAttribute("aria-pressed", "false");
  await run("Snap to grid on");
  await expect(page.getByRole("button", { name: "Snap to grid" })).toHaveAttribute("aria-pressed", "true");

  expect(errors).toEqual([]);
});

test("each palette entry for the pinned layer runs, and Preview opens the kiosk", async ({ page, scratch }) => {
  const { errors } = watchErrors(page);
  const run = await openPalette(page, scratch.base, scratch.dataApi);

  await run("Edit the pinned layer");
  await expect(page.getByRole("radio", { name: "Pinned" })).toBeChecked();
  await run("Edit the page");
  await expect(page.getByRole("radio", { name: "Page" })).toBeChecked();

  await run("Hide the pinned layer on thumbnails");
  expect(await page.evaluate(() => localStorage.getItem("studio.pinnedThumbs"))).toBe("0");

  // Preview opens the kiosk view in a window of its own
  const [popup] = await Promise.all([page.waitForEvent("popup"), run("Preview", /^Preview.*kiosk view/)]);
  expect(popup.url()).toContain("kiosk");
  expect(errors).toEqual([]);
});

test("the first-edit tip shows until the first edit and its own key keeps it away after", async ({ page, scratch }) => {
  await openEdit(page, scratch.base, scratch.dataApi);
  const tip = page.getByTestId("canvas-tip");
  await expect(tip).toContainText("Click to select");
  await page.getByRole("button", { name: "Snap to grid" }).click();
  await expect(tip).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("studio.canvasTipDismissed"))).toBe("1");
  expect(await page.evaluate(() => localStorage.getItem("studio.tipDismissed"))).toBeNull();
});

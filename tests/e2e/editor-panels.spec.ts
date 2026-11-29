import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, saveConfig, test, watchErrors } from "./fixtures";

// Declutter D3, the editor's panels: Add widget opens the picker as a popover over Layers; Layers has a Pinned group whose
// rows enter Pinned mode and whose eye hides the layer on the page; the widget inspector has a header menu, a preset dropdown,
// a search icon, Advanced under Style, a changed dot that resets its row and a Size & position section; the page inspector has
// the Look card, Reset page and a header menu; the pinned inspector has Pin / Widget tabs, Move all and a header menu.

const W = 1024;
const H = 600;
const zone = (id: string, col: number, row: number, cols = 1, rows = 1, module = "Clock") => ({ id, module, colStart: col, rowStart: row, colSpan: cols, rowSpan: rows, visible: true });
const own = { follow: { colors: false, spacing: false }, values: { accent: "#ff0000" } };
const config = {
  version: 21,
  activeProfile: "desk",
  profiles: [
    {
      id: "desk",
      name: "Desk",
      width: W,
      height: H,
      cols: 4,
      rows: 3,
      fit: "fill",
      padding: 12,
      gap: 12,
      pinned: {
        items: [{ id: "pin-rail", name: "Page rail", edge: "left", mode: "room", thickness: 84, show: "all", visible: true, placement: { id: "rail-w", module: "PageRail", settings: {} } }],
      },
      pages: [
        { id: "one", name: "One", widgetTheme: own, placements: [zone("a", 1, 1, 2, 1), zone("b", 3, 1)] },
        { id: "two", name: "Two", placements: [zone("c", 1, 1), zone("d", 2, 1), zone("e", 4, 3)] },
      ],
    },
  ],
};

type Saved = { profiles: { pinned?: { items: { id: string; at?: unknown; placement: { module: string } }[] }; pages: { id: string; name: string; hidePinned?: boolean; widgetTheme?: { follow?: Record<string, boolean> }; placements: { id: string; module: string; visible: boolean; colSpan: number; rowSpan: number; settings?: Record<string, unknown> }[] }[] }[] };
const saved = async (base: string) => (await (await fetch(`${base}/api/config`)).json()) as Saved;

async function openEdit(page: Page, base: string, dataApi: string, cfg: unknown = config) {
  expect((await saveConfig(base, { ...(cfg as object), dataApiUrl: dataApi })).status).toBe(200);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.addInitScript(() => localStorage.setItem("studio.editor.leftPanelOpen", "1"));
  await page.goto(`${base}/?studio=1`);
  await page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: /^Edit / }).click();
  await expect(page.locator("[data-zone-id]").first()).toBeVisible();
}

/** Select nothing: a click on an empty cell of the page (the rail is pinned at its left edge). */
async function clickBlank(page: Page) {
  const box = (await page.locator("[data-studio-page]").boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.9, box.y + box.height * 0.9);
}

const inspector = (page: Page) => page.getByRole("complementary", { name: "Inspector" });
const popover = (page: Page) => page.getByRole("region", { name: "Add widget" });

test("Add widget opens the picker over Layers: add by click, by a preset from the arrow, in each of the four kinds, and by drag", async ({ page, scratch }) => {
  const { errors } = watchErrors(page);
  await openEdit(page, scratch.base, scratch.dataApi);
  await expect(page.getByRole("tablist", { name: "Left panel" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Layers" })).toBeVisible();
  await expect(popover(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Add widget" }).click();
  await expect(popover(page)).toBeVisible();
  await expect(page.getByRole("combobox", { name: /^Search widgets/ })).toBeFocused();

  // each of the four kinds
  for (const kind of ["Items", "Panels", "Layouts", "Widgets"]) {
    await popover(page).getByRole("tab", { name: kind }).click();
    await expect(popover(page).getByRole("tab", { name: kind })).toHaveAttribute("aria-selected", "true");
  }

  // by click
  await page.getByRole("combobox", { name: /^Search widgets/ }).fill("clock");
  const count = await page.locator("[data-zone-id]").count();
  await page.getByTestId("add-tile").filter({ hasText: "Clock" }).first().click();
  await expect(page.locator("[data-zone-id]")).toHaveCount(count + 1);
  // the picker stays open for the next one
  await expect(popover(page)).toBeVisible();

  // a preset from the arrow
  await page.getByRole("combobox", { name: /^Search widgets/ }).fill("weather");
  const tile = page.getByTestId("add-tile").filter({ hasText: "Weather" }).first();
  await tile.getByTestId("add-presets-toggle").click();
  await page.getByTestId("add-preset").filter({ hasText: "Minimal" }).click();
  await expect(page.locator("[data-zone-id]")).toHaveCount(count + 2);

  // by drag: the popover does not close under the pointer, and the canvas takes the drop
  await page.getByRole("combobox", { name: /^Search widgets/ }).fill("uptime");
  const drag = page.getByTestId("add-tile").filter({ hasText: "Uptime" }).first();
  const canvas = (await page.locator("[data-studio-page]").boundingBox())!;
  await drag.dragTo(page.locator("[data-studio-page]"), { targetPosition: { x: canvas.width * 0.25, y: canvas.height * 0.7 } });
  await expect(popover(page)).toBeVisible();
  await expect(page.locator("[data-zone-id]")).toHaveCount(count + 3);

  // Close, and "/" opens it again with the search focused
  await popover(page).getByRole("button", { name: "Close" }).click();
  await expect(popover(page)).toHaveCount(0);
  await page.keyboard.press("/");
  await expect(popover(page)).toBeVisible();
  await expect(page.getByRole("combobox", { name: /^Search widgets/ })).toBeFocused();
  expect(errors).toEqual([]);
});

test("Layers' Pinned group: a row enters Pinned mode with the item selected, the eye hides the layer on this page", async ({ page, scratch }) => {
  const { errors } = watchErrors(page);
  await openEdit(page, scratch.base, scratch.dataApi);
  const group = page.getByTestId("layers-pinned");
  await expect(group).toContainText("Pinned · every page");
  await expect(group.getByTestId("layers-pinned-row")).toHaveCount(1);

  // the eye hides the layer on this page only (saved as the page's hidePinned)
  await group.getByRole("button", { name: "Hide the pinned layer on One" }).click();
  await page.keyboard.press("Control+s");
  await expect.poll(async () => (await saved(scratch.base)).profiles[0].pages[0].hidePinned, { timeout: 5000 }).toBe(true);
  await group.getByRole("button", { name: "Show the pinned layer on One" }).click();

  // a row switches to Pinned mode with the item selected
  await group.getByTestId("layers-pinned-row").click();
  await expect(page.getByRole("radiogroup", { name: "Edit the page or the pinned layer" }).getByRole("radio", { name: "Pinned" })).toBeChecked();
  await expect(inspector(page).getByRole("heading", { name: "Page rail" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("the widget inspector: header menu, size and cell, search icon, Advanced under Style, Size & position", async ({ page, scratch }) => {
  const { errors } = watchErrors(page);
  await openEdit(page, scratch.base, scratch.dataApi);
  await page.locator('[data-zone-id="b"]').click();
  await expect(page.getByTestId("inspector-kind")).toHaveText("1 × 1 · column 3, row 1");

  // C / R / W / H are a collapsed section at the bottom of Content
  await expect(page.getByTestId("inspector-place")).toHaveCount(0);
  await inspector(page).getByRole("button", { name: /^Size & position/ }).click();
  const w = page.getByRole("textbox", { name: "W", exact: true });
  await w.fill("2");
  await w.press("Enter");
  await expect(page.getByTestId("inspector-kind")).toHaveText("2 × 1 · column 3, row 1");
  // Hide and Duplicate are in the header menu now
  await expect(inspector(page).getByRole("button", { name: /^Duplicate/ })).toHaveCount(0);
  await inspector(page).getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: /^Duplicate/ }).click();
  await expect(page.locator("[data-zone-id]")).toHaveCount(3);
  await page.locator('[data-zone-id="b"]').click();
  await inspector(page).getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: /^Hide/ }).click();
  await expect(page.locator('[data-testid="layers-row"][data-hidden]')).toHaveCount(1);
  await clickBlank(page);
  await page.keyboard.press("Control+z");
  await expect(page.locator('[data-testid="layers-row"][data-hidden]')).toHaveCount(0);
  await page.locator('[data-zone-id="b"]').click();

  // search icon: expands into the field, finds a setting from any tab, Esc puts the tabs back
  await inspector(page).getByRole("button", { name: "Search settings" }).click();
  const field = inspector(page).getByRole("textbox", { name: "Search settings" });
  await expect(field).toBeFocused();
  await field.fill("accent");
  await expect(inspector(page).getByText(/matching settings?/)).toBeVisible();
  await field.fill("");
  await field.press("Escape");
  await expect(inspector(page).getByRole("tablist")).toBeVisible();

  // Advanced is under Style
  await expect(inspector(page).getByRole("button", { name: /^Advanced/ })).toHaveCount(0);
  await inspector(page).getByRole("tab", { name: /^Style/ }).click();
  await expect(inspector(page).getByRole("button", { name: /^Advanced/ })).toBeVisible();
  await inspector(page).getByRole("tab", { name: /^Content/ }).click();

  expect(errors).toEqual([]);
});

test("the preset dropdown holds the presets, the size checkbox and Save as preset; a changed dot resets its row", async ({ page, scratch }) => {
  const { errors } = watchErrors(page);
  const local = fs.readFileSync(path.join(scratch.dataDir, "config.json"), "utf8");
  await page.addInitScript((value) => localStorage.setItem("infopanel-dashboard:config:v1", value), local);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.addInitScript(() => localStorage.setItem("studio.editor.leftPanelOpen", "1"));
  await page.goto(`${scratch.base}/?studio=1`);
  await page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: /^Edit / }).click();
  await page.locator('[data-zone-id="perf-weather"]').click();

  const row = page.getByTestId("inspector-presets");
  await row.getByRole("button", { name: /^Preset: / }).click();
  const menu = page.getByTestId("preset-menu");
  await expect(menu.getByRole("checkbox", { name: "Also use the preset's size" })).toBeVisible();
  await menu.getByRole("checkbox", { name: "Also use the preset's size" }).check();
  await menu.getByRole("radio", { name: "Week" }).click();
  await expect(row.getByRole("button", { name: "Preset: Week" })).toBeVisible();
  await expect(page.getByTestId("inspector-kind")).toContainText("5 × 2");

  // Save as preset is inside the dropdown too
  await row.getByRole("button", { name: /^Preset: / }).click();
  await page.getByTestId("preset-save-menu").click();
  const name = row.getByLabel("Preset name");
  await name.fill("My week");
  await name.press("Enter");
  await row.getByRole("button", { name: /^Preset: / }).click();
  await expect(page.getByTestId("saved-preset")).toContainText("My week");
  await page.keyboard.press("Escape");

  // a changed dot on the Style tab, and the row's dot puts the value back to the theme
  const marked = inspector(page).getByRole("tab").filter({ has: page.getByRole("img", { name: /changed/ }) });
  await expect(marked.first()).toBeVisible();
  await expect(marked.first()).not.toContainText(/\d/);
  await marked.first().click();
  const dots = inspector(page).getByRole("button", { name: /^Reset .* to the theme$/ });
  const before = await dots.count();
  if (before > 0) {
    await dots.first().click();
    await expect(dots).toHaveCount(before - 1);
  }
  expect(errors).toEqual([]);
});

test("the page inspector: Size is read-only, the Look card counts sections, Reset page is one undo step, Edit in Theme is page-scoped, the header menu duplicates and deletes", async ({ page, scratch }) => {
  const { errors } = watchErrors(page);
  await openEdit(page, scratch.base, scratch.dataApi);
  // nothing selected: the page inspector
  await clickBlank(page);
  await expect(inspector(page).getByText("Page · One")).toBeVisible();
  await expect(inspector(page).getByRole("combobox", { name: "Size" })).toHaveCount(0);
  await expect(page.getByTestId("page-size")).toHaveText(`${W} × ${H}`);
  await expect(page.getByTestId("page-look-count")).toHaveText("2 sections set on this page");

  await inspector(page).getByRole("button", { name: "Reset page" }).click();
  await expect(page.getByTestId("page-look-count")).toHaveText("Follows Desk completely");
  await clickBlank(page);
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("page-look-count")).toHaveText("2 sections set on this page");
  await inspector(page).getByRole("button", { name: "Reset page" }).click();
  await page.keyboard.press("Control+s");
  await expect.poll(async () => Object.values((await saved(scratch.base)).profiles[0].pages[0].widgetTheme?.follow ?? {}).includes(false), { timeout: 5000 }).toBe(false);

  // header menu
  await inspector(page).getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Duplicate page" }).click();
  await expect(page.getByRole("tablist", { name: "Pages" }).getByRole("tab")).toHaveCount(3);
  await inspector(page).getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Delete page" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete page" }).click();
  await expect(page.getByRole("tablist", { name: "Pages" }).getByRole("tab")).toHaveCount(2);

  // Edit in Theme opens Theme scoped to the page
  await page.getByRole("tablist", { name: "Pages" }).getByRole("tab", { name: /^One/ }).click();
  await clickBlank(page);
  await inspector(page).getByRole("button", { name: "Edit in Theme ↗" }).click();
  await expect(page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: /^Theme/ })).toHaveAttribute("aria-current", "page");
  // the page's own scope: it follows the screen (Reset page ran), with the way to give it its own theme
  await expect(page.getByText("One follows Desk")).toBeVisible();
  expect(errors).toEqual([]);
});

test("the pinned inspector: Pin / Widget tabs, Move all, and the ⋯ menu's Unpin and Delete", async ({ page, scratch }) => {
  const { errors } = watchErrors(page);
  // page one's wide widget is pinned in place; page two has two widgets under its cells
  await openEdit(page, scratch.base, scratch.dataApi);
  await page.locator('[data-zone-id="a"]').click({ button: "right" });
  await page.getByTestId("layer-menu").getByRole("menuitem", { name: "Pin here" }).click();
  await page.getByTestId("layers-pinned").getByRole("button", { name: "Pin a widget" }).waitFor();
  await page.getByTestId("layers-pinned-row").filter({ hasText: "Clock" }).click();

  // Pin / Widget tabs
  const tabs = inspector(page).getByRole("tablist", { name: "Pinned widget" });
  await expect(tabs.getByRole("tab", { name: "Pin" })).toHaveAttribute("aria-selected", "true");
  await expect(inspector(page).getByLabel("Name")).toBeVisible();
  await tabs.getByRole("tab", { name: "Widget" }).click();
  await expect(tabs.getByRole("tab", { name: "Widget" })).toHaveAttribute("aria-selected", "true");
  await expect(inspector(page).getByLabel("Name")).toHaveCount(0);
  await tabs.getByRole("tab", { name: "Pin" }).click();

  // the covered widgets on page two, each with Move, and Move all as one step
  const note = inspector(page).getByRole("note", { name: "Conflicts" });
  await expect(note.getByRole("button", { name: /^Move .* on / })).toHaveCount(2);
  await note.getByRole("button", { name: "Move all" }).click();
  await expect(note).toHaveCount(0);
  await page.keyboard.press("Control+s");
  await expect.poll(async () => (await saved(scratch.base)).profiles[0].pages[1].placements.filter((p) => p.colSpan === 1).length, { timeout: 5000 }).toBe(3);

  // ⋯: Unpin puts it back on the page; Delete removes a pin
  await inspector(page).getByRole("button", { name: "More" }).click();
  await expect(page.getByRole("menuitem", { name: "Use on every profile of this size" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Unpin" }).click();
  await expect(page.locator("[data-zone-id]")).toHaveCount(2);
  await page.getByTestId("layers-pinned-row").filter({ hasText: "Page rail" }).click();
  await inspector(page).getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.keyboard.press("Control+s");
  await expect.poll(async () => (await saved(scratch.base)).profiles[0].pinned?.items.length ?? 0, { timeout: 5000 }).toBe(0);
  expect(errors).toEqual([]);
});

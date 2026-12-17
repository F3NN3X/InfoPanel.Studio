import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, installSamplePack, makePack, manifest, saveConfig, test, watchErrors } from "./fixtures";

// No pack ships with the app: the sample packs this spec wears (tests/fixtures/packs/sample) are user packs of its server.
test.beforeEach(async ({ scratch }) => {
  for (const id of ["term"]) await installSamplePack(scratch.base, id);
});

// Theme's page after the declutter (D5): Customise is the page and Browse a view its button opens; the header's ⋯ holds Import a
// pack, Save as new theme, Update, Rename, Duplicate, Apply to other screens… and Lock all; the theme card has Reset and Change;
// Basics holds Font and Background (with Keep my background); Advanced has a row per group with its lock; the preview has a corner
// zoom and one line for the widgets that set their own look.

const { light, heavy } = manifest.profiles;

const storedConfig = async (base: string) => (await fetch(`${base}/api/config`)).json();
const storedScreen = async (base: string, id = light) => (await storedConfig(base)).profiles.find((p: { id: string }) => p.id === id);
const openTheme = async (page: Page, base: string) => {
  await page.goto(`${base}/?studio=1&profile=${light}`);
  await page.getByRole("button", { name: "Theme", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Browse themes/ })).toBeVisible();
};
const menu = (page: Page) => page.getByRole("button", { name: "Theme actions" });
const item = async (page: Page, name: string | RegExp) => {
  await menu(page).click();
  await page.getByRole("menuitem", { name }).click();
};
const basics = (page: Page) => page.getByRole("region", { name: "Basics" });

test("Browse themes opens Browse, Back to Customise returns, and the theme card's Change opens it too", async ({ page, scratch }) => {
  const { errors } = watchErrors(page);
  await openTheme(page, scratch.base);
  await expect(page.getByRole("tab")).toHaveCount(0);
  await page.getByRole("button", { name: /^Browse themes/ }).click();
  await expect(page.getByRole("complementary", { name: "Theme detail" })).toBeVisible();
  // the installed pack's card can come before the gallery's, which load on their own: wait for them
  await expect.poll(() => page.locator("[data-look-card]").count()).toBeGreaterThan(5);
  await page.getByRole("button", { name: "Back to Customise" }).click();
  await expect(page.getByRole("region", { name: "Preview" })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Theme detail" })).toHaveCount(0);
  await page.getByRole("complementary", { name: "Theme", exact: true }).getByRole("button", { name: "Change", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Theme detail" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("Browse has one filter row: the kind filter and a Style dropdown, All styles first", async ({ page, scratch }) => {
  await openTheme(page, scratch.base);
  // every theme loads on its own: the Browse themes button counts them all, so wait for that many cards. The installed Term
  // sample pack is counted once the server's list and its files are read, which takes a slow runner longer than the default 5 s:
  // Classic, the 13 skins and it
  await expect(page.getByRole("button", { name: /^Browse themes/ })).toHaveText(/\D15$/, { timeout: 20_000 });
  const all = Number((await page.getByRole("button", { name: /^Browse themes/ }).innerText()).replace(/\D/g, ""));
  await page.getByRole("button", { name: /^Browse themes/ }).click();
  await expect(page.getByRole("radiogroup", { name: "Filter themes" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Filter by tag" })).toHaveCount(0);
  await expect(page.locator("[data-look-card]")).toHaveCount(all);
  // the count is right with the pack in it, not with something else in its place
  await expect(page.locator('[data-look-card="term"]')).toHaveCount(1);
  await page.getByRole("combobox", { name: "Style" }).click();
  await expect(page.getByRole("option").first()).toHaveText("All styles");
  await page.getByRole("option", { name: "Gaming" }).click();
  await expect(page.locator('[data-look-card="hud"]')).toBeVisible();
  expect(await page.locator("[data-look-card]").count()).toBeLessThan(all);
  await page.getByRole("combobox", { name: "Style" }).click();
  await page.getByRole("option", { name: "All styles" }).click();
  await expect(page.locator("[data-look-card]")).toHaveCount(all);
  // the installed Term sample pack under Installed, beside Favourites, apart from the built-in themes
  await page.getByRole("radio", { name: /^Installed/ }).click();
  await expect(page.getByRole("region", { name: "Installed" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Installed" }).locator('[data-look-card="term"]')).toBeVisible();
  await expect(page.getByRole("region", { name: "Built-in themes" })).toHaveCount(0);
  await page.getByRole("radio", { name: /^Built-in/ }).click();
  await expect(page.getByRole("region", { name: "Built-in themes" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Installed" })).toHaveCount(0);
});

test("⋯ › Import a pack works from Customise, and shows the report there", async ({ page, scratch }) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sidegrid-theme-panel-pack-"));
  try {
    await openTheme(page, scratch.base);
    await expect(page.getByRole("region", { name: "Import a pack" })).toHaveCount(0);
    const hostile = makePack(tmp, "bad", (dir) => fs.writeFileSync(path.join(dir, "assets", "hazard.svg"), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'));
    await menu(page).click();
    await page.getByRole("menuitem", { name: "Import a pack" }).click();
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("menuitem", { name: "Import a folder" }).click();
    await (await chooser).setFiles(hostile);
    await expect(page.getByRole("region", { name: "Import a pack" }).locator("[data-pack-report]")).toContainText("can't be imported");
    // still on Customise
    await expect(page.getByRole("region", { name: "Preview" })).toBeVisible();
    // the importer's chrome (the script switch) is Browse's, not Customise's
    await expect(page.locator("[data-pack-scripts]")).toHaveCount(0);
    await page.getByRole("button", { name: /^Browse themes/ }).click();
    await expect(page.locator("[data-pack-scripts]")).toBeVisible();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("⋯ › Save as new theme, Update, Rename, Duplicate and Delete", async ({ page, scratch }) => {
  const { errors } = watchErrors(page);
  await openTheme(page, scratch.base);
  const saved = async () => ((await storedConfig(scratch.base)).appearancePresets ?? []) as { id: string; name: string }[];

  await item(page, "Save as new theme");
  const field = page.getByRole("textbox", { name: "Theme name" });
  await field.fill("E2E theme");
  await field.press("Enter");
  await expect(page.getByText('Saved "E2E theme".')).toBeVisible();
  await expect.poll(async () => (await saved()).map((p) => p.name)).toEqual(["E2E theme"]);

  // a change to the theme's parts (corners here) makes the card count it and offer Update; Update writes it back
  await basics(page).getByRole("group", { name: "Corners" }).getByRole("slider").press("ArrowRight");
  const card = page.locator('[data-nav-section="theme"]');
  await expect(card.getByText(/^1 change$/)).toBeVisible();
  await card.getByRole("button", { name: "Update E2E theme" }).click();
  await expect(card.getByText(/\d changes?$/)).toHaveCount(0);

  await item(page, "Rename");
  const rename = page.getByRole("textbox", { name: "Theme name" });
  await rename.fill("Renamed theme");
  await rename.press("Enter");
  await expect.poll(async () => (await saved()).map((p) => p.name)).toEqual(["Renamed theme"]);

  await item(page, "Duplicate");
  await expect.poll(async () => (await saved()).length).toBe(2);

  await item(page, "Delete");
  await expect.poll(async () => (await saved()).length).toBe(1);
  expect(errors).toEqual([]);
});

test("⋯ › Apply to other screens… and Lock all", async ({ page, scratch }) => {
  await openTheme(page, scratch.base);
  await item(page, "Save as new theme");
  const field = page.getByRole("textbox", { name: "Theme name" });
  await field.fill("Shared");
  await field.press("Enter");
  await expect.poll(async () => ((await storedConfig(scratch.base)).appearancePresets ?? []).length).toBe(1);

  await item(page, "Apply to other screens…");
  const others = page.getByRole("group", { name: "Other screens" });
  const heavyName = (await storedScreen(scratch.base, heavy)).name as string;
  await others.getByRole("checkbox", { name: new RegExp(heavyName) }).check();
  await others.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("status").filter({ has: page.getByRole("button", { name: "Undo" }) })).toContainText("Shared applied to 2 screens.");
  await expect.poll(async () => (await storedScreen(scratch.base, heavy)).appliedTheme?.name).toBe("Shared");

  await item(page, "Lock all");
  await expect.poll(async () => Object.values((await storedScreen(scratch.base)).widgetTheme?.locks ?? {}).filter(Boolean).length).toBeGreaterThan(0);
  await menu(page).click();
  await expect(page.getByRole("menuitem", { name: /^Unlock all/ })).toBeVisible();
});

test("the theme card counts changes, with Reset and Change", async ({ page, scratch }) => {
  await openTheme(page, scratch.base);
  // a theme applied from Browse is what Reset goes back to
  await page.getByRole("button", { name: /^Browse themes/ }).click();
  await page.locator('[data-look-card="term"]').click();
  await page.getByRole("complementary", { name: "Theme detail" }).getByRole("button", { name: /^Apply to/ }).click();
  await page.getByRole("button", { name: "Back to Customise" }).click();
  const card = page.locator('[data-nav-section="theme"]');
  await basics(page).getByRole("group", { name: "Accent" }).getByRole("button", { name: "Violet" }).click();
  await expect(card.getByText(/^\d+ changes?$/)).toBeVisible();
  await card.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(card.getByText(/\d changes?$/)).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Reset", exact: true })).toHaveCount(0);
});

test("Basics has Font and Background, and Keep my background is in the Background picker", async ({ page, scratch }) => {
  const { errors } = watchErrors(page);
  await openTheme(page, scratch.base);
  for (const label of ["Accent", "Mode", "Cards", "Corners", "Density", "Font", "Background"]) await expect(basics(page).getByRole("group", { name: label })).toBeVisible();
  // Font: a list, written to the screen
  const font = basics(page).getByRole("combobox", { name: "Font" });
  const before = await font.inputValue();
  const next = await font.locator("option").evaluateAll((os, current) => (os as HTMLOptionElement[]).map((o) => o.value).find((v) => v !== current), before);
  await font.selectOption(next as string);
  await expect.poll(async () => (await storedScreen(scratch.base)).font).toBe(next);
  // Background: Change opens the picker, which holds Keep my background
  await basics(page).getByRole("button", { name: "Change background" }).click();
  const keep = page.getByRole("switch", { name: "Keep my background" });
  await expect(keep).toBeVisible();
  const was = await keep.getAttribute("aria-checked");
  await keep.click();
  await expect(keep).toHaveAttribute("aria-checked", was === "true" ? "false" : "true");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(basics(page)).toBeVisible();
  // the old "In this theme" section is gone
  await expect(page.getByRole("region", { name: "In this theme" })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("Advanced has a row per group, one opens, and its lock shows on hover and stays when on", async ({ page, scratch }) => {
  await openTheme(page, scratch.base);
  const panel = page.getByRole("complementary", { name: "Theme", exact: true });
  await expect(panel.getByText("Advanced", { exact: true })).toBeVisible();
  for (const row of ["colors", "type", "spacing", "surface", "format", "thresholds", "motion", "burnin", "css"]) await expect(panel.locator(`[data-nav-section="${row}"]`)).toHaveCount(1);
  await expect(panel.locator('[data-nav-section="burnin"]')).toContainText("Burn-in care");
  const colors = panel.locator('[data-nav-section="colors"]');
  const toggle = colors.locator("header").getByText("Colors", { exact: true });
  await toggle.click();
  await expect(colors.getByRole("button", { name: /Colors/ }).first()).toHaveAttribute("aria-expanded", "true");
  await colors.locator("header").hover();
  await colors.getByRole("button", { name: "Lock" }).click();
  const locked = colors.getByRole("button", { name: "Locked" });
  await expect(locked).toBeVisible();
  await expect(locked).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await storedScreen(scratch.base)).widgetTheme?.locks?.colors).toBeTruthy();
  await locked.click();
  await expect(colors.getByRole("button", { name: "Lock" })).toHaveCount(1);
});

test("the preview has a corner zoom, a line for widgets that set their own look with Make it follow, and the click-a-widget tip", async ({ page, scratch }) => {
  const config = JSON.parse(fs.readFileSync(path.join(scratch.dataDir, "config.json"), "utf8"));
  const zoneId = manifest.zones.light[0];
  config.profiles = config.profiles.map((p: { id: string; pages: { placements: { id: string }[] }[] }) =>
    p.id === light
      ? { ...p, pages: p.pages.map((pg, i) => (i === 0 ? { ...pg, placements: pg.placements.map((z) => (z.id === zoneId ? { ...z, settings: { ...(z as { settings?: object }).settings, accent: "#ff0000" }, follow: { colors: false } } : z)) } : pg)) }
      : p
  );
  expect((await saveConfig(scratch.base, config)).ok).toBe(true);
  await page.addInitScript((value) => localStorage.setItem("infopanel-dashboard:config:v1", value), JSON.stringify(config));
  await openTheme(page, scratch.base);
  const preview = page.getByRole("region", { name: "Preview" });

  // zoom: a small group in the preview, not in its header row
  const zoom = preview.getByRole("group", { name: "Preview zoom" });
  await expect(zoom).toBeVisible();
  const value = zoom.getByRole("button", { name: /%$/ });
  const fit = await value.innerText();
  await zoom.getByRole("button", { name: "Zoom out" }).click();
  await expect(value).not.toHaveText(fit);
  await zoom.getByRole("button", { name: "Fit" }).click();
  await expect(value).toHaveText(fit);
  await expect(zoom.getByRole("button", { name: "Fit" })).toHaveAttribute("aria-pressed", "true");

  // the tip, then the line: tags toggled from it, Make it follow takes it away
  await expect(preview.getByTestId("context-tip")).toContainText("Click a widget to see what it changes.");
  await expect(preview.getByText("1 widget sets its own look")).toBeVisible();
  await preview.getByRole("button", { name: "hide tags" }).click();
  await expect(preview.getByRole("button", { name: "show tags" })).toBeVisible();
  await preview.getByRole("button", { name: "Make it follow" }).click();
  await expect(preview.getByText(/sets? (its|their) own look/)).toHaveCount(0);
});

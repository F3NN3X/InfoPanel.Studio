import type { Page } from "@playwright/test";
import { expect, installSamplePack, manifest, test, watchErrors } from "./fixtures";

// No pack ships with the app: the sample packs this spec wears (tests/fixtures/packs/sample) are user packs of its server.
test.beforeEach(async ({ scratch }) => {
  for (const id of ["term"]) await installSamplePack(scratch.base, id);
});

// The theme strip under Theme's preview, and the theme favourites: a click previews, Enter applies (Undo takes it back),
// the arrows walk the cards; a star puts a theme first in the strip and under Browse > Favourites, survives a reload (the
// server keeps it, never the config), and the palette offers the favourite entries.

const { light } = manifest.profiles;
const KEY = "studio.themeFavourites";

const storedScreen = async (base: string) => {
  const config = await (await fetch(`${base}/api/config`)).json();
  return config.profiles.find((p: { id: string }) => p.id === light);
};
const openTheme = async (page: Page, base: string) => {
  await page.goto(`${base}/?studio=1&profile=${light}`);
  await page.getByRole("button", { name: "Theme", exact: true }).click();
  await expect(page.getByRole("group", { name: "Themes" })).toBeVisible();
  // The installed Term pack joins the strip once the server's list and its files are read, which takes a slow runner longer
  // than the default 5 s (the strip shows the app's own themes meanwhile).
  await expect(strip(page).locator('[data-look-card="term"]')).toBeVisible({ timeout: 20_000 });
};
const strip = (page: Page) => page.getByRole("group", { name: "Themes" });
const cardIds = (page: Page) => strip(page).locator("[data-look-card]").evaluateAll((els) => els.map((e) => e.getAttribute("data-look-card")));
/** Ctrl K: type the query, take the option. */
const palette = async (page: Page, query: string, option: RegExp) => {
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Command" }).fill(query);
  await page.getByRole("option", { name: option }).first().click();
};
const prefs = async (base: string) => (await (await fetch(`${base}/api/studio-prefs`)).json()) as Record<string, unknown>;

test("the strip lists themes under the preview, the arrows walk them, a click previews and Enter applies with Undo", async ({ page, scratch }) => {
  const { errors } = watchErrors(page);
  await openTheme(page, scratch.base);
  const ids = await cardIds(page);
  expect(ids.length).toBeGreaterThan(5);
  await expect(strip(page).getByRole("button", { name: /^Browse all \d+/ })).toBeVisible();
  await expect(strip(page).getByRole("button", { name: /, applied$/ })).toHaveCount(1);

  // The arrows move focus from card to card.
  await strip(page).locator("[data-look-card]").first().focus();
  await page.keyboard.press("ArrowRight");
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-look-card"))).toBe(ids[1]);
  await page.keyboard.press("ArrowLeft");
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-look-card"))).toBe(ids[0]);
  // The cards are a grid: Down goes a row down, to the card under this one, and Up back.
  const cols = await strip(page).locator("[data-look-card]").evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().top === els[0].getBoundingClientRect().top).length);
  if (ids.length > cols) {
    await page.keyboard.press("ArrowDown");
    expect(await page.evaluate(() => document.activeElement?.getAttribute("data-look-card"))).toBe(ids[cols]);
    await page.keyboard.press("ArrowUp");
    expect(await page.evaluate(() => document.activeElement?.getAttribute("data-look-card"))).toBe(ids[0]);
  }

  // A click previews, and the config is not touched until Enter.
  const before = JSON.stringify(await storedScreen(scratch.base));
  await strip(page).locator('[data-look-card="term"]').click();
  const bar = page.getByRole("region", { name: "Theme preview" });
  await expect(bar).toContainText("Previewing Term on");
  expect(JSON.stringify(await storedScreen(scratch.base))).toBe(before);
  await page.keyboard.press("Enter");
  await expect(bar).toHaveCount(0);
  await expect.poll(async () => (await storedScreen(scratch.base))?.widgetTheme?.values?.lookId).toBe("term");
  await expect(strip(page).locator('[data-look-card="term"]')).toHaveAccessibleName(/applied/);

  // One Undo takes the whole apply back.
  await page.getByRole("status").filter({ has: page.getByRole("button", { name: "Undo" }) }).getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => JSON.stringify(await storedScreen(scratch.base))).toBe(before);
  expect(errors).toEqual([]);
});

test("Esc cancels a strip preview, and Browse all opens Browse themes", async ({ page, scratch }) => {
  await openTheme(page, scratch.base);
  await strip(page).locator('[data-look-card="term"]').click();
  const bar = page.getByRole("region", { name: "Theme preview" });
  await expect(bar).toContainText("Previewing Term on");
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
  await strip(page).getByRole("button", { name: /^Browse all/ }).click();
  await expect(page.getByRole("button", { name: "Back to Customise" })).toBeVisible();
});

test("a starred theme is first in the strip and under Browse > Favourites, and stays after a reload", async ({ page, scratch }) => {
  test.setTimeout(60_000); // draws the whole theme gallery, and again after the reload: 15 to 23 s on CI's runners, which have no graphics card
  const { errors } = watchErrors(page);
  await openTheme(page, scratch.base);
  const star = strip(page).getByRole("button", { name: "Favourite Term" });
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await strip(page).locator('[data-look-card="term"]').hover();
  await star.click();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  expect((await cardIds(page))[0]).toBe("term");

  // The server has it (and the config does not).
  await expect.poll(async () => (await prefs(scratch.base))[KEY]).toEqual(["term"]);
  expect(JSON.stringify(await (await fetch(`${scratch.base}/api/config`)).json())).not.toContain("themeFavourites");

  // Browse: a Favourites filter and group.
  await page.getByRole("button", { name: /Browse themes/ }).click();
  await page.getByRole("radio", { name: /^Favourites/ }).click();
  await expect(page.getByRole("region", { name: "Favourites" }).locator('[data-look-card="term"]')).toBeVisible();
  await expect(page.locator("[data-look-card]")).toHaveCount(1);

  // A reload, with this browser's copy gone: the server's list brings it back.
  await page.evaluate((key) => localStorage.removeItem(key), KEY);
  await openTheme(page, scratch.base);
  await expect.poll(async () => (await cardIds(page))[0]).toBe("term");
  expect(errors).toEqual([]);

  // Unstarring takes it out of the list.
  await strip(page).locator('[data-look-card="term"]').hover();
  await strip(page).getByRole("button", { name: "Favourite Term" }).click();
  await expect.poll(async () => (await prefs(scratch.base))[KEY]).toEqual([]);
});

test("Ctrl K favourites the applied theme, applies a favourite and opens Browse on Favourites", async ({ page, scratch }) => {
  await fetch(`${scratch.base}/api/studio-prefs`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", "X-Dashboard-Config": "1" },
    body: JSON.stringify({ [KEY]: ["term"] }),
  });
  await openTheme(page, scratch.base);
  await expect.poll(async () => (await cardIds(page))[0]).toBe("term");

  await palette(page, "Apply theme: Term", /^Apply theme: Term/);
  await expect.poll(async () => (await storedScreen(scratch.base))?.widgetTheme?.values?.lookId).toBe("term");

  await palette(page, "from favourites", /Remove Term from favourites/);
  await expect.poll(async () => (await prefs(scratch.base))[KEY]).toEqual([]);

  await palette(page, "Favourite this theme", /^Favourite this theme/);
  await expect.poll(async () => (await prefs(scratch.base))[KEY]).toEqual(["term"]);

  await palette(page, "Browse themes: favourites", /^Browse themes: favourites/);
  await expect(page.getByRole("radio", { name: /^Favourites/ })).toHaveAttribute("aria-checked", "true");
});

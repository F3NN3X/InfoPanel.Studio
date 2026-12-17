import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, makePack, manifest, saveConfig, test } from "./fixtures";

// The package store's folder can't be read for a while (here a file has its name), against the real server: what is installed and worn
// stays, in the studio and on a kiosk, with a notice. Once the folder is back, Try again clears it, and then a removal really removes.

const { light } = manifest.profiles;
const THEME = "theme.example.midnight";
const WIDGET = "plugin.test.outage";

const walk = (dir: string, at = ""): string[] => fs.readdirSync(path.join(dir, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(dir, `${at}${e.name}/`) : [`${at}${e.name}`]));
const base64 = (bytes: Buffer | string) => Buffer.from(bytes).toString("base64");
const THEME_DIR = path.join("themes", "example");
const THEME_FILES = walk(THEME_DIR).map((p) => ({ path: p, data: base64(fs.readFileSync(path.join(THEME_DIR, p))) }));
const WIDGET_FILES = [
  { path: "widget.json", data: base64(JSON.stringify({ apiVersion: 1, id: WIDGET, title: "Outage clock", description: "A test fixture.", version: "1.0.0", minAppVersion: "1.4.0", view: { script: "widget.js" }, size: { default: [3, 2], min: [1, 1] }, reads: [], settings: [], permissions: [] })) },
  { path: "widget.js", data: base64(`widget.define({ init: () => ({}), update: (s) => s, view: () => h("html", { html: "<b>still here</b>" }) });\n`) },
];

test("an unreadable package store keeps what is installed and worn, and says so until it can be read again", async ({ page, scratch }) => {
  const list = async () => {
    const r = await fetch(`${scratch.base}/api/packages`);
    return { status: r.status, ids: r.ok ? ((await r.json()) as { id: string }[]).map((p) => p.id).sort() : [] };
  };
  for (const files of [THEME_FILES, WIDGET_FILES]) {
    const r = await fetch(`${scratch.base}/api/packages`, { method: "POST", headers: { "Content-Type": "application/json", "X-Dashboard-Package": "1" }, body: JSON.stringify({ files }) });
    expect(r.ok, await r.clone().text()).toBe(true);
  }
  expect(await list()).toEqual({ status: 200, ids: [WIDGET, THEME] });
  const config = await (await fetch(`${scratch.base}/api/config`)).json();
  config.profiles = config.profiles.map((p: { id: string; widgetTheme?: { values?: object }; pages: { placements: object[] }[] }) =>
    p.id !== light ? p : { ...p, widgetTheme: { ...p.widgetTheme, values: { ...p.widgetTheme?.values, lookId: THEME } }, pages: p.pages.map((pg, k) => (k ? pg : { ...pg, placements: pg.placements.map((z, n) => (n ? z : { ...z, module: WIDGET, settings: undefined })) })) }
  );
  expect((await saveConfig(scratch.base, config)).ok).toBe(true);

  const kiosk = await page.context().newPage();
  await kiosk.goto(`${scratch.base}/?kiosk=1&profile=${light}`);
  const worn = kiosk.locator(`[data-wp-tier][data-look="${THEME}"]`).first();
  await expect(worn).toBeAttached({ timeout: 15_000 });
  await expect(kiosk.getByText("still here")).toBeVisible();

  await page.goto(`${scratch.base}/?studio=1&profile=${light}`);
  const section = (name: string) => page.getByRole("radiogroup", { name: "Marketplace section" }).getByRole("radio", { name });
  /** Marketplace's Installed section, opened anew: it reads the list. */
  const installed = async () => {
    await page.getByRole("button", { name: "Marketplace", exact: true }).click();
    await section("Developer").click();
    await section("Installed").click();
  };
  const row = (title: string) => page.getByTestId("installed-package").filter({ hasText: title });
  const notice = page.locator("[data-unread]");
  const themes = async () => {
    await page.getByRole("button", { name: "Theme", exact: true }).click();
    await page.getByRole("button", { name: /Browse themes/ }).click();
  };
  const card = page.locator(`[data-look-card="${THEME}"]`).first();
  await installed();
  await expect(row("Outage clock")).toBeVisible();
  await expect(row("Midnight")).toBeVisible();
  await expect(notice).toHaveCount(0);

  const store = path.join(scratch.dataDir, "packages");
  fs.renameSync(store, `${store}.saved`);
  fs.writeFileSync(store, "not a folder");
  expect((await list()).status).toBe(503);
  await installed();
  await expect(notice).toContainText("can't be read right now, so this is the list from the last time they could");
  await expect(row("Outage clock")).toBeVisible();
  await expect(row("Midnight")).toBeVisible();
  // a retry while it lasts changes nothing
  await notice.getByRole("button", { name: "Try again" }).click();
  await expect(notice).toBeVisible();
  await themes();
  await expect(notice).toContainText("Couldn't read your installed themes");
  await expect(card).toBeVisible();
  await expect(worn).toBeAttached();
  await expect(kiosk.getByText("still here")).toBeVisible();

  fs.rmSync(store);
  fs.renameSync(`${store}.saved`, store);
  await notice.getByRole("button", { name: "Try again" }).click();
  await expect(notice).toHaveCount(0);
  await expect(card).toBeVisible();
  await installed();
  await expect(notice).toHaveCount(0);
  await expect(row("Midnight")).toBeVisible();

  // and gone is gone: the widget by its row, the theme by its card, each after the question
  await row("Outage clock").getByRole("button", { name: "Remove…" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(row("Outage clock")).toHaveCount(0);
  await expect(row("Midnight")).toBeVisible();
  expect(await list()).toEqual({ status: 200, ids: [THEME] });
  await themes();
  await card.click();
  await page.getByRole("button", { name: "Remove Midnight" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(page.locator(`[data-look-card="${THEME}"]`)).toHaveCount(0);
  expect(await list()).toEqual({ status: 200, ids: [] });
});

/**
 * A store's folder that can't be read until the returned function puts it back. That takes two steps, and between them there is no folder:
 * a store with nothing in it, which is an answer. So the pages get none meanwhile.
 */
const outage = async (page: Page, scratch: { base: string; dataDir: string }, name: "packages" | "packs" | "widgets") => {
  const store = path.join(scratch.dataDir, name);
  // Windows refuses while the server still has a file of it open
  await expect(() => fs.renameSync(store, `${store}.saved`)).toPass({ timeout: 5000 });
  fs.writeFileSync(store, "not a folder");
  expect((await fetch(`${scratch.base}/api/${name}`)).status).toBe(503);
  return async () => {
    const asked = `${scratch.base}/api/${name}**`;
    await page.context().route(asked, (route) => route.abort());
    // the ones already on their way are answered first
    await page.waitForTimeout(300);
    fs.rmSync(store);
    fs.renameSync(`${store}.saved`, store);
    await page.context().unroute(asked);
  };
};
const stored = async (base: string) => (await fetch(`${base}/api/config`)).json();
/** Puts the light screen in `lookId` (no colours of its own over the theme's) and `module` in its first zone. */
const dress = async (base: string, { lookId, module }: { lookId?: string; module?: string }) => {
  const config = await stored(base);
  config.profiles = config.profiles.map((p: { id: string; widgetTheme?: { values?: object }; pages: { placements: object[] }[] }) =>
    p.id !== light
      ? p
      : {
          ...p,
          ...(lookId ? { theme: undefined, widgetTheme: { ...p.widgetTheme, values: { ...p.widgetTheme?.values, lookId } } } : {}),
          ...(module ? { pages: p.pages.map((pg, k) => (k ? pg : { ...pg, placements: pg.placements.map((z, n) => (n ? z : { ...z, module, settings: undefined })) })) } : {}),
        }
  );
  expect((await saveConfig(base, config)).ok).toBe(true);
};
/** The studio on the light screen, in Edit. */
const edit = async (page: Page, base: string) => {
  await page.goto(`${base}/?studio=1&profile=${light}`);
  await page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: /^Edit / }).click();
};
/** Marks a page, so a reload shows. */
const mark = (page: Page) => page.evaluate(() => void ((window as { __here?: boolean }).__here = true));
const marked = (page: Page) => page.evaluate(() => (window as { __here?: boolean }).__here === true);
/** What the theme paints: the app's own colours, the page's own layers (the stage), and each card's ink, paint and face. */
const painted = (page: Page, cards = ".kiosk [data-part=card]") =>
  page.evaluate((at) => ({
    root: document.documentElement.getAttribute("style"),
    page: [...document.querySelectorAll("[data-pack-deco]")].map((el) => [el.getAttribute("data-look"), el.getAttribute("data-pack-deco"), el.getAttribute("data-pack-layer"), el.getAttribute("style")]),
    cards: [...document.querySelectorAll(at)].map((el) => {
      const s = getComputedStyle(el);
      return [el.getAttribute("data-look"), el.getAttribute("data-mat"), s.color, s.backgroundImage, s.backgroundColor, s.boxShadow, s.fontFamily];
    }),
  }), cards);

for (const [what, folder, lookId] of [
  ["theme package", "packages", THEME],
  ["pack", "packs", "mine"],
] as const) {
  test(`a page that starts while a worn ${what} can't be read wears it once it can, and nothing is saved as Classic`, async ({ page, scratch }) => {
    if (folder === "packages") {
      const r = await fetch(`${scratch.base}/api/packages`, { method: "POST", headers: { "Content-Type": "application/json", "X-Dashboard-Package": "1" }, body: JSON.stringify({ files: THEME_FILES }) });
      expect(r.ok, await r.clone().text()).toBe(true);
    } else makePack(path.join(scratch.dataDir, "packs"), "mine");
    await dress(scratch.base, { lookId });
    const lookOf = async () => (await stored(scratch.base)).profiles.find((p: { id: string }) => p.id === light).widgetTheme.values.lookId;
    const restore = await outage(page, scratch, folder);

    const kiosk = await page.context().newPage();
    await kiosk.goto(`${scratch.base}/?kiosk=1&profile=${light}`);
    await edit(page, scratch.base);
    const zone = page.locator(`[data-zone-id="${manifest.zones.light[1]}"]`);
    const worn = (on: Page) => on.locator(`[data-wp-tier][data-look="${lookId}"]`);
    await expect(kiosk.locator("[data-wp-tier]").first()).toBeAttached({ timeout: 15_000 });
    await expect(zone).toBeVisible({ timeout: 15_000 });
    for (const on of [kiosk, page]) {
      await expect(worn(on)).toHaveCount(0);
      await mark(on);
    }

    const classic = await painted(kiosk);

    // an edit saved meanwhile keeps the screen's theme
    await zone.click();
    const name = page.getByLabel("Widget name");
    await name.fill("Edited meanwhile");
    await name.press("Enter");
    await expect.poll(async () => JSON.stringify(await stored(scratch.base)), { timeout: 8000 }).toContain("Edited meanwhile");
    expect(await lookOf()).toBe(lookId);
    const before = await (await fetch(`${scratch.base}/api/config`)).text();

    await restore();
    for (const on of [kiosk, page]) {
      await expect(worn(on).first()).toBeAttached({ timeout: 20_000 });
      expect(await marked(on), "without a reload").toBe(true);
    }
    // as a page that starts now draws it
    const fresh = await page.context().newPage();
    await fresh.goto(`${scratch.base}/?kiosk=1&profile=${light}`);
    await expect(worn(fresh).first()).toBeAttached({ timeout: 15_000 });
    await expect(async () => expect(await painted(kiosk)).toEqual(await painted(fresh))).toPass({ timeout: 8000 });
    const now = await painted(fresh);
    expect(now.cards.length).toBeGreaterThan(0);
    expect(now.root, "the app's own colours are the theme's").not.toBe(classic.root);
    await edit(fresh, scratch.base);
    await expect(worn(fresh).first()).toBeAttached({ timeout: 15_000 });
    const canvas = "[data-zone-id] [data-part=card]";
    await expect(async () => expect(await painted(page, canvas)).toEqual(await painted(fresh, canvas))).toPass({ timeout: 8000 });
    expect((await painted(fresh, canvas)).cards.length).toBeGreaterThan(0);
    // the theme coming in is no edit: nothing is saved for it, and undo still takes the edit back
    await page.waitForTimeout(1500);
    expect(await (await fetch(`${scratch.base}/api/config`)).text()).toBe(before);
    await page.keyboard.press("Control+z");
    await expect.poll(async () => JSON.stringify(await stored(scratch.base)), { timeout: 8000 }).not.toContain("Edited meanwhile");
    expect(await lookOf()).toBe(lookId);
  });
}

test("no color is saved from the Theme page while the worn theme can't be read, and one is, over the theme's, once it can", async ({ page, scratch }) => {
  const r = await fetch(`${scratch.base}/api/packages`, { method: "POST", headers: { "Content-Type": "application/json", "X-Dashboard-Package": "1" }, body: JSON.stringify({ files: THEME_FILES }) });
  expect(r.ok, await r.clone().text()).toBe(true);
  await dress(scratch.base, { lookId: THEME });
  const restore = await outage(page, scratch, "packages");
  const before = await (await fetch(`${scratch.base}/api/config`)).text();
  await page.goto(`${scratch.base}/?studio=1&profile=${light}`);
  await page.getByRole("button", { name: "Theme", exact: true }).click();
  const colors = page.locator('[data-nav-section="colors"]');
  await colors.getByRole("button", { name: /^Colors/ }).click();
  await colors.getByRole("button", { name: /color tokens/ }).click();
  const ring = colors.locator('input[type="color"][aria-label*="Ring"]');
  const notice = colors.getByRole("status").filter({ hasText: "can't be read right now" });
  await expect(notice).toBeVisible();
  await expect(ring).toHaveCount(0);
  await page.getByRole("button", { name: "Theme actions" }).click();
  await page.getByRole("menuitem", { name: "Save as new theme" }).click();
  await page.getByRole("textbox", { name: "Theme name" }).fill("Mine");
  await page.getByRole("textbox", { name: "Theme name" }).press("Enter");
  await expect(page.getByText(/^Not saved/)).toBeVisible();
  await page.waitForTimeout(1500);
  expect(await (await fetch(`${scratch.base}/api/config`)).text()).toBe(before);

  await restore();
  await expect(notice).toHaveCount(0, { timeout: 20_000 });
  await ring.fill("#ff0000");
  const theme = async () => (await stored(scratch.base)).profiles.find((p: { id: string }) => p.id === light).theme;
  await expect.poll(async () => (await theme())?.ring, { timeout: 8000 }).toBe("0 100% 50%");
  expect((await theme()).background, "the theme's, not the app's").toBe("231 64% 29%");
});

test("the colors of a screen whose theme was uninstalled can be changed", async ({ page, scratch }) => {
  await dress(scratch.base, { lookId: THEME });
  await page.goto(`${scratch.base}/?studio=1&profile=${light}`);
  await page.getByRole("button", { name: "Theme", exact: true }).click();
  const colors = page.locator('[data-nav-section="colors"]');
  await colors.getByRole("button", { name: /^Colors/ }).click();
  await colors.getByRole("button", { name: /color tokens/ }).click();
  await colors.locator('input[type="color"][aria-label*="Ring"]').fill("#ff0000");
  await expect.poll(async () => (await stored(scratch.base)).profiles.find((p: { id: string }) => p.id === light).theme?.ring, { timeout: 8000 }).toBe("0 100% 50%");
  await expect(page.getByText("can't be read right now")).toHaveCount(0);
});

test("no color is saved from a worn theme whose copy waits for Put back, and it is worn once that is done, in the open pages too", async ({ page, scratch }) => {
  test.setTimeout(90_000);
  // what an update that was cut short leaves: the only copy set aside
  fs.cpSync(THEME_DIR, path.join(scratch.dataDir, "packages", `.import-old-${THEME}~00000000-0000-4000-8000-000000000001`), { recursive: true });
  expect((await fetch(`${scratch.base}/api/packages`)).headers.get("x-recovery-pending")).toBe(THEME);
  await dress(scratch.base, { lookId: THEME });
  const before = await (await fetch(`${scratch.base}/api/config`)).text();
  const kiosk = await page.context().newPage();
  await kiosk.goto(`${scratch.base}/?kiosk=1&profile=${light}`);
  await expect(kiosk.locator("[data-wp-tier]").first()).toBeAttached({ timeout: 15_000 });
  await mark(kiosk);

  await page.goto(`${scratch.base}/?studio=1&profile=${light}`);
  await mark(page);
  const colors = page.locator('[data-nav-section="colors"]');
  await page.getByRole("button", { name: "Theme", exact: true }).click();
  await colors.getByRole("button", { name: /^Colors/ }).click();
  await colors.getByRole("button", { name: /color tokens/ }).click();
  const ring = colors.locator('input[type="color"][aria-label*="Ring"]');
  const notice = colors.getByRole("status");
  await expect(notice).toContainText("Its copies were kept. Put one back or remove them on the Marketplace page, under Installed.");
  await expect(ring).toHaveCount(0);
  await page.getByRole("button", { name: "Theme actions" }).click();
  await page.getByRole("menuitem", { name: "Save as new theme" }).click();
  await page.getByRole("textbox", { name: "Theme name" }).fill("Mine");
  await page.getByRole("textbox", { name: "Theme name" }).press("Enter");
  await expect(page.getByText(/^Not saved/)).toBeVisible();
  await page.waitForTimeout(1500);
  expect(await (await fetch(`${scratch.base}/api/config`)).text()).toBe(before);

  await page.getByRole("button", { name: "Marketplace", exact: true }).click();
  await page.getByRole("radiogroup", { name: "Marketplace section" }).getByRole("radio", { name: "Installed" }).click();
  await page.getByTestId("waiting-package").getByRole("button", { name: "Put back…" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Put back" }).click();
  await expect(page.getByTestId("installed-package").filter({ hasText: "Midnight" })).toBeVisible();
  // the page that put it back hears of it at once, the kiosk with its next read of the list
  await page.getByRole("button", { name: "Theme", exact: true }).click();
  await colors.getByRole("button", { name: /^Colors/ }).click();
  await ring.fill("#ff0000");
  await expect.poll(async () => (await stored(scratch.base)).profiles.find((p: { id: string }) => p.id === light).theme?.ring, { timeout: 8000 }).toBe("0 100% 50%");
  expect((await stored(scratch.base)).profiles.find((p: { id: string }) => p.id === light).theme.background, "the theme's, not the app's").toBe("231 64% 29%");
  await expect(kiosk.locator(`[data-wp-tier][data-look="${THEME}"]`).first()).toBeAttached({ timeout: 45_000 });
  await expect.poll(() => kiosk.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--background"))).toBe("231 64% 29%");
  for (const on of [kiosk, page]) expect(await marked(on), "without a reload").toBe(true);
});

test("a theme from a server that takes 20 s to answer is worn, and the kiosk doesn't wait for it to draw", async ({ page, scratch }) => {
  test.setTimeout(90_000);
  const r = await fetch(`${scratch.base}/api/packages`, { method: "POST", headers: { "Content-Type": "application/json", "X-Dashboard-Package": "1" }, body: JSON.stringify({ files: THEME_FILES }) });
  expect(r.ok, await r.clone().text()).toBe(true);
  await dress(scratch.base, { lookId: THEME });
  let asked = 0;
  await page.route("**/look.json", async (route) => {
    asked++;
    await new Promise((done) => setTimeout(done, 20_000));
    // the page may have given it up
    await route.continue().catch(() => {});
  });
  await page.goto(`${scratch.base}/?kiosk=1&profile=${light}`);
  const worn = page.locator(`[data-wp-tier][data-look="${THEME}"]`);
  await expect(page.locator("[data-wp-tier]").first()).toBeAttached({ timeout: 19_000 });
  await expect(worn).toHaveCount(0);
  await expect(worn.first()).toBeAttached({ timeout: 15_000 });
  expect(asked).toBe(1);
});

test("a recipe first asked for while the stored widgets can't be read is drawn once they can", async ({ page, scratch }) => {
  const RECIPE = path.join("tests", "fixtures", "recipes", "cpu-card");
  const files = walk(RECIPE).map((p) => ({ path: p, data: base64(fs.readFileSync(path.join(RECIPE, p))) }));
  const r = await fetch(`${scratch.base}/api/widgets`, { method: "POST", headers: { "Content-Type": "application/json", "X-Dashboard-Widget": "1" }, body: JSON.stringify({ files }) });
  expect(r.ok, await r.clone().text()).toBe(true);
  await dress(scratch.base, { module: "recipe:cpu-card" });
  const restore = await outage(page, scratch, "widgets");

  const kiosk = await page.context().newPage();
  await kiosk.goto(`${scratch.base}/?kiosk=1&profile=${light}`);
  await edit(page, scratch.base);
  const missing = (on: Page) => on.getByText("Widget not available");
  for (const on of [kiosk, page]) {
    await expect(missing(on).first()).toBeVisible({ timeout: 15_000 });
    await expect(on.getByText("not on this server")).toHaveCount(0);
    await mark(on);
  }
  // the Add panel says its lists are old
  await page.getByRole("button", { name: "Add widget" }).first().click();
  const notice = page.locator("[data-unread]");
  await expect(notice).toContainText("Couldn't read your installed widgets");

  await restore();
  for (const on of [kiosk, page]) {
    await expect(missing(on)).toHaveCount(0, { timeout: 20_000 });
    expect(await marked(on), "without a reload").toBe(true);
  }
  await expect(notice).toHaveCount(0, { timeout: 20_000 });
  await page.getByRole("combobox", { name: /^Search widgets/ }).fill("CPU card");
  await expect(page.getByRole("option", { name: /CPU card/ }).first()).toBeVisible();
});

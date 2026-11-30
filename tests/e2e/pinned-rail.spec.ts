import { expect, installSamplePack, saveConfig, settled, test, watchErrors } from "./fixtures";

// No pack ships with the app: the sample packs this spec wears (tests/fixtures/packs/sample) are user packs of its server.
test.beforeEach(async ({ scratch }) => {
  for (const id of ["cyberspec"]) await installSamplePack(scratch.base, id);
});

// The page rail on the kiosk (pinned layer P2): pinned to the left, it draws one slot per page (none stored), marks the
// page shown and taps to a page; a drag on the page moves it with the finger and brings the next page in beside it under
// the still rail, and a release past a quarter of the width lands there. With reduced motion a swipe switches at once.

const W = 1024;
const H = 600;
const zone = (id: string) => ({ id, module: "Clock", colStart: 1, rowStart: 1, colSpan: 2, rowSpan: 2, visible: true });
const config = {
  version: 21,
  activeProfile: "desk",
  general: { kioskPageNav: true },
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
      pages: [
        { id: "one", name: "One", icon: "zap", placements: [zone("a")] },
        { id: "two", name: "Two", icon: "bot", placements: [zone("b")] },
        { id: "three", name: "Three", placements: [zone("c")] },
      ],
      pinned: { items: [{ id: "rail", edge: "left", mode: "room", thickness: 84, show: "all", visible: true, placement: { id: "rail-w", module: "PageRail" } }] },
    },
  ],
};

const box = (page: import("@playwright/test").Page, sel: string) =>
  page.locator(sel).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [r.x, r.y, r.width, r.height].map(Math.round);
  });

test("the rail taps to a page, and a drag moves the page under the still rail", async ({ page, scratch }) => {
  const { errors } = watchErrors(page);
  expect((await saveConfig(scratch.base, { ...config, dataApiUrl: scratch.dataApi })).status).toBe(200);
  await page.setViewportSize({ width: W, height: H });
  await page.goto(`${scratch.base}/?kiosk=1&profile=desk`);
  await settled(page, '[data-page-grid] > *, [data-pinned-item] [data-rail-slot]');

  const rail = page.locator('[data-pinned-item="rail"]');
  const slot = (name: string) => rail.getByRole("button", { name, exact: true });
  await expect(rail.locator("button[data-rail-slot]")).toHaveCount(3);
  await expect(slot("One")).toHaveAttribute("aria-current", "page");
  // every target is at least 44 px
  for (const b of await rail.locator("button").all()) {
    const r = (await b.boundingBox())!;
    expect(Math.min(r.width, r.height)).toBeGreaterThanOrEqual(44);
  }

  // a tap shows the page and moves the marker
  await slot("Two").click();
  await expect(page.locator("main")).toHaveAttribute("aria-label", "Two");
  await expect(slot("Two")).toHaveAttribute("aria-current", "page");
  const railBox = await box(page, '[data-pinned-item="rail"]');
  const grid = await box(page, "[data-page-grid]");

  // a slow drag left: the page follows, the next page comes in beside it, the rail stays where it is
  await page.mouse.move(600, 300);
  await page.mouse.down();
  for (const x of [580, 540, 480, 420, 360]) await page.mouse.move(x, 300);
  await expect(page.locator('[data-page-peek="three"]')).toHaveCount(1);
  const moved = await box(page, "[data-page-grid]");
  expect(moved[0]).toBe(grid[0] - 240);
  expect(await box(page, "[data-page-peek]")).toEqual([grid[0] - 240 + (W - 84), grid[1], grid[2], grid[3]]);
  expect(await box(page, '[data-pinned-item="rail"]')).toEqual(railBox);
  // past a quarter of the page's width: the release lands on the next page, in place
  await page.mouse.move(300, 300);
  await page.mouse.up();
  await expect(page.locator("main")).toHaveAttribute("aria-label", "Three");
  await expect(page.locator("[data-page-peek]")).toHaveCount(0);
  await expect.poll(() => box(page, "[data-page-grid]")).toEqual(grid);
  await expect(slot("Three")).toHaveAttribute("aria-current", "page");

  // a short drag springs back
  await page.mouse.move(600, 300);
  await page.mouse.down();
  for (const x of [580, 560, 540]) await page.mouse.move(x, 300);
  await page.waitForTimeout(650);
  await page.mouse.up();
  await expect(page.locator("[data-page-peek]")).toHaveCount(0);
  await expect.poll(() => box(page, "[data-page-grid]")).toEqual(grid);
  await expect(page.locator("main")).toHaveAttribute("aria-label", "Three");
  expect(errors).toEqual([]);
});

test("with reduced motion a swipe switches at once, with no page following the finger", async ({ page, scratch }) => {
  const { errors } = watchErrors(page);
  expect((await saveConfig(scratch.base, { ...config, dataApiUrl: scratch.dataApi })).status).toBe(200);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: W, height: H });
  await page.goto(`${scratch.base}/?kiosk=1&profile=desk`);
  await settled(page, '[data-page-grid] > *, [data-pinned-item] [data-rail-slot]');
  await page.mouse.move(600, 300);
  await page.mouse.down();
  await page.mouse.move(500, 300);
  await page.mouse.move(420, 300);
  await expect(page.locator("[data-page-peek]")).toHaveCount(0);
  await page.mouse.up();
  await expect(page.locator("main")).toHaveAttribute("aria-label", "Two");
  expect(errors).toEqual([]);
});

// Owner call 2026-11-28 (chrome follows the worn theme): the rail's accent is the screen's, whatever sets it. The page shown's bar
// follows a Look variant picked (the values the Variant knob writes) and then the user's own accent, on the open kiosk, without a reload.
test("the page shown's bar takes the screen's accent from a variant and from the user's accent, live", async ({ page, scratch }) => {
  const { errors } = watchErrors(page);
  const save = async (values: Record<string, string>) => {
    const profile = { ...config.profiles[0], widgetTheme: { values } };
    expect((await saveConfig(scratch.base, { ...config, profiles: [profile], dataApiUrl: scratch.dataApi })).status).toBe(200);
  };
  await save({ lookId: "cyberspec" });
  await page.setViewportSize({ width: W, height: H });
  await page.goto(`${scratch.base}/?kiosk=1&profile=desk`);
  await settled(page, '[data-page-grid] > *, [data-pinned-item] [data-rail-slot]');
  await page.evaluate(() => {
    (window as unknown as { __notReloaded: boolean }).__notReloaded = true;
  });
  const bar = page.locator('[data-pinned-item="rail"] [aria-current="page"] > span[aria-hidden]').last();
  const colour = () => bar.evaluate((el) => getComputedStyle(el).backgroundColor);
  await expect.poll(colour).toBe("rgb(255, 59, 69)");

  // Cyberspec Ice, as the Variant knob writes it
  await save({ lookId: "cyberspec", accent: "#41D9F8", ok: "#2BF59A", warn: "#FFD23F", crit: "#FF3B45" });
  await expect.poll(colour, { timeout: 3000 }).toBe("rgb(65, 217, 248)");
  // Toxin
  await save({ lookId: "cyberspec", accent: "#40EF7C", ok: "#2BF59A", warn: "#FFD23F", crit: "#FF3B45" });
  await expect.poll(colour, { timeout: 3000 }).toBe("rgb(64, 239, 124)");
  // the user's own accent over the Look
  await save({ lookId: "cyberspec", accent: "#ac8ff8" });
  await expect.poll(colour, { timeout: 3000 }).toBe("rgb(172, 143, 248)");
  // Classic with the user's accent
  await save({ accent: "#f97316" });
  await expect.poll(colour, { timeout: 3000 }).toBe("rgb(249, 115, 22)");
  expect(await page.evaluate(() => (window as unknown as { __notReloaded?: boolean }).__notReloaded)).toBe(true);
  expect(errors).toEqual([]);
});

// The owner's screen (2026-11-28): it once wore Cyberspec Crimson, then took a green accent and went back to Classic, and kept
// Crimson's text and secondary text (derived from Crimson's red), so the rail's icons were pink beside its green bar. A variant's
// derived colours follow the screen's accent: the icons are the green's text and secondary text, and a teal picked since, live.
test("the rail's icons follow the screen's accent where a variant's derived text was left from another one", async ({ page, scratch }) => {
  const { errors } = watchErrors(page);
  // Cyberspec Crimson's values as the Variant knob wrote them, the accent changed since
  const crimson = { textColor: "#ffe4e1", mutedColor: "#d67a75", ok: "#2BF59A", warn: "#FFD23F", crit: "#FF3B45" };
  const save = async (accent: string) => {
    const profile = { ...config.profiles[0], widgetTheme: { values: { ...crimson, accent } } };
    expect((await saveConfig(scratch.base, { ...config, profiles: [profile], dataApiUrl: scratch.dataApi })).status).toBe(200);
  };
  await save("#53be70");
  await page.setViewportSize({ width: W, height: H });
  await page.goto(`${scratch.base}/?kiosk=1&profile=desk`);
  await settled(page, '[data-page-grid] > *, [data-pinned-item] [data-rail-slot]');
  const rail = page.locator('[data-pinned-item="rail"]');
  const icon = (name: string) => rail.getByRole("button", { name, exact: true }).locator("svg").evaluate((el) => getComputedStyle(el).color);
  const bar = () => rail.locator('[aria-current="page"] > span[aria-hidden]').last().evaluate((el) => getComputedStyle(el).backgroundColor);
  await expect.poll(bar).toBe("rgb(83, 190, 112)");
  // the page shown in the text colour, the others in the secondary text, both the green's
  await expect.poll(() => icon("One")).toBe("rgb(222, 241, 225)");
  await expect.poll(() => icon("Two")).toBe("rgb(119, 166, 128)");

  await save("#2dd4bf");
  await expect.poll(bar, { timeout: 3000 }).toBe("rgb(45, 212, 191)");
  await expect.poll(() => icon("One"), { timeout: 3000 }).toBe("rgb(214, 242, 236)");
  // polled: the slot's colour eases over (transition-colors)
  await expect.poll(() => icon("Two"), { timeout: 3000 }).toBe("rgb(104, 166, 155)");
  expect(errors).toEqual([]);
});

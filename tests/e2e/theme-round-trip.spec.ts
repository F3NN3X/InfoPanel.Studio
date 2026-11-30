import type { Page } from "@playwright/test";
import { diffSnapshots, type QaSnapshot } from "../../src/widgets/widget-qa/round-trip";
import { expect, installSamplePack, manifest, settled, test, watchErrors } from "./fixtures";

// No pack ships with the app: the sample packs this spec wears (tests/fixtures/packs/sample) are user packs of its server.
test.beforeEach(async ({ scratch }) => {
  for (const id of ["term", "cyberspec"]) await installSamplePack(scratch.base, id);
});

// Switching Looks in the studio and back leaves nothing behind (owner, 2026-11-24): a fresh Classic screen → Cyberspec with
// a variant and its knobs touched → Term → Classic saves the screen it started as, and the kiosk that took every save
// live, without a reload, shows what it showed at the start (Widget QA's round trip, on the kiosk's zones).

const { light } = manifest.profiles;

const storedScreen = async (base: string) => {
  const config = await (await fetch(`${base}/api/config`)).json();
  return config.profiles.find((p: { id: string }) => p.id === light);
};
const lookOf = async (base: string) => (await storedScreen(base))?.widgetTheme?.values?.lookId;

/** A screen as it draws: without its snapshot (what the last pick wrote) and the save's time, Classic named or not alike. */
const drawn = (screen: { appliedTheme?: unknown; updatedAt?: unknown; widgetTheme?: { values?: Record<string, unknown> } }) => {
  const { appliedTheme: _applied, updatedAt: _at, widgetTheme, ...rest } = screen;
  const { lookId, ...values } = widgetTheme?.values ?? {};
  return { ...rest, widgetTheme: { ...widgetTheme, values: lookId === undefined || lookId === "classic" ? values : { ...values, lookId } } };
};

/** Browse themes: select a theme's card, Apply to the screen, then back to Customise where the quick changes are. */
const pick = async (page: Page, id: string) => {
  await page.getByRole("button", { name: /Browse themes/ }).click();
  await page.locator(`[data-look-card="${id}"]`).click();
  await page.getByRole("complementary", { name: "Theme detail" }).getByRole("button", { name: /^Apply to/ }).click();
  await page.getByRole("button", { name: "Back to Customise" }).click();
  await expect.poll(() => lookOf(new URL(page.url()).origin)).toBe(id);
};

/**
 * What a kiosk shows, as Widget QA's round trip collects it (`QaSnapshot`, round-trip.ts): each zone's computed colours
 * and its cards' custom properties, the root's and the body's, every sheet, and the root's and body's classes and data attributes.
 * A sheet is named by its text, else its address; the code chunks a Look loaded (`modulepreload`) stay loaded and draw nothing.
 */
const kioskSnapshot = (page: Page): Promise<QaSnapshot> =>
  page.evaluate((zoneSelector) => {
    const PROPS = ["color", "background-color", "border-top-color", "fill", "stroke"];
    const REACT_ID = /:r[0-9a-z]+:|_r_[0-9a-z]+_|«r[0-9a-z]+»/g;
    const customProps = (el: HTMLElement): [string, string][] => [...el.style].filter((p) => p.startsWith("--")).map((p) => [p, el.style.getPropertyValue(p).trim()]);
    const attrsOf = (el: Element): [string, string][] => [["class", el.getAttribute("class") ?? ""], ...[...el.attributes].filter((a) => a.name.startsWith("data-")).map((a): [string, string] => [a.name, a.value])];
    const colours: Record<string, string> = {};
    const vars: Record<string, string> = {};
    [...document.querySelectorAll(zoneSelector)].forEach((zone, z) => {
      [...zone.querySelectorAll("*")].forEach((el, i) => {
        const s = getComputedStyle(el);
        for (const p of PROPS) colours[`zone ${z}|${i}|${p}`] = s.getPropertyValue(p).replace(REACT_ID, ":r:");
      });
      [...zone.querySelectorAll<HTMLElement>("[data-wp-tier]")].forEach((card, n) => {
        for (const [p, v] of customProps(card)) vars[`zone ${z}|card ${n}|${p}`] = v;
      });
    });
    const attrs: Record<string, string> = {};
    for (const [name, el] of [["root", document.documentElement], ["body", document.body]] as const) {
      for (const [p, v] of customProps(el)) vars[`${name}|${p}`] = v;
      for (const [a, v] of attrsOf(el)) attrs[`${name}|${a}`] = v;
    }
    const sheets = [...document.querySelectorAll("style, link[rel]:not([rel=modulepreload])")]
      .map((el) => `${el.tagName.toLowerCase()} ${attrsOf(el).filter(([a]) => a !== "class").map(([a, v]) => `${a}=${v}`).join(" ")} ${(el.textContent || el.getAttribute("href") || "").slice(0, 60)}`.trim())
      .sort();
    return { colours, vars, sheets, attrs };
  }, manifest.kioskZoneSelector);

const NOTHING = { colours: [], vars: [], attrs: [], sheets: [] };

test("a fresh Classic → Cyberspec (a variant, knobs touched) → Term → Classic saves and shows the fresh Classic again, in the studio and on a live kiosk", async ({ context, page, scratch }) => {
  test.setTimeout(90_000);
  const { errors } = watchErrors(page);
  // The kiosk open the whole time: it takes each save over /events/config.
  const kiosk = await context.newPage();
  await kiosk.goto(`${scratch.base}/?kiosk=1&profile=${light}`);
  await expect(kiosk.locator(manifest.kioskZoneSelector)).toHaveCount(manifest.zones.light.length);
  // Fresh Classic: the screen as the fixture has it (no Look named is Classic), and the kiosk drawing it.
  const fresh = drawn(await storedScreen(scratch.base));
  await settled(kiosk, manifest.kioskZoneSelector);
  const freshDom = await kioskSnapshot(kiosk);
  await kiosk.waitForTimeout(1000);
  const stillDom = await kioskSnapshot(kiosk);
  await kiosk.evaluate(() => {
    (window as unknown as { __notReloaded: boolean }).__notReloaded = true;
  });

  await page.goto(`${scratch.base}/?studio=1&profile=${light}`);
  await page.getByRole("button", { name: "Theme", exact: true }).click();

  // Cyberspec with its Voltage variant, and two knobs touched and set back.
  await pick(page, "cyberspec");
  const knobs = page.getByRole("region", { name: "Basics" });
  await knobs.getByRole("combobox", { name: "Variant" }).click();
  await page.getByRole("option", { name: "Voltage" }).click();
  await expect.poll(async () => (await storedScreen(scratch.base))?.widgetTheme?.values?.accent).toBe("#F4CE23");
  const density = knobs.getByRole("radiogroup", { name: "Density" });
  await density.getByRole("radio", { name: "Roomy" }).click();
  await expect.poll(async () => (await storedScreen(scratch.base))?.widgetTheme?.values?.padding).toBe("16");
  await density.getByRole("radio", { name: "Normal" }).click();
  // the pack's motion knobs are at the top of the Motion row of Advanced
  await page.locator('[data-nav-section="motion"] header').getByText("Motion", { exact: true }).click();
  const intensity = page.getByRole("region", { name: "Motion" }).getByRole("radiogroup", { name: "Intensity" });
  await intensity.getByRole("radio", { name: "High" }).click();
  await expect.poll(async () => (await storedScreen(scratch.base))?.widgetTheme?.values?.motionIntensity).toBe("high");
  await intensity.getByRole("radio", { name: "Theme's" }).click();
  await expect.poll(async () => (await storedScreen(scratch.base))?.widgetTheme?.values?.motionIntensity).toBeUndefined();

  // A sample Look with its own page, then Classic again.
  await pick(page, "term");
  await pick(page, "classic");
  // Soft: what the saved screen kept and what the kiosk shows are reported together.
  await expect.configure({ soft: true }).poll(async () => drawn(await storedScreen(scratch.base))).toEqual(fresh);

  // The live kiosk, never reloaded, shows a fresh Classic.
  await expect
    .poll(async () => {
      await settled(kiosk, manifest.kioskZoneSelector);
      return diffSnapshots(freshDom, await kioskSnapshot(kiosk), stillDom);
    }, { timeout: 15_000 })
    .toEqual(NOTHING);
  expect(await kiosk.evaluate(() => (window as unknown as { __notReloaded?: boolean }).__notReloaded)).toBe(true);
  await kiosk.close();
  expect(errors).toEqual([]);
});

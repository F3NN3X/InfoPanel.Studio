import { describe, expect, it } from "vitest";
import { fixtureSensors } from "@/widgets/__fixtures__";
import { SCREEN_TEMPLATES } from "@/lib/screen-templates/catalog";
import { DEFAULT_STATE } from "@/widgets/widget-qa/params";
import { buildScreen, cellPx, SCREEN_LAYOUTS, SCREEN_SIZES, screenPage, screenZones } from "@/widgets/widget-qa/screens";

const sensors = fixtureSensors();
const build = (patch: Partial<typeof DEFAULT_STATE>) => buildScreen({ ...DEFAULT_STATE, ...patch }, sensors);
const profileOf = async (patch: Partial<typeof DEFAULT_STATE>) => {
  const r = await build(patch);
  if ("refused" in r) throw new Error(r.refused);
  return r;
};

describe("widget-qa screens", () => {
  it("lists MyDefault, then every template, and the app's sizes by shape", () => {
    expect(SCREEN_LAYOUTS).toHaveLength(SCREEN_TEMPLATES.length + 1);
    expect(SCREEN_LAYOUTS[0]).toEqual({ id: "my-default", name: "MyDefault" });
    expect(SCREEN_SIZES.find((s) => s.width === 1024 && s.height === 600)).toMatchObject({ hint: "7″ panel", shape: "standard" });
  });

  it("builds MyDefault as 9 pages at 1920x550 with its own theme, and at another size with the same cells", async () => {
    const r = await profileOf({ screen: "my-default" });
    expect(r.profile).toMatchObject({ width: 1920, height: 550, cols: 12, rows: 12 });
    expect(r.profile.pages).toHaveLength(9);
    expect(r.applied?.id).toBe("builtin:look-theme.f3nn3x.anime");
    const small = await profileOf({ screen: "my-default", size: "1024x600" });
    expect(small.profile).toMatchObject({ width: 1024, height: 600, cols: 12, rows: 12 });
    expect(small.profile.pages.map((p) => p.placements)).toEqual(r.profile.pages.map((p) => p.placements));
  });

  it("regrids MyDefault to 16x12, refuses 8x8 naming the widgets, and sets spacing", async () => {
    const ok = await profileOf({ screen: "my-default", cells: "16x12", spacing: "4,6" });
    expect(ok.profile).toMatchObject({ cols: 16, rows: 12, gap: 4, padding: 6 });
    const no = await build({ screen: "my-default", cells: "8x8" });
    expect(no).toHaveProperty("refused");
    expect((no as { refused: string }).refused).toMatch(/\w/);
  });

  it("refuses an unknown screen", async () => {
    expect(await build({ screen: "nope" })).toEqual({ refused: "Unknown screen nope" });
  });

  it("builds a template at its own size and at another, with the same ids on every build", async () => {
    const t = SCREEN_TEMPLATES[0];
    const own = await profileOf({ screen: t.id });
    expect(own.profile).toMatchObject({ width: t.size.width, height: t.size.height });
    expect(own.applied?.id).toBeTruthy();
    const other = await profileOf({ screen: t.id, size: "1024x600" });
    expect(other.profile).toMatchObject({ width: 1024, height: 600 });
    const ids = (r: typeof own) => r.profile.pages.flatMap((p) => p.placements.map((z) => z.id));
    expect(ids(await profileOf({ screen: t.id, size: "1024x600" }))).toEqual(ids(other));
    expect(new Set(ids(other)).size).toBe(ids(other).length);
    expect(ids(other)[0]).toMatch(/-1-1$/);
  });

  it("gives MyDefault's cell as about 156x42", async () => {
    const { profile } = await profileOf({ screen: "my-default" });
    const c = cellPx(profile);
    expect(Math.round(c.w)).toBe(156);
    expect(Math.round(c.h)).toBe(42);
    expect(c.gap).toBe(profile.gap ?? 12);
  });

  it("draws page n of the screen, the last past its end, with that page's zones", async () => {
    const { profile } = await profileOf({ screen: "my-default" });
    const gaming = screenPage(profile, "2");
    expect(gaming.n).toBe(2);
    expect(gaming.view).toMatchObject({ pageId: profile.pages[1].id, width: 1920, height: 550, cols: 12, rows: 12 });
    expect(gaming.view.placements.filter((p) => p.module === "FpsMonitor")).toHaveLength(2);
    expect(screenPage(profile, "").n).toBe(1);
    expect(screenPage(profile, "40").n).toBe(profile.pages.length);
  });

  it("draws a widget package as a placeholder on fixture data and as itself on live data", async () => {
    const { profile } = await profileOf({ screen: "my-default" });
    const { view } = screenPage(profile, "5");
    const fixtures = screenZones(view, false);
    expect(fixtures.filter((z) => z.placeholder).map((z) => z.placement.module)).toEqual(["plugin.f3nn3x.weather"]);
    expect(fixtures.find((z) => z.placement.module === "StreamDeck")?.placeholder).toBe(false);
    expect(screenZones(view, true).some((z) => z.placeholder)).toBe(false);
    expect(screenZones({ ...view, placements: view.placements.map((p) => ({ ...p, visible: false })) }, false)).toEqual([]);
  });
});

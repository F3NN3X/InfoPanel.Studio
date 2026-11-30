import { describe, expect, it } from "vitest";
import { filterLooks, GALLERY_IDS, galleryLooks, lookName, lookPreset } from "@/components/studio/look-gallery-model";
import { DEFAULT_RADIUS, DEFAULT_THEME } from "@/lib/theme";
import { loadLook } from "@/looks";
import type { Look } from "@/looks/look";

const all = async () => (await Promise.all(GALLERY_IDS.map(loadLook))).filter((l): l is Look => l !== undefined);

describe("the Look gallery", () => {
  it("lists Classic and the 13 skins, never the hidden default Look, and no pack (none ships)", async () => {
    const list = galleryLooks(await all());
    expect(list).toHaveLength(14);
    expect(list[0].id).toBe("classic");
    expect(GALLERY_IDS).not.toContain("default");
    expect(GALLERY_IDS).not.toContain("field-kit");
    for (const l of list) expect(l.tags.length, l.id).toBeGreaterThan(0);
  });

  it("applies a Look's id only as widget style, with the built-in colours and corners", async () => {
    const list = galleryLooks(await all());
    const hud = list.find((l) => l.id === "hud")!.preset;
    expect(hud).toMatchObject({ id: "builtin:look-hud", style: { lookId: "hud" }, theme: DEFAULT_THEME, radius: DEFAULT_RADIUS });
    expect(Object.keys(hud.style)).toEqual(["lookId"]);
    expect(lookPreset({ id: "hud", name: "HUD", description: "" }).background).toBeUndefined();
  });

  it("filters by tag and search", async () => {
    const list = galleryLooks(await all());
    expect(filterLooks(list, "light")).toEqual([]);
    expect(filterLooks(list, "all", "neon").every((l) => l.tags.includes("neon") || /neon/i.test(l.name + l.description))).toBe(true);
    expect(filterLooks(list, "retro", "zzz")).toEqual([]);
  });

  it("names a Look without loading it; a removed pack's id is Classic", () => {
    expect([lookName(undefined), lookName("nope"), lookName("default"), lookName("hud"), lookName("term")]).toEqual(["Classic", "Classic", "Classic", "HUD", "Classic"]);
  });
});

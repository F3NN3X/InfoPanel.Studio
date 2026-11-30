import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lookPreset } from "@/components/studio/look-gallery-model";
import type { PreviewItem } from "@/components/studio/theme-live-preview-model";
import { stripItems } from "@/components/studio/theme-strip-model";
import type { AppearancePreset } from "@/lib/appearance-presets";
import { registerSamplePacks, unregisterSamplePacks } from "../../fixtures/packs/sample";

// the sample packs (test data: the app ships none) stand in for the packs this file draws
beforeAll(() => registerSamplePacks());
afterAll(() => unregisterSamplePacks());

const look = (id: string): PreviewItem => ({ id, name: id, preset: lookPreset({ id, name: id, description: "" }), look: true });
const savedTheme = (id: string): PreviewItem => ({ id, name: id, preset: { id, name: id } as AppearancePreset, look: false });

// Browse's order, as `previewOrder` gives it: saved, imported packs, packs in the bundle (the sample packs), plain.
const order = [savedTheme("mine"), look("harbour"), look("field-kit"), look("cyberspec"), look("classic"), look("ink")];
const ids = (list: { id: string }[]) => list.map((i) => i.id);

describe("the theme strip's order", () => {
  it("is packs (imported, then built in), plain themes, then saved themes when nothing is starred", () => {
    expect(ids(stripItems(order, ["harbour"], [], undefined))).toEqual(["harbour", "field-kit", "cyberspec", "classic", "ink", "mine"]);
  });

  it("puts the favourites first in the order they were starred, then the applied theme, then the rest", () => {
    expect(ids(stripItems(order, ["harbour"], ["mine", "cyberspec"], "classic"))).toEqual(["mine", "cyberspec", "classic", "harbour", "field-kit", "ink"]);
  });

  it("does not repeat the applied theme when it is a favourite", () => {
    const list = ids(stripItems(order, [], ["classic"], "classic"));
    expect(list.filter((id) => id === "classic")).toHaveLength(1);
    expect(list[0]).toBe("classic");
  });

  it("drops a favourite that names no theme (deleted, or a pack removed)", () => {
    expect(ids(stripItems(order, [], ["gone", "ink"], undefined))[0]).toBe("ink");
    expect(ids(stripItems(order, [], ["gone"], "also-gone"))).toHaveLength(order.length);
  });

  it("marks theme packs, built in or imported, and no plain or saved theme", () => {
    const pack = Object.fromEntries(stripItems(order, ["harbour"], [], undefined).map((i) => [i.id, i.pack]));
    expect(pack).toEqual({ harbour: true, "field-kit": true, cyberspec: true, classic: false, ink: false, mine: false });
  });
});

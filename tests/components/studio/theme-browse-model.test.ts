import { afterAll, describe, expect, it } from "vitest";
import { browseCounts, browseGroups, browseItems } from "@/components/studio/theme-browse-model";
import { lookPreset } from "@/components/studio/look-gallery-model";
import type { AppearancePreset } from "@/lib/appearance-presets";
import { registerSamplePacks, unregisterSamplePacks } from "../../fixtures/packs/sample";

// a pack in the bundle (the Field Kit sample: test data, the app ships none) is a theme pack card
registerSamplePacks(["field-kit"]);
afterAll(() => unregisterSamplePacks(["field-kit"]));

const look = (id: string, tags: string[]) => ({ id, name: id, description: `${id} theme`, tags, preset: lookPreset({ id, name: id, description: "" }) });
const saved = { id: "mine", name: "Desk night", description: "Saved from Classic", theme: {}, radius: 0.5, style: { lookId: "classic" } } as unknown as AppearancePreset;

const items = browseItems([look("field-kit", ["technical"]), look("classic", ["minimal"])], [saved], [{ id: "harbour", name: "Harbour" }], (p) => lookPreset({ ...p, description: "" }));

describe("Browse themes", () => {
  it("groups a theme pack, a plain theme, and what is the user's (saved themes and imported packs)", () => {
    const g = browseGroups(items, "all", undefined, "");
    expect(g.packs.map((i) => i.id)).toEqual(["field-kit"]);
    expect(g.plain.map((i) => i.id)).toEqual(["classic"]);
    expect(g.yours.map((i) => i.id)).toEqual(["mine", "harbour"]);
    expect(browseCounts(items)).toEqual({ all: 4, favourites: 0, packs: 1, plain: 1, yours: 2 });
  });

  it("filters by kind, tag and search together", () => {
    expect(browseGroups(items, "packs", undefined, "").yours).toEqual([]);
    expect(browseGroups(items, "all", "technical", "").packs).toHaveLength(1);
    expect(browseGroups(items, "all", "technical", "").plain).toHaveLength(0);
    expect(browseGroups(items, "all", undefined, "night").yours.map((i) => i.id)).toEqual(["mine"]);
  });

  it("heads the list with the favourites, in the order they were starred, and shows each card once", () => {
    const g = browseGroups(items, "all", undefined, "", ["harbour", "gone", "classic"]);
    expect(g.favourites.map((i) => i.id)).toEqual(["harbour", "classic"]);
    expect(g.yours.map((i) => i.id)).toEqual(["mine"]);
    expect(g.plain).toEqual([]);
    expect(g.packs.map((i) => i.id)).toEqual(["field-kit"]);
    expect(browseCounts(items, ["harbour", "gone", "classic"]).favourites).toBe(2);
  });

  it("Favourites shows only them; Packs, Plain and Yours leave a favourite in its own group", () => {
    const starred = ["mine", "field-kit"];
    const only = browseGroups(items, "favourites", undefined, "", starred);
    expect(only.favourites.map((i) => i.id)).toEqual(["mine", "field-kit"]);
    expect([only.yours, only.packs, only.plain]).toEqual([[], [], []]);
    const packs = browseGroups(items, "packs", undefined, "", starred);
    expect(packs.favourites).toEqual([]);
    // under Packs, an installed pack (harbour) is a pack too
    expect(packs.packs.map((i) => i.id)).toEqual(["harbour", "field-kit"]);
    expect(browseGroups(items, "yours", undefined, "", starred).yours.map((i) => i.id)).toEqual(["mine", "harbour"]);
  });

  it("the tag and the search narrow the favourites too", () => {
    const starred = ["mine", "field-kit", "classic"];
    expect(browseGroups(items, "favourites", "technical", "", starred).favourites.map((i) => i.id)).toEqual(["field-kit"]);
    expect(browseGroups(items, "favourites", undefined, "night", starred).favourites.map((i) => i.id)).toEqual(["mine"]);
  });
});

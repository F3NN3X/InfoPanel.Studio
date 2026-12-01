import { afterAll, describe, expect, it } from "vitest";
import { BROWSE_FILTERS, browseCounts, browseGroups, browseItems } from "@/components/studio/theme-browse-model";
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
  it("groups the packs you installed apart from the saved themes and from the built-in packs and themes", () => {
    const g = browseGroups(items, "all", undefined, "");
    expect(g.installed.map((i) => i.id)).toEqual(["harbour"]);
    expect(g.saved.map((i) => i.id)).toEqual(["mine"]);
    expect(g.packs.map((i) => i.id)).toEqual(["field-kit"]);
    expect(g.plain.map((i) => i.id)).toEqual(["classic"]);
    expect(browseCounts(items)).toEqual({ all: 4, favourites: 0, installed: 1, builtin: 2, saved: 1 });
  });

  it("Installed sits beside Favourites in the filter row", () => {
    expect(BROWSE_FILTERS.map((f) => f.label)).toEqual(["All", "Favourites", "Installed", "Built-in", "Saved"]);
  });

  it("filters by kind, tag and search together", () => {
    expect(browseGroups(items, "builtin", undefined, "").installed).toEqual([]);
    expect(browseGroups(items, "builtin", undefined, "").saved).toEqual([]);
    expect(browseGroups(items, "installed", undefined, "").packs).toEqual([]);
    expect(browseGroups(items, "all", "technical", "").packs).toHaveLength(1);
    expect(browseGroups(items, "all", "technical", "").plain).toHaveLength(0);
    expect(browseGroups(items, "all", undefined, "night").saved.map((i) => i.id)).toEqual(["mine"]);
  });

  it("heads the list with the favourites, in the order they were starred, and shows each card once", () => {
    const g = browseGroups(items, "all", undefined, "", ["harbour", "gone", "classic"]);
    expect(g.favourites.map((i) => i.id)).toEqual(["harbour", "classic"]);
    expect(g.installed).toEqual([]);
    expect(g.saved.map((i) => i.id)).toEqual(["mine"]);
    expect(g.plain).toEqual([]);
    expect(g.packs.map((i) => i.id)).toEqual(["field-kit"]);
    expect(browseCounts(items, ["harbour", "gone", "classic"]).favourites).toBe(2);
  });

  it("Favourites shows only them; Installed, Built-in and Saved leave a favourite in its own group", () => {
    const starred = ["mine", "field-kit"];
    const only = browseGroups(items, "favourites", undefined, "", starred);
    expect(only.favourites.map((i) => i.id)).toEqual(["mine", "field-kit"]);
    expect([only.installed, only.saved, only.packs, only.plain]).toEqual([[], [], [], []]);
    const builtin = browseGroups(items, "builtin", undefined, "", starred);
    expect(builtin.favourites).toEqual([]);
    expect(builtin.packs.map((i) => i.id)).toEqual(["field-kit"]);
    expect(builtin.installed).toEqual([]);
    expect(browseGroups(items, "installed", undefined, "", starred).installed.map((i) => i.id)).toEqual(["harbour"]);
    expect(browseGroups(items, "saved", undefined, "", starred).saved.map((i) => i.id)).toEqual(["mine"]);
  });

  it("the tag and the search narrow the favourites too", () => {
    const starred = ["mine", "field-kit", "classic"];
    expect(browseGroups(items, "favourites", "technical", "", starred).favourites.map((i) => i.id)).toEqual(["field-kit"]);
    expect(browseGroups(items, "favourites", undefined, "night", starred).favourites.map((i) => i.id)).toEqual(["mine"]);
  });
});

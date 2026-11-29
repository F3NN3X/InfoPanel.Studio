import { describe, expect, it } from "vitest";
import type { LibraryItem } from "@/lib/library";
import { BUILTIN_STYLES } from "@/lib/builtin-styles";
import { builtinItems, configItems, isBuiltinItem } from "@/lib/my-library/config-items";
import { panelPresets } from "@/lib/panelPresets";
import {
  buildIndex,
  cardLine,
  collectionCounts,
  collectionItems,
  flagOf,
  hintOf,
  isConfigItem,
  usedByScreen,
} from "@/lib/my-library/model";

const config = {
  panelPresets: [],
  stylePresets: [{ id: "s1", name: "Hot readout", settings: {} }],
};

const file = (over: Partial<LibraryItem>): LibraryItem => ({
  id: "lib_1",
  kind: "image",
  name: "bg.png",
  createdAt: "2026-10-01T00:00:00Z",
  updatedAt: "2026-10-01T00:00:00Z",
  files: [`${"a".repeat(64)}.png`],
  meta: {},
  copies: [],
  ...over,
});

describe("configItems", () => {
  const items = configItems(config);

  it("shows saved and built-in Styles, and no Theme, palette or skin", () => {
    expect(items.some((i) => ["theme", "skin", "island"].includes(i.kind))).toBe(false);
    expect(items.filter((i) => i.kind === "style").map((i) => i.name)).toEqual(["Hot readout", ...BUILTIN_STYLES.map((s) => s.name)]);
  });

  it("carries a Style's settings as data", () => {
    expect(items.find((i) => i.name === "Matte dark")?.data).toMatchObject({ settings: { surface: "matte-dark" } });
  });

  it("are all read-only stand-ins: never removed from the Library, never flagged Unused", () => {
    const index = buildIndex(items);
    for (const item of items) {
      expect(isConfigItem(item)).toBe(true);
      expect(flagOf(item, index)).toBeNull();
    }
    expect(isConfigItem(file({}))).toBe(false);
  });

  it("says what an item is on its card: format, duration and size", () => {
    expect(cardLine(items.find((i) => i.name === "Frosted")!)).toBe("Widget style");
    expect(cardLine(file({ kind: "video", meta: { type: "mp4", duration: 12, size: 2048 } }))).toBe("MP4 · 0:12 · 2.0 KB");
    expect(cardLine(file({ meta: { type: "png", size: 1_800_000 } }))).toMatch(/^PNG · 1\.\d MB$/);
  });
});

describe("builtinItems", () => {
  const template = { id: "general", name: "General", size: { width: 1920, height: 1080 } } as never;

  it("lists every built-in panel, then the screen templates once their catalog loads", () => {
    const now = builtinItems();
    expect(now.filter((i) => i.kind === "panel")).toHaveLength(panelPresets.length);
    expect(now.some((i) => i.kind === "template" || i.kind === "skin" || i.kind === "island")).toBe(false);
    const later = builtinItems({ templates: [template] });
    expect(later.find((i) => i.kind === "template")).toMatchObject({ name: "General", meta: { width: 1920, height: 1080 } });
  });

  it("are built-ins: tagged so, never flagged Not used, sorted into their own collections", () => {
    const items = builtinItems({ templates: [template] });
    const index = buildIndex(items);
    for (const item of items) {
      expect(isBuiltinItem(item)).toBe(true);
      expect(isConfigItem(item)).toBe(true);
      expect(flagOf(item, index)).toBeNull();
    }
    const counts = collectionCounts(index);
    expect(counts.templates).toBe(1);
    expect(counts.unused).toBe(0);
  });

});

describe("type collections", () => {
  const items = [...configItems(config), file({ id: "i", kind: "image" }), file({ id: "v", kind: "video" }), file({ id: "s", kind: "svg" }), file({ id: "f", kind: "font" })];
  const index = buildIndex(items);

  it("counts Styles, and All yours as everything but the built-ins", () => {
    const counts = collectionCounts(index);
    expect(counts.styles).toBe(1 + BUILTIN_STYLES.length);
    expect(counts.yours).toBe(items.length - BUILTIN_STYLES.length);
    expect(counts.fonts).toBe(1);
    expect(collectionItems("yours", index).map((i) => i.id)).toEqual(expect.arrayContaining(["i", "v", "s", "f", "cfg-style:s1"]));
  });

  it("gives each type collection its hint, and none to the smart ones", () => {
    expect(hintOf("styles")).toBe("A widget style is one widget’s saved style. Apply from a widget’s Style tab.");
    expect(hintOf("recent")).toBeUndefined();
  });
});

describe("usedByScreen", () => {
  it("keeps what has a placed copy in the screen, and none of the stand-ins", () => {
    const a = file({ id: "a", copies: [{ profileId: "bar" }] });
    const b = file({ id: "b", copies: [{ profileId: "panel" }, { profileId: "bar" }] });
    const c = file({ id: "c", copies: [{ profileId: "panel" }] });
    const used = usedByScreen([a, b, c, ...configItems(config)], "bar");
    expect(used.map((i) => i.id)).toEqual(["a", "b"]);
  });
});

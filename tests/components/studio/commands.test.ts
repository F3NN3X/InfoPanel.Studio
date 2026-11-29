import { describe, expect, it } from "vitest";
import type { Placement } from "@/lib/layout";
import type { ModuleSetting } from "@/modules/types";
import { buildCommands, matchScore, rankCommands, type CommandState } from "@/components/studio/commands";

const zone = (id: string, colStart: number, rowStart: number, visible = true): Placement => ({
  id,
  module: "blank",
  colStart,
  rowStart,
  colSpan: 1,
  rowSpan: 1,
  visible,
});

const setting = (key: string, label: string, group?: string): ModuleSetting => ({
  key,
  label,
  type: "number",
  default: 0,
  group,
});

const base: CommandState = {
  insertables: [
    { kind: "module", id: "SystemOverview", title: "System Overview" },
    { kind: "panel", id: "cpu", title: "CPU" },
  ],
  profiles: [{ id: "p1", name: "Desk", width: 1920, height: 1080 }],
  pages: [{ id: "main", name: "Main" }],
  currentPage: "main",
  placements: [zone("b", 3, 2), zone("a", 1, 1)],
  selected: null,
  context: null,
  widget: null,
  canPasteWidget: false,
  canUndo: false,
  canRedo: false,
  showGrid: true,
  enforced: false,
  appearancePresets: [],
};

const ids = (state: CommandState) => buildCommands(state).map((c) => c.id);

describe("buildCommands", () => {
  it("offers adding every widget and panel, profiles with Auto, and zones in reading order", () => {
    const list = ids(base);
    expect(list).toContain("add:module:SystemOverview");
    expect(list).toContain("add:panel:cpu");
    expect(list).toContain("profile:auto");
    expect(list).toContain("profile:p1");
    expect(list.filter((id) => id.startsWith("select:"))).toEqual(["select:a", "select:b"]);
    for (const id of ["save", "export", "import", "shortcuts", "grid", "zoom-fit"]) {
      expect(list).toContain(id);
    }
    expect(list).toContain("drawer:add");
    // One entry per destination, plus Live, Manage screens and Help (SPEC §13), and none of the retired "Open drawer" ones.
    for (const id of ["live", "manage-screens", "help", "go:design", "go:library", "go:data", "go:alerts", "go:settings:app", "theme", "settings"]) {
      expect(list).toContain(id);
    }
    expect(list.filter((id) => id.startsWith("drawer:"))).toEqual(["drawer:add", "drawer:layers"]);
  });

  it("keeps what moved into Screens menus in the palette: Import .infopanel, the kiosk link, Always open and Move per screen", () => {
    const three = { ...base, profiles: ["p1", "p2", "p3"].map((id) => ({ id, name: id.toUpperCase(), width: 800, height: 480 })) };
    const list = buildCommands(three);
    const action = (id: string) => list.find((c) => c.id === id)?.action;
    expect(action("import-infopanel")).toEqual({ type: "import", prefer: "canvas-zone" });
    expect(action("add-display")).toEqual({ type: "copy-kiosk-link" });
    expect(action("always-open:p2")).toEqual({ type: "screen-always-open", id: "p2" });
    // The first can't move earlier and the last can't move later.
    expect(action("screen-earlier:p1")).toBeUndefined();
    expect(action("screen-later:p1")).toEqual({ type: "screen-move", id: "p1", by: 1 });
    expect(action("screen-earlier:p3")).toEqual({ type: "screen-move", id: "p3", by: -1 });
    expect(action("screen-later:p3")).toBeUndefined();
  });

  it("offers each saved theme with its background, keeping the level's, and on all screens, at the level Theme is set to", () => {
    const themes = buildCommands({ ...base, appearancePresets: [{ id: "t1", name: "Desk" }], themeLevel: "Gaming" }).filter((c) => c.group === "Themes");
    expect(themes.map((c) => [c.label, c.hint, c.action])).toEqual([
      ["Apply theme: Desk", "Gaming", { type: "apply-appearance", id: "t1", keepBackground: false }],
      ["Apply theme, keep background: Desk", "Gaming", { type: "apply-appearance", id: "t1", keepBackground: true }],
      ["Apply theme to all screens: Desk", undefined, { type: "apply-appearance-all", id: "t1" }],
    ]);
    expect(buildCommands({ ...base, appearancePresets: [{ id: "t1", name: "Desk" }] }).find((c) => c.id === "appearance:t1")?.hint).toBe("This screen");
  });

  it("keeps what left the header reachable: Browse themes, Import a pack, Save as new theme, Update, Apply to other screens, Font", () => {
    const list = buildCommands(base);
    const of = (id: string) => list.find((c) => c.id === id);
    expect(of("browse-themes")?.action).toEqual({ type: "open-theme", section: "browse" });
    expect(of("import-pack")?.action).toEqual({ type: "open-theme", section: "import" });
    expect(of("save-theme-new")?.action).toEqual({ type: "open-theme", section: "save-new" });
    expect(of("update-theme")?.action).toEqual({ type: "open-theme", section: "update" });
    expect(of("apply-theme-screens")?.action).toEqual({ type: "open-theme", section: "apply-screens" });
    expect([of("font")?.label, of("font")?.action]).toEqual(["Theme › Font", { type: "open-theme", section: "font" }]);
    expect(of("text")?.action).toEqual({ type: "open-theme", section: "type" });
  });

  it("offers favourites: browse them, favourite or unfavourite the applied theme, and apply each built-in favourite", () => {
    const list = (state: Partial<CommandState>) => buildCommands({ ...base, ...state });
    const browse = list({}).find((c) => c.id === "browse-favourites");
    expect(browse?.label).toBe("Browse themes: favourites");
    expect(browse?.action).toEqual({ type: "open-theme", section: "favourites" });
    expect(list({}).some((c) => c.id === "favourite-applied")).toBe(false);
    const add = list({ appliedTheme: { id: "cyberspec", name: "Cyberspec", favourite: false } }).find((c) => c.id === "favourite-applied");
    expect([add?.label, add?.action]).toEqual(["Favourite this theme", { type: "toggle-favourite", id: "cyberspec" }]);
    const remove = list({ appliedTheme: { id: "cyberspec", name: "Cyberspec", favourite: true } }).find((c) => c.id === "favourite-applied");
    expect(remove?.label).toBe("Remove Cyberspec from favourites");
    // A saved favourite already has its "Apply theme" entry; a built-in one gets its own.
    const themes = list({
      appearancePresets: [{ id: "t1", name: "Desk" }],
      favourites: [{ id: "t1", name: "Desk", saved: true }, { id: "cyberspec", name: "Cyberspec", saved: false }],
      themeLevel: "Gaming",
    }).filter((c) => c.group === "Themes" && c.label.startsWith("Apply theme:"));
    expect(themes.map((c) => [c.label, c.hint, c.action])).toEqual([
      ["Apply theme: Desk", "Gaming", { type: "apply-appearance", id: "t1", keepBackground: false }],
      ["Apply theme: Cyberspec", "Gaming", { type: "apply-favourite", id: "cyberspec" }],
    ]);
  });

  it("lists undo / redo only when there is something to undo / redo", () => {
    expect(ids(base)).not.toContain("undo");
    expect(ids(base)).not.toContain("redo");
    const list = ids({ ...base, canUndo: true, canRedo: true });
    expect(list).toContain("undo");
    expect(list).toContain("redo");
  });

  it("adds the selected zone's actions and its settings and the card jumps", () => {
    const glow: ModuleSetting = { ...setting("glow", "Glow", "Border, glow & CSS"), section: "border" };
    const threshold = setting("warnAt", "Warn at", "Thresholds");
    const commands = buildCommands({
      ...base,
      selected: zone("a", 1, 1, false),
      context: { kind: "widget", defs: [glow, threshold] },
    });
    const byId = new Map(commands.map((c) => [c.id, c]));
    expect(byId.get("zone:visible")?.label).toBe("Show widget");
    expect(byId.has("zone:duplicate")).toBe(true);
    expect(byId.has("zone:remove")).toBe(true);
    expect(byId.has("zone:pick")).toBe(true);
    const glowId = [...byId.keys()].find((id) => id.endsWith(":glow"))!;
    expect(byId.get(glowId)?.action).toMatchObject({ type: "goto-setting", key: "glow" });
    expect(byId.get(glowId)?.hint).toBe("Border & glow");
    expect(byId.get("zone:card:colors")?.action).toEqual({ type: "goto-card", id: "colors" });
    const warnId = [...byId.keys()].find((id) => id.endsWith(":warnAt"))!;
    expect(byId.get(warnId)?.action).toMatchObject({ type: "goto-setting", key: "warnAt" });
    expect(byId.get(warnId)?.hint).toBe("Thresholds");
  });

});

describe("matchScore / rankCommands", () => {
  it("ranks prefix over word start over substring", () => {
    expect(matchScore("System", "sys")).toBe(3);
    expect(matchScore("Add widget: System", "sys")).toBe(2);
    expect(matchScore("Filesystem", "sys")).toBe(1);
    expect(matchScore("Add widget: System", "add sys")).toBe(0.5);
    expect(matchScore("Zoom in", "sys")).toBe(0);
  });

  it("filters and orders commands, keeping the original order for ties", () => {
    const commands = buildCommands(base);
    const ranked = rankCommands(commands, "sys");
    expect(ranked[0].id).toBe("add:module:SystemOverview");
    expect(ranked.every((c) => matchScore(c.label, "sys") > 0)).toBe(true);
    expect(rankCommands(commands, "  ")).toEqual(commands);
    expect(rankCommands(commands, "zoom").map((c) => c.id)).toEqual(["zoom-fit", "zoom-in", "zoom-out"]);
  });

});

describe("buildCommands with several zones selected", () => {
  const a = zone("a", 1, 1);
  const b = zone("b", 3, 2, false);

  it("offers hide, duplicate, remove and align for the whole selection only; distribute needs three zones", () => {
    const list = buildCommands({ ...base, selected: b, selection: [a, b] });
    const group = list.filter((c) => c.group === "Selected widgets");
    expect(group.map((c) => c.label)).toEqual([
      "Duplicate 2 widgets",
      "Hide 2 widgets",
      "Remove 2 widgets",
      "Align left",
      "Align right",
      "Align top",
      "Align bottom",
      "Match width of the primary widget",
      "Match height of the primary widget",
    ]);
    const three = buildCommands({ ...base, selected: b, selection: [a, b, zone("c", 5, 5)] });
    expect(three.filter((c) => c.id.startsWith("zone:distribute")).map((c) => c.action)).toEqual([
      { type: "arrange", op: "distribute-h" },
      { type: "arrange", op: "distribute-v" },
    ]);
    expect(list.some((c) => c.id === "zone:pick")).toBe(false);
  });

});

describe("buildCommands page commands", () => {
  const two = { ...base, pages: [{ id: "main", name: "Main" }, { id: "g", name: "Games" }] };
  const pageIds = (state: CommandState) => ids(state).filter((id) => id.startsWith("page:"));

  it("offers going to each page, adding, duplicating and renaming; no stepping or deleting with one page", () => {
    expect(pageIds(base)).toEqual(["page:go:main", "page:add", "page:duplicate", "page:rename"]);
  });

  it("adds next, previous and delete with several pages", () => {
    expect(pageIds(two)).toEqual([
      "page:go:main",
      "page:go:g",
      "page:add",
      "page:next",
      "page:prev",
      "page:duplicate",
      "page:rename",
      "page:delete",
    ]);
  });

});

describe("the canvas entries", () => {
  it("are in the palette in Edit and absent outside it", () => {
    expect(ids(base)).not.toContain("canvas:preview");
    const canvas = { showRulers: false, snap: true, hasSelection: false, layer: "page" as const, pageIndex: 0, pageCount: 1, rotation: null, thumbsPinned: true };
    const list = buildCommands({ ...base, canvas });
    expect(list.find((c) => c.id === "canvas:preview")?.action).toEqual({ type: "canvas", op: "preview" });
    expect(list.map((c) => c.id)).toContain("canvas:rename-screen");
  });
});

// A widget package's manifest settings as inspector rows (Phase 6), the values its guest gets, and the inspector finding them.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { zoneDefs } from "@/components/studio/inspector/zone-fields";
import type { Placement } from "@/lib/layout";
import { recipeModule } from "@/widgets/recipe/resolve";
import { guestSettings, learnManifest, settingRow } from "@/widgets/scripted/package-settings";
import { widgetManifest, type PackageInfo, type WidgetManifest } from "@/widgets/scripted/packages";

const EXAMPLE = JSON.parse(readFileSync("widgets/example/widget.json", "utf8"));

describe("manifest settings as rows", () => {
  it("maps each setting type to the inspector's", () => {
    expect(settingRow({ id: "units", label: "Units", type: "choice", default: "c", options: [{ value: "c", label: "Celsius" }, { value: "f", label: "Fahrenheit" }] })).toMatchObject({ key: "units", type: "select", default: "c", group: "Options", tab: "show" });
    expect(settingRow({ id: "warnAt", label: "Warn at", type: "number", min: 40, max: 110, default: 80 })).toMatchObject({ type: "number", default: 80, min: 40, max: 110 });
    expect(settingRow({ id: "on", type: "toggle", default: true })).toMatchObject({ type: "boolean", default: true, label: "on" });
    expect(settingRow({ id: "tags", type: "multi", default: ["a", "b"], options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] })).toMatchObject({ type: "select", multiple: true, default: "a,b" });
    expect(settingRow({ id: "tint", type: "color", default: "#ff0000" })).toMatchObject({ type: "color", default: "#ff0000" });
    expect(settingRow({ id: "temp", type: "sensor" })).toMatchObject({ type: "sensor", default: "" });
    expect(settingRow({ id: "name", type: "text", help: "Shown on the card" })).toMatchObject({ type: "text", default: "", hint: "Shown on the card" });
  });

  it("gives the guest the defaults under the placement's values, a multi setting as a list", () => {
    const m = { settings: [{ id: "units", type: "choice", default: "c" }, { id: "tags", type: "multi", default: ["a"] }, { id: "warnAt", type: "number", default: 80 }] } as WidgetManifest;
    expect(guestSettings(m, undefined)).toEqual({ units: "c", tags: ["a"], warnAt: 80 });
    expect(guestSettings(m, { units: "f", tags: "a,b", title: "GPU" })).toEqual({ units: "f", tags: ["a", "b"], warnAt: 80, title: "GPU" });
    expect(guestSettings(m, { tags: "" })).toMatchObject({ tags: [] });
  });
});

describe("the inspector", () => {
  it("finds a package's rows once its module learned the manifest", () => {
    const id = "plugin.example.gpu-temps";
    const zone = { id: "z1", module: id, colStart: 1, rowStart: 1, colSpan: 3, rowSpan: 2, visible: true } as Placement;
    const mod = recipeModule(id)!;
    const before = zoneDefs(zone).length;
    const info = { id, kind: "widget", origin: "import", manifest: EXAMPLE } as PackageInfo;
    learnManifest(mod, widgetManifest(info));
    const rows = zoneDefs(zone);
    expect(rows.length).toBe(before + EXAMPLE.settings.length);
    expect(rows.filter((r) => r.group === "Options").map((r) => r.key)).toEqual(EXAMPLE.settings.map((s: { id: string }) => s.id));
    expect(mod.title).toBe(EXAMPLE.title);
    // a package that goes away: back to the standard rows
    learnManifest(mod, undefined);
    expect(zoneDefs(zone).length).toBe(before);
  });

  it("leaves out a setting with a standard row's key, and learning the manifest again adds no rows", () => {
    const id = "plugin.example.clash";
    const zone = { id: "z1", module: id, colStart: 1, rowStart: 1, colSpan: 3, rowSpan: 2, visible: true } as Placement;
    const mod = recipeModule(id)!;
    const before = zoneDefs(zone).length;
    const manifest = { ...EXAMPLE, settings: [{ id: "graph", label: "Graph shows", type: "choice", default: "60", options: [{ value: "5", label: "5 minutes" }, { value: "60", label: "1 hour" }] }, { id: "units", label: "Units", type: "toggle" }] };
    const info = { id, kind: "widget", origin: "import", manifest } as PackageInfo;
    for (let i = 0; i < 3; i++) learnManifest(mod, widgetManifest(info));
    const rows = zoneDefs(zone);
    expect(rows.length).toBe(before + 1);
    expect(rows.filter((r) => r.key === "graph").map((r) => r.label)).toEqual(["Graph style"]);
    expect(rows.filter((r) => r.group === "Options").map((r) => r.key)).toEqual(["units"]);
  });
});

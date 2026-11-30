import { describe, expect, it } from "vitest";
import { lookPreset } from "@/components/studio/look-gallery-model";
import { withLookAt, type ThemeAt } from "@/components/studio/theme-cards";
import { CONFIG_VERSION, readConfig, type DashboardConfig, type MonitorProfile, type Placement, type StoredConfig } from "@/lib/layout";
import { mainPage } from "@/lib/pages";
import { applyLookToLevel } from "@/lib/theme-apply";
import { snapshotLooks, withVariantSnapshots, type VariantsOf } from "@/lib/theme-variant-snapshots";
import { resolveVariants, type Look, type ResolvedVariant } from "@/looks/look";
import cyberspec from "../fixtures/packs/sample/cyberspec/look.json";

// A config saved before the Variant knob recorded its pick (owner, 2026-11-24): the variant a level shows goes into its
// snapshot at load, so the next Look picked takes it away; nothing the level shows changes.

const NIGHT: ResolvedVariant[] = [
  { id: "night", name: "Night", values: { accent: "#5FA7FF", ok: "#00ff00" } },
  { id: "dusk", name: "Dusk", values: { accent: "#da950b", ok: "#00ff00" } },
];
const variantsOf: VariantsOf = (id) => (id === "night-test" ? NIGHT : undefined);

const zone = (id: string, settings?: Placement["settings"]): Placement => ({ id, module: "SensorValue", colStart: 1, rowStart: 1, colSpan: 1, rowSpan: 1, visible: true, ...(settings ? { settings } : {}) });
const applied = (values: Record<string, string> = { lookId: "night-test" }) => ({ id: "builtin:look-night-test", name: "Night test", values });

const screen = (extra: Partial<MonitorProfile> = {}): MonitorProfile => ({
  id: "p1",
  name: "P1",
  width: 1920,
  height: 550,
  cols: 12,
  rows: 4,
  fit: "fill",
  pages: [mainPage([zone("z1")])],
  widgetTheme: { values: { lookId: "night-test", accent: "#5fa7ff", ok: "#00ff00" } },
  appliedTheme: applied(),
  ...extra,
});
const config = (p: MonitorProfile): DashboardConfig => ({ version: CONFIG_VERSION, activeProfile: "auto", profiles: [p] });
const p1 = (c: DashboardConfig) => c.profiles[0];

describe("withVariantSnapshots", () => {
  it("adds the variant a screen shows to its snapshot, the values as stored; what the screen shows is unchanged", () => {
    const out = withVariantSnapshots(config(screen()), variantsOf);
    expect(p1(out).appliedTheme?.values).toEqual({ lookId: "night-test", accent: "#5fa7ff", ok: "#00ff00" });
    expect(p1(out).widgetTheme).toEqual(screen().widgetTheme);
  });

  it("is idempotent: a second run returns the same config", () => {
    const once = withVariantSnapshots(config(screen()), variantsOf);
    expect(withVariantSnapshots(once, variantsOf)).toBe(once);
  });

  it("leaves a variant matched in part, or with a key the user changed since", () => {
    const partial = config(screen({ widgetTheme: { values: { lookId: "night-test", accent: "#5fa7ff" } } }));
    expect(withVariantSnapshots(partial, variantsOf)).toBe(partial);
    const edited = config(screen({ widgetTheme: { values: { lookId: "night-test", accent: "#ac8ff8", ok: "#00ff00" } } }));
    expect(withVariantSnapshots(edited, variantsOf)).toBe(edited);
  });

  it("leaves a level with no Look that has variants, or with no snapshot", () => {
    const classic = config(screen({ widgetTheme: { values: { accent: "#5fa7ff", ok: "#00ff00" } } }));
    expect(withVariantSnapshots(classic, variantsOf)).toBe(classic);
    const unknown = config(screen({ widgetTheme: { values: { lookId: "hud", accent: "#5fa7ff", ok: "#00ff00" } } }));
    expect(withVariantSnapshots(unknown, variantsOf)).toBe(unknown);
    const { appliedTheme: _a, ...bare } = screen();
    const none = config(bare);
    expect(withVariantSnapshots(none, variantsOf)).toBe(none);
  });

  it("a page that wears the Look itself: into its snapshot; one that follows its screen reads the screen's Look", () => {
    const own = mainPage([zone("z1")]);
    const page = { ...own, widgetTheme: { values: { lookId: "night-test", accent: "#da950b", ok: "#00ff00" }, follow: { skin: false, colors: false } }, appliedTheme: applied() };
    const out = withVariantSnapshots(config(screen({ widgetTheme: { values: { lookId: "hud" } }, pages: [page] })), variantsOf);
    expect(p1(out).pages[0].appliedTheme?.values).toEqual({ lookId: "night-test", accent: "#da950b", ok: "#00ff00" });
    const following = { ...page, widgetTheme: { values: { accent: "#da950b", ok: "#00ff00" }, follow: { colors: false } } };
    const read = withVariantSnapshots(config(screen({ pages: [following] })), variantsOf);
    expect(p1(read).pages[0].appliedTheme?.values).toEqual({ lookId: "night-test", accent: "#da950b", ok: "#00ff00" });
  });

  it("a widget's variant goes into the writes of the level whose Look it wears; one with a Look of its own is left", () => {
    const p = screen({ widgetTheme: { values: { lookId: "night-test" } }, pages: [mainPage([zone("z1", { accent: "#da950b", ok: "#00ff00", label: "CPU" }), zone("z2", { lookId: "hud", accent: "#da950b", ok: "#00ff00" })])] });
    const out = withVariantSnapshots(config(p), variantsOf);
    expect(p1(out).appliedTheme?.zones).toEqual({ z1: { was: {}, now: { accent: "#da950b", ok: "#00ff00" } } });
    expect(p1(out).pages).toBe(p.pages);
    expect(withVariantSnapshots(out, variantsOf)).toBe(out);
  });

  it("names the Looks its themed levels wear, but Classic", () => {
    expect(snapshotLooks(config(screen()))).toEqual(["night-test"]);
    expect(snapshotLooks(config(screen({ widgetTheme: { values: {} } })))).toEqual([]);
  });
});

describe("a config saved with a variant as the screen's own (before the fix)", () => {
  const look = (id: string) => lookPreset({ id, name: id, description: "" });
  const TARGET = { kind: "profile" as const, profileId: "p1" };
  const AT: ThemeAt = { level: "screen", profileId: "p1" };
  // Cyberspec's Voltage, from the sample pack (a test fixture): the app no longer ships Cyberspec
  const voltage = resolveVariants(cyberspec as unknown as Look).find((v) => v.id === "voltage")!;
  const { widgetTheme: _w, appliedTheme: _a, ...bare } = screen();
  // what the Variant knob saved: the values written as the level's own, the snapshot without them
  const saved = withLookAt(applyLookToLevel(config(bare), look("cyberspec"), TARGET), AT, voltage.values);

  it("a Look with the variant in the snapshot is taken away with it by the next Look", () => {
    expect(p1(applyLookToLevel(saved, look("classic"), TARGET)).widgetTheme?.values).toMatchObject(voltage.values);
    const recorded = withVariantSnapshots(saved, (id) => (id === "cyberspec" ? [voltage] : undefined));
    expect(p1(recorded).appliedTheme?.values).toEqual({ lookId: "cyberspec", ...voltage.values });
    expect(p1(applyLookToLevel(recorded, look("classic"), TARGET)).widgetTheme?.values).toEqual({ lookId: "classic" });
  });

  it("reads as saved where the Look is not one this build has (a removed pack's): nothing recorded, nothing lost", async () => {
    const read = await readConfig(JSON.parse(JSON.stringify(saved)) as StoredConfig);
    expect(p1(read).widgetTheme).toEqual(p1(saved).widgetTheme);
    expect(p1(read).appliedTheme?.values).toEqual(p1(saved).appliedTheme?.values);
  });
});

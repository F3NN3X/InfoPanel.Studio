import { describe, expect, it } from "vitest";
import { withKnob } from "@/components/studio/inspector/zone-fields";
import { withAccentAt, withTokens, type ThemeAt } from "@/components/studio/theme-cards";
import { derivedFor, withKnobOnView } from "@/components/studio/use-variant-looks";
import { CONFIG_VERSION, readConfig, type DashboardConfig, type MonitorProfile, type Placement, type ProfileView, type StoredConfig } from "@/lib/layout";
import { resolveTheme } from "@/lib/theme";
import { modules } from "@/modules";
import { mainPage, profileWithPage } from "@/lib/pages";
import { DERIVED_KEYS, followedZoneSnapshot, holdsDerived, withDerivedColours, type Derive } from "@/lib/theme-derived-colours";
import { deriveColour, rederived, VARIANT_COLOURS, type Look } from "@/looks/look";
import cyberspecLook from "../fixtures/packs/sample/cyberspec/look.json";
import paperLook from "../fixtures/packs/sample/paper/look.json";
import type { ModuleSettings } from "@/modules/types";

// Owner call 2026-11-28 (the page rail ignores the theme's accent): a screen that once wore Cyberspec Crimson, its accent
// changed to green since and its Look set back to Classic, kept Crimson's text and secondary text (derived from Crimson's
// red), so its rail's icons were pink beside a green active bar. A variant's derived colours follow the level's accent.

const CRIMSON = "#FF3B45";
const GREEN = "#53be70";
const TEXT = { from: "accent", l: 0.94, c: 0.03 } as const;
const MUTED = { from: "accent", l: 0.68, cMul: 0.5 } as const;
/** Crimson's values as the Variant knob writes them. */
const crimson = { accent: CRIMSON, textColor: deriveColour(CRIMSON, TEXT)!, mutedColor: deriveColour(CRIMSON, MUTED)!, ok: "#2BF59A", warn: "#FFD23F", crit: "#FF3B45" };
// No Look with variants ships with the app: Cyberspec's and Paper's Looks are the sample packs' (test fixtures).
const cyberspec = cyberspecLook as unknown as Look;
const paper = paperLook as unknown as Look;
const looks: readonly Look[] = [cyberspec, paper];
const derive: Derive = (values, to, from) => looks.reduce<Record<string, string> | undefined>((hit, look) => hit ?? rederived(look, values, to, from), undefined);

const screen = (values: ModuleSettings, extra: Partial<MonitorProfile> = {}): MonitorProfile => ({
  id: "desk",
  name: "Desk",
  width: 1920,
  height: 550,
  cols: 12,
  rows: 4,
  fit: "fill",
  pages: [mainPage([])],
  widgetTheme: { values },
  ...extra,
});
const config = (p: MonitorProfile): DashboardConfig => ({ version: CONFIG_VERSION, activeProfile: "auto", profiles: [p] });

describe("rederived (a variant's derived colours from another accent)", () => {
  it("works Crimson's text and secondary text out again from the level's accent", () => {
    expect(rederived(cyberspec, { ...crimson, accent: GREEN }, GREEN)).toEqual({ textColor: deriveColour(GREEN, TEXT), mutedColor: deriveColour(GREEN, MUTED) });
  });

  it("from the accent as it was, for an accent picked over a variant", () => {
    const now = { ...crimson, accent: GREEN, textColor: deriveColour(GREEN, TEXT)!, mutedColor: deriveColour(GREEN, MUTED)! };
    expect(rederived(cyberspec, now, "#2dd4bf", GREEN)).toEqual({ textColor: deriveColour("#2dd4bf", TEXT), mutedColor: deriveColour("#2dd4bf", MUTED) });
  });

  it("leaves a level whose colours follow its accent already, one that changed one of them, and a Look without derived colours", () => {
    expect(rederived(cyberspec, crimson, CRIMSON)).toBeUndefined();
    expect(rederived(cyberspec, { ...crimson, accent: GREEN, textColor: "#ffffff" }, GREEN)).toBeUndefined();
    expect(rederived(paper, { ...crimson, accent: GREEN }, GREEN)).toBeUndefined();
  });

  it("knows every key a variant may derive", () => {
    expect([...DERIVED_KEYS].sort()).toEqual(VARIANT_COLOURS.filter((k) => k !== "accent").sort());
  });
});

describe("withDerivedColours (a config read)", () => {
  it("gives a Classic screen left with Crimson's text its accent's text, in its snapshot too, and keeps its status colours", () => {
    const p = screen({ ...crimson, accent: GREEN }, { appliedTheme: { id: "builtin:look-cyberspec", name: "Cyberspec", values: { textColor: crimson.textColor, radius: "5" } } });
    const out = withDerivedColours(config(p), derive).profiles[0];
    expect(out.widgetTheme?.values).toMatchObject({ accent: GREEN, textColor: deriveColour(GREEN, TEXT), mutedColor: deriveColour(GREEN, MUTED), ok: "#2BF59A", warn: "#FFD23F", crit: "#FF3B45" });
    expect(out.appliedTheme?.values).toEqual({ textColor: deriveColour(GREEN, TEXT), radius: "5" });
  });

  it("does the same for a page's own theme", () => {
    const page = { ...mainPage([]), widgetTheme: { values: { ...crimson, accent: GREEN } } };
    const out = withDerivedColours(config(screen({}, { pages: [page] })), derive).profiles[0].pages[0];
    expect(out.widgetTheme?.values?.textColor).toBe(deriveColour(GREEN, TEXT));
  });

  it("is the same config where nothing needs it", () => {
    const c = config(screen({ ...crimson }));
    expect(withDerivedColours(c, derive)).toBe(c);
    const plain = config(screen({ accent: GREEN }));
    expect(holdsDerived(plain)).toBe(false);
    expect(withDerivedColours(plain, derive)).toBe(plain);
  });

  // No Look with variants ships now, but a config saved while Cyberspec did may still hold its derived colours: the read keeps its rules.
  it("runs on read, so the kiosk and the studio draw the text in the accent's hue", async () => {
    const read = await readConfig(config(screen({ ...crimson, accent: GREEN })) as unknown as StoredConfig);
    expect(read.profiles[0].widgetTheme?.values?.textColor).toBe(deriveColour(GREEN, TEXT));
  });
});

describe("an accent picked over a variant (the Theme editor's Accent knob and row)", () => {
  const SCREEN: ThemeAt = { level: "screen", profileId: "desk" };
  const p = screen({ lookId: "cyberspec", ...crimson }, { appliedTheme: { id: "builtin:look-cyberspec", name: "Cyberspec", values: { lookId: "cyberspec", ...crimson } } });

  it("takes the variant's derived colours along, in the snapshot too", () => {
    const derived = derivedFor(looks, p.widgetTheme!.values!, GREEN);
    expect(derived).toEqual({ textColor: deriveColour(GREEN, TEXT), mutedColor: deriveColour(GREEN, MUTED) });
    const out = withAccentAt(config(p), SCREEN, { accent: GREEN }, p.widgetTheme!.values!, derived).profiles[0];
    expect(out.widgetTheme?.values).toMatchObject({ accent: GREEN, ...derived });
    expect(out.appliedTheme?.values).toMatchObject({ accent: CRIMSON, ...derived });
  });

  it("takes nothing along where the level shows no variant's derived colours", () => {
    expect(derivedFor(looks, { accent: CRIMSON, textColor: "#ffffff" }, GREEN)).toBeUndefined();
    expect(derivedFor(looks, { textColor: crimson.textColor }, GREEN)).toBeUndefined();
    expect(derivedFor([], p.widgetTheme!.values!, GREEN)).toBeUndefined();
  });
});

describe("a palette's accent picked over a variant (withTokens)", () => {
  const SCREEN = { level: "screen", profileId: "desk" } as const;
  const p = screen({ lookId: "cyberspec", ...crimson }, { appliedTheme: { id: "builtin:look-cyberspec", name: "Cyberspec", values: { lookId: "cyberspec", ...crimson } } });
  const tokens = resolveTheme(p).tokens;
  const derivePalette = (v: ModuleSettings, to: string) => derivedFor(looks, v, to);

  it("takes the variant's derived colours along with the accent, in the snapshot too", () => {
    const out = withTokens(config(p), SCREEN, tokens, GREEN, derivePalette).profiles[0];
    const want = { textColor: deriveColour(GREEN, TEXT), mutedColor: deriveColour(GREEN, MUTED) };
    expect(out.widgetTheme?.values).toMatchObject({ accent: GREEN, ...want, crit: "#FF3B45" });
    expect(out.appliedTheme?.values).toMatchObject({ accent: GREEN, ...want });
  });

  it("leaves a colour the user changed since (the secondary text still follows, as Monochrome derives it alone), and writes as before without a variant's colours", () => {
    const own = screen({ lookId: "cyberspec", ...crimson, textColor: "#ffffff" });
    expect(withTokens(config(own), SCREEN, tokens, GREEN, derivePalette).profiles[0].widgetTheme?.values).toMatchObject({ accent: GREEN, textColor: "#ffffff", mutedColor: deriveColour(GREEN, MUTED) });
    const plain = screen({ accent: CRIMSON });
    expect(withTokens(config(plain), SCREEN, tokens, GREEN, derivePalette).profiles[0].widgetTheme?.values).toEqual({ accent: GREEN });
  });
});

describe("a widget's Accent knob over a variant of its own (withKnobOnView)", () => {
  // its colours its own (Colors custom), so its variant's values apply
  const z1: Placement = { id: "z1", module: "SensorValue", colStart: 1, rowStart: 1, colSpan: 1, rowSpan: 1, visible: true, settings: { ...crimson }, follow: { colors: false } };
  const z2: Placement = { ...z1, id: "z2", settings: { accent: CRIMSON } };
  const mod = modules.find((m) => m.id === "SensorValue")!;
  const knob = (z: Placement, patch: ModuleSettings) => withKnob(z, {}, mod.settings ?? [], patch);
  const want = { textColor: deriveColour(GREEN, TEXT)!, mutedColor: deriveColour(GREEN, MUTED)! };
  // a theme's writes into the widgets (#411): what it wrote into z1, and z2's accent
  const snapshot = { id: "builtin:look-cyberspec", name: "Cyberspec", values: { lookId: "cyberspec" }, zones: { z1: { was: {}, now: { ...crimson } }, z2: { was: {}, now: { accent: CRIMSON } } } };
  const view = (zones: Placement[]): ProfileView => ({ ...profileWithPage(screen({ lookId: "cyberspec" }, { appliedTheme: snapshot, pages: [mainPage(zones)] })) });

  it("takes the variant's derived colours along into the widget's own values and into the screen's snapshot of them", () => {
    const out = withKnobOnView(view([z1, z2]), new Set(["z1", "z2"]), looks, { accent: GREEN }, knob);
    expect(out.placements[0].settings).toMatchObject({ accent: GREEN, ...want, crit: "#FF3B45" });
    // a widget with no variant of its own takes the accent alone
    expect(out.placements[1].settings).toEqual({ accent: GREEN });
    // the snapshot follows the derived colours only: the accent, the user's, stays the theme's as it wrote it
    expect(out.appliedTheme?.zones?.z1.now).toEqual({ ...crimson, ...want });
    expect(out.appliedTheme?.zones?.z2).toEqual(snapshot.zones.z2);
    expect(out.appliedTheme?.values).toBe(snapshot.values);
  });

  it("leaves a colour changed since, the snapshot where it holds none of them, the widgets it does not edit, and another knob", () => {
    const changed = { ...z1, settings: { ...crimson, mutedColor: "#123456" } };
    const out = withKnobOnView(view([changed, z2]), new Set(["z1"]), looks, { accent: GREEN }, knob);
    expect(out.placements[0].settings).toMatchObject({ accent: GREEN, textColor: crimson.textColor, mutedColor: "#123456" });
    expect(out.appliedTheme).toBe(snapshot);
    expect(out.placements[1]).toBe(z2);
    const radius = withKnobOnView(view([z1]), new Set(["z1"]), looks, { radius: "8" }, knob);
    expect(radius.placements[0].settings).toMatchObject({ ...crimson, radius: "8" });
    expect(radius.appliedTheme).toBe(snapshot);
  });

  it("writes the derived colours without a snapshot to follow (a screen no theme was applied to)", () => {
    const plain = { ...profileWithPage(screen({ lookId: "cyberspec" }, { pages: [mainPage([z1])] })) };
    const out = withKnobOnView(plain, new Set(["z1"]), looks, { accent: GREEN }, knob);
    expect(out.placements[0].settings).toMatchObject(want);
    expect(out.appliedTheme).toBeUndefined();
  });
});

describe("followedZoneSnapshot", () => {
  it("is the same snapshot for a widget it wrote nothing into", () => {
    const applied = { id: "t", name: "T", values: {} };
    expect(followedZoneSnapshot(applied, "z1", crimson, { textColor: "#ffffff" })).toBe(applied);
  });
});

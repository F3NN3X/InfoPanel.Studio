import { upgradeConfig } from "@/lib/config-upgrade";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { levelText } from "@/components/studio/thresholds-control";
import { shownValue, zoneLookValues } from "@/components/studio/inspector/zone-fields";
import { modules } from "@/modules";
import type { ModuleSettings } from "@/modules/types";
import type { NowPlayingProps } from "@/widgets/now-playing/NowPlaying";
import { tuningLookOf, vizStyleOf } from "@/widgets/now-playing/settings";
import { fixtureSensors } from "@/widgets/__fixtures__";
import parity from "@tests/lib/__fixtures__/v8-parity.json";
import { CONFIG_VERSION, type Placement, type StoredConfig } from "@/lib/layout";
import { profileWithPage } from "@/lib/pages";
import { migratePlacementV8, migrateProfileV8, migrateSettingsV8 } from "@/lib/settings-migrate";
import { PARITY_CASES } from "@/lib/settings-migrate.v8.cases";
import { appearanceOf, resolveWith } from "@/lib/style-resolve";

// The frozen v7 markup was captured with Wave Link up (through its plugin's keys); the server's own state says so here.
vi.mock("@/lib/audio-control", async (orig) => {
  const real = await orig<typeof import("@/lib/audio-control")>();
  return { ...real, useAudio: () => ({ ...real.EMPTY_AUDIO, wavelink: { ...real.EMPTY_AUDIO.wavelink, status: "up" as const } }) };
});

const seen = vi.hoisted(() => [] as unknown[]);
vi.mock("@/widgets/now-playing/NowPlaying", async (orig) => {
  const m = await orig<typeof import("@/widgets/now-playing/NowPlaying")>();
  return { ...m, default: (p: NowPlayingProps) => (seen.push(p), m.default(p)) };
});

const zone = (id: string, module: string, extra: Record<string, unknown> = {}) => ({ id, module, colStart: 1, rowStart: 1, colSpan: 3, rowSpan: 2, visible: true, ...extra });

const stored = (version: number, placements: Record<string, unknown>[], profile: Record<string, unknown> = {}): StoredConfig =>
  ({
    version,
    activeProfile: "auto",
    profiles: [{ id: "p", name: "Desk", width: 1920, height: 1080, cols: 12, rows: 6, fit: "scroll", pages: [{ id: "main", name: "Main", placements }], ...profile }],
  }) as unknown as StoredConfig;

const zonesOf = (c: ReturnType<typeof upgradeConfig>): Placement[] => c.profiles[0].pages[0].placements;
const one = (module: string, settings: ModuleSettings, extra: Record<string, unknown> = {}) => zonesOf(upgradeConfig(stored(7, [zone("a", module, { settings, ...extra })])))[0];
const v8 = (module: string, settings: ModuleSettings) => migrateSettingsV8(module, settings, true).settings;

/** Each zone of a loaded config rendered as the kiosk does (its settings resolved under the profile's theme). */
function renders(config: ReturnType<typeof upgradeConfig>): Record<string, { markup: string; props?: unknown }> {
  const view = profileWithPage(config.profiles[0]);
  const appearance = appearanceOf(config, view);
  const out: Record<string, { markup: string; props?: unknown }> = {};
  for (const z of view.placements) {
    const mod = modules.find((m) => m.id === z.module)!;
    seen.length = 0;
    const sensors = Object.fromEntries(Object.entries(fixtureSensors()).filter(([k]) => !k.startsWith("plugins.fps-plugin.")));
    // InfoPanel's RTSS now reports the 0.1% low itself (the v7 markup read PresentMon's, its one fallback reading).
    sensors["plugins.InfoPanel.RTSS.rtss.0.1% low"] = { value: 62, unit: "FPS", name: "0.1% Low FPS" };
    const markup = renderToStaticMarkup(mod.render(sensors, resolveWith(appearance, z.settings, z.follow, undefined, mod.settings)) as never);
    out[z.id] = { markup, ...(z.module === "NowPlaying" ? { props: propsOf(seen.at(-1)) } : {}) };
  }
  return out;
}
/**
 * A render with each lucide icon's drawing left out (its svg and attributes stay): the frozen v7 markup is about the settings a zone
 * migrates to, and lucide redraws icons between releases (1.87 moved Battery and Brain), which is no migration's doing. The icons'
 * own geometry is held to lucide's, byte for byte, by tests/lib/infopanel/elements/icons.test.ts.
 */
const LUCIDE_SVG = /(<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"[^>]*viewBox="0 0 24 24"[^>]*stroke="currentColor"[^>]*>)[\s\S]*?(<\/svg>)/g;
const withoutIconPaths = (r: { markup: string; props?: unknown } | undefined) => r && { ...r, markup: r.markup.replace(LUCIDE_SVG, "$1$2") };
const propsOf = (p: unknown) => JSON.parse(JSON.stringify(p, (k, v) => (k === "data" || k === "names" || k === "look" || typeof v === "function" ? undefined : v)));

describe("v8 render parity", () => {
  const config = upgradeConfig(stored(7, PARITY_CASES.map((c) => zone(c.id, c.module, { ...(c.settings ? { settings: c.settings } : {}), ...(c.follow ? { follow: c.follow } : {}) }))));
  // The frozen v7 markup was captured at the snapshot's own time (Mon 12 Oct 2026, 20:49:26); Clock now reads the device clock, so it is pinned there.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 9, 12, 20, 49, 26));
  const after = renders(config);
  vi.useRealTimers();
  it("renders every case as it did under v7", () => {
    for (const { id } of PARITY_CASES) expect(withoutIconPaths(after[id]), id).toEqual(withoutIconPaths(parity.renders[id as keyof typeof parity.renders]));
  });
});

describe("v8 NowPlaying: the visualiser keys under their v2 names", () => {
  it.each([
    ["vizRamp", "vizColor1", "#00ff00"],
    ["waveformSensitivity", "vizGain", 2],
    ["waveformFadeEdges", "vizFade", false],
  ] as const)("%s → %s", (old, key, value) => {
    expect(v8("NowPlaying", { [old]: value })).toEqual({ [key]: value });
  });

  it("keeps a value already under its v2 name", () => {
    expect(v8("NowPlaying", { vizRamp: "#00ff00", vizColor1: "#0000ff" })).toEqual({ vizColor1: "#0000ff" });
  });

  it.each([
    [{ waveformVariant: "dots" }, { vizStyle: "dots" }],
    [{ waveformVariant: "bars" }, undefined],
    [{ waveformVariant: "nope" }, undefined],
    [{ vizEngine: "waveform" }, { vizStyle: "scroll" }],
    [{ vizEngine: "waveform", waveformVariant: "line" }, { vizStyle: "scroll", vizScrollAs: "line" }],
    [{ vizEngine: "waveform", waveformMode: "static", waveformVariant: "line" }, { vizStyle: "line" }],
    [{ vizEngine: "bars", visualizerMirrored: true }, { vizStyle: "mirror" }],
    [{ vizEngine: "mini", waveformVariant: "radial", waveform: true, visualizer: false, waveformActive: true, visualizerIdle: "pulse", visualizerLoading: true }, { vizStyle: "radial" }],
  ] as const)("the old engine keys %j → %j", (input, out) => {
    expect(v8("NowPlaying", input)).toEqual(out);
    // what it drew, read the same way before and after
    if (out) expect(vizStyleOf({ ...out })).toBe(vizStyleOf({ ...input }));
  });

  it("reads the old bar shape keys into the gap, shape and floor, as they drew", () => {
    const input = { waveformBarWidth: 6, waveformBarGap: 2, waveformBarRadius: 0, waveformMinBarHeight: 10 };
    const out = v8("NowPlaying", input)!;
    expect(out).toEqual({ vizGap: 25, vizShape: "square", vizMinPx: 10 });
    const before = tuningLookOf(input);
    const after = tuningLookOf(out);
    expect({ gap: (out.vizGap as number) / 100, shape: out.vizShape, minPx: after.minPx }).toEqual({ gap: before.gap, shape: before.shape, minPx: before.minPx });
  });

  it("drops shape keys at their defaults, and keeps a chosen gap or shape", () => {
    expect(v8("NowPlaying", { waveformBarWidth: 3, waveformBarGap: 1, waveformBarRadius: 1.5, waveformMinBarHeight: 4 })).toBeUndefined();
    expect(v8("NowPlaying", { waveformBarWidth: 6, vizGap: 40, waveformBarRadius: 0, vizShape: "pill" })).toEqual({ vizGap: 40, vizShape: "pill" });
    expect(v8("NowPlaying", { waveformBarRadius: 4, vizShape: "auto" })).toEqual({ vizShape: "round" });
  });

  it("leaves other widgets' keys alone", () => {
    expect(v8("Visualizer", { ramp: "#fff", waveformVariant: "line" })).toEqual({ ramp: "#fff", waveformVariant: "line" });
  });
});

describe("v8 SensorGroup: auto → mode", () => {
  it.each([
    [{ auto: true }, { mode: "auto" }],
    [{ auto: false, maxRows: 4 }, { maxRows: 4 }],
    [{ auto: true, mode: "pick" }, { mode: "pick" }],
  ] as const)("%j → %j", (input, out) => {
    expect(v8("SensorGroup", input)).toEqual(out);
  });
});

describe("v8: Widget colors custom where an own colour gained a role", () => {
  it.each([
    ["SystemOverview", { cpuColor: "#ff0000" }],
    ["NowPlaying", { vizRamp: "#00ff00" }],
    ["SensorGroup", { fanColor: "#00ff00" }],
    ["AudioMeter", { hotColor: "#ff00ff" }],
    ["Visualizer", { ramp: "thermal" }],
    ["Bluetooth", { batteryMidColor: "#ff0000" }],
  ] as const)("%s %j", (module, settings) => {
    expect(one(module, settings).follow).toEqual({ palette: false });
    // a v7 flag said follow, but the colour applied regardless
    expect(one(module, settings, { follow: { palette: true } }).follow).toEqual({ palette: false });
  });

  it("not without an own colour, nor for a colour row without a role", () => {
    expect(one("SystemOverview", { cpuColor: "", label: "X" }).follow).toBeUndefined();
    expect(one("AudioMeter", { showMute: false }).follow).toBeUndefined();
    expect(one("Bluetooth", { view: "status", batteryLowColor: "" }).follow).toBeUndefined();
    expect(one("FpsMonitor", { view: "gauge", ringColor: "" }).follow).toBeUndefined();
    expect(one("SteamFriends", { sort: "name" }).follow).toBeUndefined();
    expect(one("PlaytimeShare", { color2: "" }).follow).toBeUndefined();
    expect(one("GpuRings", { outer: "load" }).follow).toBeUndefined();
    expect(one("Thermals", { fanColor: "" }).follow).toBeUndefined();
    expect(one("DiskIO", { showHistory: false }).follow).toBeUndefined();
    expect(one("Visualizer", { ramp: "", mode: "wave" }).follow).toBeUndefined();
    expect(one("WaveLink", { showFader: false }).follow).toBeUndefined();
  });

  it("keeps the other flags, and an explicit Use theme on v8 data", () => {
    expect(one("SystemOverview", { cpuColor: "#ff0000" }, { follow: { colors: false } }).follow).toEqual({ colors: false, palette: false });
    expect(migrateSettingsV8("SystemOverview", { cpuColor: "#ff0000" }, false).custom).toEqual([]);
  });
});

describe("v8 FpsMonitor: the Trend view reads as its preset", () => {
  it.each([[undefined], [false], [true]])("view trend with sparkline %s stores the sparkline on", (sparkline) => {
    const settings = { view: "trend", ...(sparkline === undefined ? {} : { sparkline }) };
    expect(v8("FpsMonitor", settings)).toEqual({ view: "trend", sparkline: true });
  });

  it("leaves the other views, and other widgets with a view, alone", () => {
    expect(v8("FpsMonitor", { view: "gauge" })).toEqual({ view: "gauge" });
    expect(v8("FpsMonitor", { view: "frametime", sparkline: false })).toEqual({ view: "frametime", sparkline: false });
    expect(v8("Bluetooth", { view: "trend" })).toEqual({ view: "trend" });
  });

  it("is idempotent", () => {
    const once = v8("FpsMonitor", { view: "trend" })!;
    expect(v8("FpsMonitor", once)).toEqual(once);
  });

  it("keeps a v8 Trend zone's sparkline switched off across loads", () => {
    const off = { view: "trend", sparkline: false };
    expect(migrateSettingsV8("FpsMonitor", off, false).settings).toEqual(off);
  });
});

describe("v8: the chain from v3", () => {
  it("a v3 media zone reaches v8 through the legacy zones, v6 and v7", () => {
    const [z] = zonesOf(
      upgradeConfig({
        version: 3,
        profiles: [{ id: "p", name: "Desk", width: 1920, height: 1080, cols: 12, rows: 6, pages: [{ id: "main", name: "Main", placements: [zone("a", "mediamodern", { settings: { waveform: true, waveformMode: "static", waveformVariant: "line", liveSource: "x", vizRamp: "#00ff00" } })] }] }],
      } as unknown as StoredConfig)
    );
    expect(z.module).toBe("NowPlaying");
    expect(z.settings).toMatchObject({ vizStyle: "line", vizDevices: "x", vizColor1: "#00ff00", progress: "visualizer" });
    for (const key of ["waveform", "waveformMode", "waveformVariant", "vizEngine", "liveSource", "vizRamp"]) expect(z.settings, key).not.toHaveProperty(key);
    expect(z.follow).toEqual({ palette: false });
  });

  it("a v4 hardware list reaches v8 in auto mode", () => {
    const [z] = zonesOf(upgradeConfig(stored(4, [zone("a", "SensorGroup", { settings: { auto: true, groupDecimals: "1" } })])));
    expect(z.settings).toEqual({ mode: "auto", decimals: "1" });
  });
});

describe("v8: idempotence", () => {
  const legacy = stored(7, [
    zone("a", "NowPlaying", { settings: { vizEngine: "waveform", waveformVariant: "line", visualizerBarCount: 32, vizRamp: "#00ff00" } }),
    zone("b", "SensorGroup", { settings: { auto: true } }),
    zone("c", "SystemOverview", { settings: { cpuColor: "#ff0000" } }),
  ]);

  it("a migrated config migrates to itself, at the current version", () => {
    const once = upgradeConfig(legacy);
    expect(once.version).toBe(CONFIG_VERSION);
    expect(CONFIG_VERSION).toBeGreaterThanOrEqual(8);
    expect(upgradeConfig(JSON.parse(JSON.stringify(once)))).toEqual(once);
  });

  it("the profile and placement steps are no-ops on v8 data", () => {
    const p = upgradeConfig(legacy).profiles[0];
    expect(migrateProfileV8(p, { legacy: false })).toBe(p);
    for (const z of p.pages[0].placements) expect(migratePlacementV8(z, { legacy: false })).toBe(z);
  });
});

describe("§9 item 8: tempUnit f in the profile", () => {
  const config = upgradeConfig(
    stored(
      8,
      [
        zone("wx", "Weather"),
        zone("so", "SystemOverview", { settings: { details: "full" } }),
        zone("sg", "SensorGroup", { settings: { sensors: "libre.amd_ryzen_9_9950x3d_core__tctl_tdie" } }),
        zone("sg-auto", "SensorGroup", { settings: { mode: "auto" } }),
      ],
      { widgetTheme: { values: { tempUnit: "f" } } }
    )
  );
  const out = renders(config);
  const celsius = renders(upgradeConfig(stored(8, zonesOf(config).map(({ id, module, settings }) => zone(id, module, settings ? { settings } : {})))));

  it.each(["wx", "so", "sg", "sg-auto"])("%s reads °F", (id) => {
    expect(out[id].markup).not.toEqual(celsius[id].markup);
    if (id !== "wx") expect(out[id].markup).toContain("°F");
  });

  it("turns the temperature threshold scale to °F with them", () => {
    const view = profileWithPage(config.profiles[0]);
    const appearance = appearanceOf(config, view);
    const so = view.placements.find((z) => z.id === "so")!;
    const unit = shownValue(zoneLookValues(so, appearance), "tempUnit", { key: "tempUnit", label: "Temperature", type: "select", default: "c", section: "format" });
    expect(unit).toBe("f");
    expect(levelText(80, "temp", unit as "f")).toBe("176°F");
  });
});

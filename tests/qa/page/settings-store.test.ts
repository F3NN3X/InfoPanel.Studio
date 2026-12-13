import { describe, expect, it } from "vitest";
import { parseQaUrl } from "@/qa/engine";
import { applyDefaults, changesIn, createSettingsStore, DEFAULT_SETTINGS, parseSettings, serializeSettings, SETTINGS_KEY, type QaSettings } from "@/qa/page/settings-store";

const set = (patch: Partial<QaSettings>): QaSettings => ({ ...DEFAULT_SETTINGS, ...patch });
const start = (search: string, s: QaSettings) => applyDefaults(parseQaUrl(search), search, s);

describe("parseSettings", () => {
  it("is the default for nothing, for text that is not JSON and for what is not an object", () => {
    for (const raw of [null, "", "nope", "[]", "3"]) expect(parseSettings(raw)).toEqual(DEFAULT_SETTINGS);
  });
  it("round-trips settings", () => {
    const s = set({ panel: "800x480/6x4", spans: "2x1,3x1", look: "midnight", variant: "dark", canvas: "free", reads: { truncated: true, tiny: false, wasted: true, stacked: false }, strip: false });
    expect(parseSettings(serializeSettings(s))).toEqual(s);
  });
  it("drops what it cannot read", () => {
    expect(parseSettings(JSON.stringify({ panel: "wide", spans: "x", canvas: "nope", variant: "dark", reads: { tiny: "no" }, strip: 0 }))).toEqual(DEFAULT_SETTINGS);
  });
  it("keeps a variant only with its look", () => {
    expect(parseSettings(JSON.stringify({ variant: "dark" })).variant).toBe("");
  });
  it("has no Data default", () => {
    expect(Object.keys(parseSettings(JSON.stringify({ data: "live" })))).not.toContain("data");
  });
});

describe("applyDefaults", () => {
  const s = set({ panel: "800x480/6x4", spans: "2x1,3x1", look: "midnight", variant: "dark", canvas: "free" });
  it("lays the defaults in where the address says nothing", () => {
    const u = start("?qa", s);
    expect(u).toMatchObject({ look: "midnight", variant: "dark", canvas: "free", spans: [[2, 1], [3, 1]], data: "fixtures" });
    expect(u.panel).toMatchObject({ width: 800, height: 480, cols: 6, rows: 4 });
  });
  it("lets the address win, each default on its own", () => {
    expect(start("?qa&look=neon", s).look).toBe("neon");
    expect(start("?qa&look=neon", s).variant).toBe("");
    expect(start("?qa&look=neon&variant=lite", s).variant).toBe("lite");
    expect(start("?qa&panel=1920x1080", s).panel).toMatchObject({ width: 1920 });
    expect(start("?qa&canvas=screen", s).canvas).toBe("screen");
    expect(start("?qa&spans=1x1", s).spans).toEqual([[1, 1]]);
    expect(start("?qa&sizes=classic", s).spans).toEqual([]);
  });
  it("opens a named widget on Sizes, not on the default canvas", () => {
    expect(start("?qa&w=Clock", s).canvas).toBe("sizes");
  });
  it("wears Classic sizes as a default, and never sets the data", () => {
    const u = start("?qa&data=stress", set({ spans: "classic" }));
    expect(u).toMatchObject({ classic: true, data: "stress" });
    expect(start("?qa", s).data).toBe("fixtures");
  });
  it("leaves the address as it is with the default settings", () => {
    expect(start("?qa&w=Clock&look=neon", DEFAULT_SETTINGS)).toEqual(parseQaUrl("?qa&w=Clock&look=neon"));
  });
});

describe("changesIn", () => {
  it("counts the fields that differ", () => {
    expect(changesIn(DEFAULT_SETTINGS, DEFAULT_SETTINGS)).toBe(0);
    expect(changesIn(set({ look: "a", strip: false, reads: { ...DEFAULT_SETTINGS.reads, tiny: false } }), DEFAULT_SETTINGS)).toBe(3);
  });
});

describe("createSettingsStore", () => {
  it("saves to the storage and reads it back", () => {
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    const store = createSettingsStore(storage);
    let told = 0;
    store.subscribe(() => told++);
    store.save(set({ look: "midnight" }));
    expect(told).toBe(1);
    expect(data.has(SETTINGS_KEY)).toBe(true);
    expect(createSettingsStore(storage).get().look).toBe("midnight");
  });
  it("keeps settings for the visit when the storage refuses", () => {
    const store = createSettingsStore({ getItem: () => null, setItem: () => { throw new Error("full"); } });
    store.save(set({ look: "x" }));
    expect(store.get().look).toBe("x");
  });
});

import { describe, expect, it } from "vitest";
import { parseDisplayItemsXml, parseProfileXml } from "@/lib/infopanel/parse.ts";
import type { DisplayItem } from "@/lib/infopanel/schema.ts";
import { isBound, type BoundItem } from "@/lib/infopanel/sensors.ts";
import { toStored, type StoreInput } from "@/lib/infopanel/import/stored.ts";
import { ZEROS } from "@/lib/infopanel/render/scene.ts";
import { assetUrl, canvasSensor, fitScale, keptScreenshot, keyOf, KeyHistory, openCanvas } from "@/lib/infopanel/canvas.ts";
import { storedCanvasKeys } from "@/lib/infopanel/canvas-keys.ts";

const parse = (body: string) => parseDisplayItemsXml(`<ArrayOfDisplayItem xmlns:xsi="x">${body}</ArrayOfDisplayItem>`).items;
const profile = parseProfileXml("<Profile><Name>P</Name><Width>800</Width><Height>480</Height></Profile>").profile;
const HASH = "a".repeat(64);

const ITEMS = parse(
  '<DisplayItem xsi:type="SensorDisplayItem"><Name>cpu</Name><SensorType>Libre</SensorType><LibreSensorId>/cpu/0</LibreSensorId></DisplayItem>' +
    '<DisplayItem xsi:type="GroupDisplayItem"><DisplayItems>' +
    '<DisplayItem xsi:type="GraphDisplayItem"><Name>g</Name><SensorType>Libre</SensorType><LibreSensorId>/gpu/0</LibreSensorId></DisplayItem>' +
    '<DisplayItem xsi:type="TextDisplayItem"><Name>t</Name><Font>Orbitron</Font></DisplayItem>' +
    "</DisplayItems></DisplayItem>",
);

function stored(over: Partial<StoreInput> = {}) {
  const keys = new Map<DisplayItem, string>([[ITEMS[0], "libre.cpu"]]);
  const group = ITEMS[1] as Extract<DisplayItem, { kind: "Group" }>;
  keys.set(group.DisplayItems[0], "libre.gpu");
  const s = toStored({
    name: "ARCv2", origin: "file", dataApi: null, defaultMode: "infopanel", profile, items: ITEMS, fonts: [],
    assets: new Map(),
    keyOf: (item) => (keys.has(item) ? { key: keys.get(item), via: "exact" } : isBound(item) ? { via: "unresolved" } : null),
    ...over,
  });
  // As the config holds it: plain JSON.
  return JSON.parse(JSON.stringify({ ...s, assets: [{ name: "Logo.PNG", hash: HASH, type: "png", size: 10 }, { name: "x.svg", hash: HASH, type: "svg", size: 1 }, { name: "notes.txt", hash: HASH, type: "other", size: 1 }] }));
}

describe("openCanvas", () => {
  it("decodes the stored form and indexes keys, history keys and fonts", () => {
    const c = openCanvas(stored());
    expect(c.profile.Width).toBe(800);
    expect(c.keys).toEqual(["libre.cpu", "libre.gpu"]);
    expect([...c.historyKeys]).toEqual(["libre.gpu"]);
    expect(c.fonts.map((f) => f.font)).toContain("Orbitron");
    const graph = (c.items[1] as Extract<DisplayItem, { kind: "Group" }>).DisplayItems[0];
    expect(keyOf(c, graph)).toBe("libre.gpu");
    expect(keyOf(c, c.items[0])).toBe("libre.cpu");
    // What the graph draws: its width over its step (graphParts), the seed's length.
    const g = graph as Extract<DisplayItem, { kind: "Graph" }>;
    expect([...c.graphPoints]).toEqual([["libre.gpu", Math.floor(g.Width / g.Step) + 2]]);
  });

  it("caches per stored object", () => {
    const raw = stored();
    expect(openCanvas(raw)).toBe(openCanvas(raw));
    expect(openCanvas(stored())).not.toBe(openCanvas(raw));
  });

  it("maps assets by lower-case name to the asset store, none for types it does not take", () => {
    const c = openCanvas(stored());
    expect(c.assets.get("logo.png")).toEqual({ hash: HASH, url: `/api/assets/${HASH}.png` });
    expect(c.assets.get("x.svg")?.url).toBe(`/api/assets/${HASH}.svg`);
    expect(c.assets.get("notes.txt")?.url).toBeNull();
  });

  it("throws for something that is not a stored canvas", () => {
    expect(() => openCanvas({ format: "nope" })).toThrow("Not an imported InfoPanel canvas");
  });
});

describe("storedCanvasKeys", () => {
  it("reads the keys straight from the JSON, groups included", () => {
    expect(storedCanvasKeys(stored())).toEqual(["libre.cpu", "libre.gpu"]);
  });

  it("tolerates anything", () => {
    expect(storedCanvasKeys(undefined)).toEqual([]);
    expect(storedCanvasKeys({ items: [null, 1, { $: { key: 5 } }, { DisplayItems: "x" }] })).toEqual([]);
  });
});

describe("assetUrl", () => {
  it("uses the asset store's extensions", () => {
    expect(assetUrl(HASH, "jpeg")).toBe(`/api/assets/${HASH}.jpg`);
    expect(assetUrl(HASH, "bmp")).toBe(`/api/assets/${HASH}.bmp`);
    expect(assetUrl(HASH, "other")).toBeNull();
  });
});

describe("canvasSensor", () => {
  const sensor = ITEMS[0] as BoundItem;
  const plugin = { ...sensor, SensorType: "Plugin" } as BoundItem;

  it("reads unbound as InfoPanel does", () => {
    expect(canvasSensor(sensor, null, {}, () => [])).toEqual({ reading: null, history: ZEROS });
    expect(canvasSensor(plugin, null, {}, () => [])).toEqual({ reading: null, history: [] });
  });

  it("reads the key's value and history", () => {
    const s = canvasSensor(sensor, "libre.cpu", { "libre.cpu": { value: 42, unit: "°C", min: 1, max: 50, avg: 30 } }, () => [1, 2]);
    expect(s.reading).toEqual({ now: 42, min: 1, max: 50, avg: 30, unit: "°C" });
    expect(s.history).toEqual([1, 2]);
  });
});

describe("KeyHistory", () => {
  it("records numbers per key, once per values object", () => {
    const h = new KeyHistory();
    const v1 = { a: { value: 1 }, b: { text: "x" } };
    h.record(["a", "b"], v1);
    h.record(["a", "b"], v1);
    h.record(["a", "b"], { a: { value: 2 } });
    expect(h.get("a")).toEqual([1, 2]);
    expect(h.get("b")).toEqual([]);
  });

  it("keeps at most InfoPanel's 4096 samples", () => {
    const h = new KeyHistory();
    for (let i = 0; i < 4100; i++) h.record(["a"], { a: { value: i } });
    expect(h.get("a")).toHaveLength(4096);
    expect(h.get("a")[0]).toBe(4);
  });

  it("puts a seeded past before the samples taken, once per key, within the 4096", () => {
    const h = new KeyHistory(1_000);
    expect(h.since).toBe(1_000);
    h.record(["a"], { a: { value: 9 } });
    h.seed("a", [1, 2, 3]);
    h.record(["a"], { a: { value: 10 } });
    expect(h.get("a")).toEqual([1, 2, 3, 9, 10]);
    // A second answer (a remount racing the first) never repeats the past.
    h.seed("a", [1, 2, 3]);
    expect(h.get("a")).toEqual([1, 2, 3, 9, 10]);
    h.seed("b", Array.from({ length: 5000 }, (_, i) => i));
    expect(h.get("b")).toHaveLength(4096);
    expect(h.get("b")[0]).toBe(904);
  });
});

describe("fitScale", () => {
  it("fits keeping the aspect ratio", () => {
    expect(fitScale({ Width: 800, Height: 480 }, 400, 400)).toBe(0.5);
    expect(fitScale({ Width: 800, Height: 480 }, 1600, 480)).toBe(1);
    expect(fitScale({ Width: 0, Height: 480 }, 100, 100)).toBe(1);
  });
});

describe("Compare's screenshot", () => {
  it("starts on the screenshot the canvas kept, at half opacity", () => {
    const id = `${HASH}.png`;
    expect(keptScreenshot({ screenshot: id })).toEqual({ src: `/api/assets/${id}`, opacity: 0.5 });
    expect(keptScreenshot({ screenshot: id }, 0.8)?.opacity).toBe(0.8);
  });

  it("is none for a canvas that kept none, so the user is asked as before", () => {
    expect(keptScreenshot({})).toBeNull();
  });
});

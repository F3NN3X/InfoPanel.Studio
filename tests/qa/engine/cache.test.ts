import { describe, expect, it } from "vitest";
import { cacheKey, createCache, type CacheScope } from "@/qa/engine/cache";
import { DEFAULT_PANEL } from "@/qa/engine/panel";

const scope: CacheScope = { look: "cyberspec", variant: "crimson", data: "fixtures", build: "abc123" };
const frame = { key: "CpuMonitor@2x1", cell: { w: 73, h: 87.33333 }, px: { w: 158, h: 87.33333 }, panel: DEFAULT_PANEL };

describe("qa engine cache keys", () => {
  it("is the same for the same frame and scope", () => {
    expect(cacheKey(frame, scope)).toBe(cacheKey({ ...frame, cell: { ...frame.cell } }, { ...scope }));
  });

  it("differs on every axis", () => {
    const keys = [
      cacheKey(frame, scope),
      cacheKey({ ...frame, key: "Clock@2x1" }, scope),
      cacheKey({ ...frame, key: "CpuMonitor@3x1" }, scope),
      cacheKey({ ...frame, key: "CpuMonitor@zone:a" }, scope),
      cacheKey({ ...frame, cell: { w: 74, h: 87.33333 } }, scope),
      cacheKey({ ...frame, cell: { w: 73, h: 42 } }, scope),
      cacheKey(frame, { ...scope, look: "" }),
      cacheKey(frame, { ...scope, variant: "" }),
      cacheKey(frame, { ...scope, data: "stress" }),
      cacheKey(frame, { ...scope, build: "def456" }),
      cacheKey({ ...frame, key: "CpuMonitor@zone:a", layout: "cores" }, scope),
      cacheKey({ ...frame, key: "CpuMonitor@zone:a", layout: "work" }, scope),
      cacheKey({ ...frame, px: { w: 159, h: 87.33333 } }, scope),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("tells apart the same cell at another gap (another px), and a zone on another panel", () => {
    // 1000x600, 10 cols, gap 0: a 100 px cell, W@2x1 200 px; 1090 wide, gap 10: the same cell, W@2x1 210 px
    const a = { key: "W@2x1", cell: { w: 100, h: 100 }, px: { w: 200, h: 100 }, panel: { width: 1000, height: 600, cols: 10, rows: 6, gap: 0, padding: 0 } };
    const b = { ...a, px: { w: 210, h: 100 }, panel: { ...a.panel, width: 1090, gap: 10 } };
    expect(cacheKey(a, scope)).not.toBe(cacheKey(b, scope));
    // a zone with the same id, cell and px on a panel of another size or grid
    const zone = { ...a, key: "W@zone:p1", layout: "cores" };
    const taller = { ...zone, panel: { ...zone.panel, height: 700, rows: 7 } };
    expect(cacheKey(zone, scope)).not.toBe(cacheKey(taller, scope));
    // a sizes frame does not depend on the panel beyond its cell and px
    expect(cacheKey(a, scope)).toBe(cacheKey({ ...a, panel: { ...a.panel, height: 700, rows: 7 } }, scope));
  });

  it("ignores float noise in the cell under a tenth of a px", () => {
    expect(cacheKey({ ...frame, cell: { w: 73.00001, h: 87.33334 }, px: { w: 158.00001, h: 87.33334 } }, scope)).toBe(cacheKey(frame, scope));
  });
});

describe("qa engine LRU cache", () => {
  it("drops the least recently used past its bound", () => {
    const c = createCache<number>(3);
    c.set("a", 1);
    c.set("b", 2);
    c.set("c", 3);
    expect(c.get("a")).toBe(1); // a is now the newest
    c.set("d", 4);
    expect(c.has("b")).toBe(false);
    expect([c.has("a"), c.has("c"), c.has("d")]).toEqual([true, true, true]);
    expect(c.size).toBe(3);
  });

  it("keys a widget's frames on its own revision, and leaves the others' as they were", () => {
    const revisions = new Map([["plugin.me.test", "1.0.0#abc"]]);
    const revised: CacheScope = { ...scope, revision: (w) => revisions.get(w) ?? "" };
    const pkg = { ...frame, key: "plugin.me.test@2x1", widget: "plugin.me.test" };
    const cpu = { ...frame, widget: "CpuMonitor" };
    const before = cacheKey(pkg, revised);
    expect(cacheKey(cpu, revised)).toBe(cacheKey(frame, scope));
    revisions.set("plugin.me.test", "1.0.0#def");
    expect(cacheKey(pkg, revised)).not.toBe(before);
    expect(cacheKey(cpu, revised)).toBe(cacheKey(frame, scope));
  });

  it("refreshes an entry on a write and keeps an empty result", () => {
    const c = createCache<number[]>(2);
    c.set("a", []);
    c.set("b", [1]);
    c.set("a", [2]);
    c.set("c", []);
    expect(c.has("b")).toBe(false);
    expect(c.get("a")).toEqual([2]);
    expect(c.get("c")).toEqual([]);
    expect(c.get("missing")).toBeUndefined();
    c.clear();
    expect(c.size).toBe(0);
  });
});

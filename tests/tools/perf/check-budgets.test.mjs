import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { breaches, budgets, check, idleWarnings, stampedSources } from "../../../tools/perf/check-budgets.mjs";

// Bands as budgets.json sets them from a measured base of 1000 (kiosk +15 % / +40 %) and 2000 (studio +20 % / +50 %).
const b = { kioskEntryGzipBytes: { warn: 1150, fail: 1400 }, studioEntryGzipBytes: { warn: 2400, fail: 3000 }, kioskServerRendererAllowed: false };
const result = (kiosk, studio, extra = {}) => ({ entries: { kiosk: { jsGzip: kiosk, serverRenderer: false, ...extra }, studio: { jsGzip: studio } } });

describe("check-budgets", () => {
  it("passes an entry at or under its warn line with no warning", () => {
    expect(check(result(1150, 2400), b)).toEqual({ warnings: [], breaches: [] });
  });

  it("warns, and still passes, a +20 % kiosk change", () => {
    expect(check(result(1200, 2000), b)).toEqual({ warnings: ["kiosk entry 1200 B gzip > warn 1150 (fail at 1400)"], breaches: [] });
  });

  it("fails a +45 % kiosk change and a studio entry over its fail line", () => {
    expect(check(result(1450, 3001), b)).toEqual({ warnings: [], breaches: ["kiosk entry 1450 B gzip > fail 1400", "studio entry 3001 B gzip > fail 3000"] });
  });

  it("fails closed on a missing or malformed band", () => {
    const bad = { kioskEntryGzipBytes: 1000, studioEntryGzipBytes: { warn: 3000, fail: 2000 } };
    expect(breaches(result(1, 1), bad)).toEqual([
      "kiosk entry has no { warn, fail } band in budgets.json (kioskEntryGzipBytes)",
      "studio entry has no { warn, fail } band in budgets.json (studioEntryGzipBytes)",
    ]);
  });

  it("keeps the shipped bands well formed", () => {
    expect(breaches(result(1, 1), budgets)).toEqual([]);
  });

  it("still refuses the server renderer in the kiosk whatever the size", () => {
    expect(breaches(result(10, 10, { serverRenderer: true }), b)).toEqual(["react-dom/server code is in the kiosk closure"]);
  });

  // No theme pack ships with the app: the packs block keeps only the size cap every import is held to.
  it("keeps the pack size cap and no pack lines of its own", () => {
    expect(Object.keys(budgets.packs).filter((k) => k !== "$comment")).toEqual(["packCeilingBytes"]);
    expect(budgets.packs.packCeilingBytes).toBe(1024000);
  });
});

describe("idleWarnings", () => {
  const run = (task, heap) => ({ cases: { heavy: { TaskDurationMsPerS: { median: task }, jsHeapUsedMB: { median: heap } } } });
  const lines = { kioskIdleWarn: { taskMsPerS: 100, jsHeapMB: 24 } };

  it("is quiet under both lines, and only ever warns", () => {
    expect(idleWarnings(run(65, 17.7), lines)).toEqual([]);
    expect(idleWarnings(run(101, 25), lines)).toEqual(["heavy kiosk idles at 101 ms/s of task time > warn 100", "heavy kiosk holds 25 MB of JS heap > warn 24"]);
  });

  it("says so when the result has no heavy case", () => {
    expect(idleWarnings({ cases: {} }, lines)).toEqual(["the perf result has no heavy kiosk case to compare"]);
  });

  it("ships the Gate 0 lines", () => {
    expect(budgets.kioskIdleWarn).toMatchObject({ taskMsPerS: 100, jsHeapMB: 24 });
  });
});

describe("stampedSources", () => {
  const dist = (files) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dist-"));
    for (const [name, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      fs.writeFileSync(path.join(dir, name), text);
    }
    return dir;
  };

  it("finds a built file that carries a widget's source location, wherever it is in dist", () => {
    const dir = dist({ "assets/a.js": 'h("div",{"data-src":"src/widgets/clock/view.tsx:12"})', "assets/deep/b.js": "h(\"div\",{className:\"x\"})", "assets/qa.js": 'el.closest("[data-src]")' });
    expect(stampedSources(dir)).toEqual(["assets/a.js"]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("is none for a build without it, and for no dist", () => {
    const dir = dist({ "assets/a.js": 'const s="data-src"; el.getAttribute(s)' });
    expect(stampedSources(dir)).toEqual([]);
    fs.rmSync(dir, { recursive: true, force: true });
    expect(stampedSources(path.join(dir, "missing"))).toEqual([]);
  });
});

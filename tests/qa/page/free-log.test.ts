import { describe, expect, it } from "vitest";
import type { Finding } from "@/qa/engine";
import { breaksOf, FREE_SAMPLES_MAX, freeDiff, sampleOf, withSamples } from "@/qa/page/free-log";

const f = (kind: Finding["kind"], frameKey: string, part: string, title = part): Finding => ({ id: `${kind}-${frameKey}-${part}`, kind, severity: "error", widget: "W", frameKey, title, evidence: `W > ${part}`, part, issue: "clipped", edges: ["right"], dx: 4, dy: 0 });
const at = (w: number, h: number, ...found: Finding[]) => sampleOf({ key: `W@free:${w}x${h}`, px: { w, h } }, found);

describe("Free's findings across sizes", () => {
  it("is the same cause at any size, so a size gains and loses causes against the one before it", () => {
    const wide = at(640, 400, f("overflow", "W@free:640x400", "label"));
    const narrow = at(320, 240, f("overflow", "W@free:320x240", "label"), f("overflow", "W@free:320x240", "value"));
    const d = freeDiff([wide, narrow], narrow.key, narrow.causes);
    expect(d.from).toBe("640×400");
    expect([...d.fresh]).toHaveLength(1);
    expect(d.gone).toEqual([]);
    const back = freeDiff([wide, narrow, at(500, 300)], "W@free:500x300", at(500, 300).causes);
    expect(back.from).toBe("320×240");
    expect(back.gone.map((g) => g.title).sort()).toEqual(["label", "value"]);
  });

  it("has nothing to compare with before a second size is checked", () => {
    const one = at(640, 400, f("overflow", "W@free:640x400", "label"));
    expect(freeDiff([one], one.key, one.causes)).toEqual({ fresh: new Set(), gone: [] });
  });

  it("leaves the owner's notes out of the causes", () => {
    expect(at(100, 100, { ...f("note", "W@free:100x100", "x"), kind: "note" }).causes.size).toBe(0);
  });

  it("keeps each size once and the newest ones, and lists where each kind turned up from those only", () => {
    const a = at(640, 400, f("overflow", "W@free:640x400", "label"));
    expect(withSamples([a], [a, at(300, 200)])).toHaveLength(2);
    const many = Array.from({ length: FREE_SAMPLES_MAX + 5 }, (_, i) => at(100 + i, 100));
    expect(withSamples([], many)).toHaveLength(FREE_SAMPLES_MAX);
    const lines = breaksOf([a, at(320, 240, f("overflow", "W@free:320x240", "label"), f("flag", "W@free:320x240", "bg"))]);
    expect(lines.find((l) => l.kind === "overflow")).toEqual({ kind: "overflow", widest: 640, tallest: 400, at: 2 });
    expect(lines.find((l) => l.kind === "flag")).toEqual({ kind: "flag", widest: 320, tallest: 240, at: 1 });
  });
});

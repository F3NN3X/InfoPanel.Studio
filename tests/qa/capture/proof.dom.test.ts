// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Frame } from "@/qa/engine";
import type { Capture } from "@/qa/capture";
import { proofOf } from "@/qa/capture/proof";
import { TIME_UP } from "@/qa/capture/shots";

// the round trip reads every sheet and style of a real page: here only the proof's own steps run
vi.mock("@/qa/look/round-trip", async (original) => ({ ...(await original<typeof import("@/qa/look/round-trip")>()), qaSnapshot: () => ({ colours: {}, vars: {}, sheets: [], attrs: {} }) }));

// A proposal's proof, on the page: each frame of the note captured and kept, however the capture is sized, and the frames the call has no
// time for named rather than the whole proof timing out.
const frame = (key: string, cols: number, rows: number): Frame => ({ key, widget: key.split("@")[0], canvas: "sizes", span: { cols, rows }, px: { w: 100, h: 40 }, cell: { w: 50, h: 40 }, panel: {} as Frame["panel"], below: false });
const shot = (width: number): Capture => ({ ok: true, png: new Uint8Array([1, 2, 3]), path: "native", width, height: 550, dpr: 1.25 });

afterEach(() => {
  document.body.innerHTML = "";
});

describe("a proposal's proof", () => {
  const frames = [frame("Clock@2x1", 2, 1), frame("Clock@4x2", 4, 2)];
  const page = (over: object) => ({ frames: () => frames, findings: () => ({ findings: [] }), capture: async () => shot(10), ...over });

  it("keeps each frame's image and says when it was scaled down: a 2400 px capture on the 1920 px cap", async () => {
    document.body.innerHTML = '<div data-qa2-box="Clock@2x1"></div><div data-qa2-box="Clock@4x2"></div>';
    const put = vi.fn(async () => ({ hash: "a".repeat(64), bytes: 3, width: 1920, height: 440, scale: 0.8 }));
    const proof = await proofOf({ widget: "Clock", span: "*" }, page({ capture: async () => shot(2400), put }));
    expect(proof.frames).toEqual([
      { frameKey: "Clock@2x1", hash: "a".repeat(64), width: 2400, height: 550, dpr: 1.25, path: "native", scale: 0.8 },
      { frameKey: "Clock@4x2", hash: "a".repeat(64), width: 2400, height: 550, dpr: 1.25, path: "native", scale: 0.8 },
    ]);
    // one kept as taken carries no scale
    const asTaken = await proofOf({ widget: "Clock", span: "2x1" }, page({ put: async () => ({ hash: "b".repeat(64), bytes: 3, width: 10, height: 550, scale: 1 }) }));
    expect(asTaken.frames[0]).not.toHaveProperty("scale");
  });

  it("gives the frames taken by the deadline and says the rest ran out of time, with the diff all the same", async () => {
    document.body.innerHTML = '<div data-qa2-box="Clock@2x1"></div><div data-qa2-box="Clock@4x2"></div>';
    let clock = 0;
    const capture = vi.fn(async (_k: string, _ms?: number) => {
      clock += 30_000;
      return shot(10);
    });
    const put = async () => ({ hash: "c".repeat(64), bytes: 3, width: 10, height: 550 });
    const proof = await proofOf({ widget: "Clock", span: "*" }, page({ capture, put, until: 25_000, now: () => clock }));
    expect(proof.frames.map((f) => f.hash ?? f.none)).toEqual(["c".repeat(64), TIME_UP]);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(proof.diff.summary).toContain("no new findings");
  });
});

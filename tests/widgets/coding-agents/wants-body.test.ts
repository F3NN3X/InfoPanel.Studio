import { describe, expect, it } from "vitest";
import { wantsBody } from "@/widgets/coding-agents/CodingAgents";

// The 1920x550/12x12 panel's spans (156 x 42 px cells) the owner noted as holding more than the summary card showed, and a 1x1.
const box = (w: number, h: number, shape: string) => ({ w, h, shape });

describe("wantsBody", () => {
  it("draws the body in the noted 2x1, 1x4, 1x7 and 3x3 cells", () => {
    expect(wantsBody(box(315, 42, "strip"), undefined)).toBe(true);
    expect(wantsBody(box(156, 178, "tile"), undefined)).toBe(true);
    expect(wantsBody(box(156, 315, "column"), undefined)).toBe(true);
    expect(wantsBody(box(475, 133, "strip"), undefined)).toBe(true);
  });

  it("keeps the summary card in a 1x1, a narrow one-line strip, and when the summary is forced on", () => {
    expect(wantsBody(box(156, 42, "strip"), undefined)).toBe(false);
    expect(wantsBody(box(110, 110, "tile"), undefined)).toBe(false);
    expect(wantsBody(box(315, 87, "strip"), undefined)).toBe(false);
    expect(wantsBody(box(156, 315, "column"), "on")).toBe(false);
  });

  it("gives the sessions view the body only where a whole session card fits", () => {
    expect(wantsBody(box(635, 133, "strip"), undefined, "sessions")).toBe(false);
    expect(wantsBody(box(156, 315, "column"), undefined, "sessions")).toBe(true);
  });
});

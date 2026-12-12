import { describe, expect, it } from "vitest";
import { causesOf } from "../../../tools/qa/causes.mjs";

const issue = (over = {}) => ({ kind: "clipped", selector: "div[header] > span[value]:nth-child(1)", edges: ["bottom"], dx: 0, dy: 9, part: "header.value", text: "9 px cut off at the bottom", ...over });
const frame = (key, issues, module = "CodingAgents") => ({ module, key, issues });

describe("qa report causes", () => {
  it("makes one cause of the same kind, element and edge at several sizes", () => {
    const causes = causesOf([frame("1x1", [issue()]), frame("2x1", [issue()]), frame("3x1", [issue({ dy: 11, text: "11 px cut off at the bottom" })])]);
    expect(causes).toEqual([{ module: "CodingAgents", kind: "clipped", part: "header.value", selector: "div[header] > span[value]:nth-child(1)", edges: ["bottom"], text: "11 px cut off at the bottom", frames: ["1x1", "2x1", "3x1"] }]);
  });

  it("keeps another edge, element, kind or widget apart", () => {
    const causes = causesOf([frame("1x1", [issue(), issue({ edges: ["right"] }), issue({ selector: "p" }), issue({ kind: "exceeds" })]), frame("1x1", [issue()], "Clock")]);
    expect(causes).toHaveLength(5);
  });

  it("says an unnamed part", () => {
    expect(causesOf([frame("1x1", [issue({ part: "header > span", unnamed: true })])])[0]).toMatchObject({ part: "header > span", unnamed: true });
  });
});

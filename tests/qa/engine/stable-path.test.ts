import { describe, expect, it } from "vitest";
import { stablePath } from "@/qa/engine/probe";
// @ts-expect-error: a plain .mjs tool without types
import { stablePath as toolPath } from "../../../tools/qa/stable-path.mjs";

describe("stablePath", () => {
  it.each([
    ["div[header] > span[value]:nth-child(1)", "div[header] > span:nth-child(1)"],
    ["div.flex[body]:nth-child(1) > span:nth-child(2)", "div.flex:nth-child(1) > span:nth-child(2)"],
    ["div.flex.h-[40px][body]:nth-child(1)", "div.flex.h-[40px]:nth-child(1)"],
    ["div.w-[10px]:nth-child(3)", "div.w-[10px]:nth-child(3)"],
  ])("%s -> %s, the same in the page and the tools", (path, want) => {
    expect(stablePath(path)).toBe(want);
    expect(toolPath(path)).toBe(want);
  });
});

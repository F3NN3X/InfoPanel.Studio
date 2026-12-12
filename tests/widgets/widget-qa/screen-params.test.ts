import { describe, expect, it } from "vitest";
import { cellSize, DEFAULT_STATE, focusScreen, pageNumber, parseCells, parseParams, parseSize, parseSpacing, serializeParams } from "@/widgets/widget-qa/params";

describe("widget-qa screen params", () => {
  it("round-trips screen, page, size, cells and spacing, and leaves defaults out of the URL", () => {
    const url = "?widget-qa&screen=my-default&page=3&size=1024x600&cells=16x12&spacing=8,12";
    const s = parseParams(url);
    expect(s).toMatchObject({ screen: "my-default", page: "3", size: "1024x600", cells: "16x12", spacing: "8,12" });
    expect(serializeParams(s)).toBe(url);
    expect(serializeParams(DEFAULT_STATE)).toBe("?widget-qa");
  });

  it("keeps cell=110 valid and the default, and takes a non-square cell", () => {
    expect(parseParams("?widget-qa&cell=110").cell).toBe("110");
    expect(serializeParams(parseParams("?widget-qa&cell=110"))).toBe("?widget-qa");
    expect(serializeParams(parseParams("?widget-qa&cell=150"))).toBe("?widget-qa&cell=150");
    expect(serializeParams(parseParams("?widget-qa&cell=160x42"))).toBe("?widget-qa&cell=160x42");
    expect(cellSize(parseParams("?widget-qa&cell=160x42"))).toEqual({ w: 160, h: 42 });
    expect(cellSize(parseParams("?widget-qa&cell=150"))).toEqual({ w: 150, h: 150 });
  });

  it("falls back to the default cell for a bad value", () => {
    for (const bad of ["abc", "0", "160x", "x42", "0x5", "-3"]) expect(parseParams(`?widget-qa&cell=${bad}`).cell, bad).toBe("110");
    expect(cellSize(DEFAULT_STATE)).toEqual({ w: 110, h: 110 });
  });

  it("parses sizes within 100..8000, cells within the grid limits, and spacing", () => {
    expect(parseSize("1024x600")).toEqual({ width: 1024, height: 600 });
    for (const bad of ["", "1024", "99x600", "1024x8001", "axb", "1024x600x2"]) expect(parseSize(bad), bad).toBeUndefined();
    expect(parseCells("16x12")).toEqual({ cols: 16, rows: 12 });
    for (const bad of ["1x4", "25x4", "8x0", "8x25", "8", ""]) expect(parseCells(bad), bad).toBeUndefined();
    expect(parseSpacing("8,12")).toEqual({ gap: 8, padding: 12 });
    expect(parseSpacing("0,0")).toEqual({ gap: 0, padding: 0 });
    for (const bad of ["8", "8,", "a,b", "201,0", "-1,0"]) expect(parseSpacing(bad), bad).toBeUndefined();
  });

  it("reads the page as a whole number from 1", () => {
    expect(pageNumber("")).toBe(1);
    expect(pageNumber("4")).toBe(4);
    for (const bad of ["0", "x", "-2", "1.5"]) expect(pageNumber(bad), bad).toBe(1);
  });

  it("clears the screen on entering focus and puts it back on leaving", () => {
    const onScreen = { ...DEFAULT_STATE, screen: "my-default", page: "2", size: "1024x600", cells: "16x12", spacing: "8,12" };
    const focused = focusScreen(onScreen, { ...onScreen, focus: "CpuMonitor" });
    expect(focused.state).toMatchObject({ focus: "CpuMonitor", screen: "", page: "", size: "", cells: "", spacing: "" });
    expect(focused.kept).toEqual({ screen: "my-default", page: "2", size: "1024x600", cells: "16x12", spacing: "8,12" });
    // still focused (another setting): kept
    const still = focusScreen(focused.state, { ...focused.state, look: "tui" }, focused.kept);
    expect(still.kept).toEqual(focused.kept);
    const back = focusScreen(still.state, { ...still.state, focus: "" }, still.kept);
    expect(back.state).toMatchObject({ focus: "", screen: "my-default", page: "2", size: "1024x600", cells: "16x12", spacing: "8,12", look: "tui" });
    expect(back.kept).toBeUndefined();
  });

  it("leaves focus and screens alone otherwise", () => {
    const plain = focusScreen(DEFAULT_STATE, { ...DEFAULT_STATE, focus: "CpuMonitor" });
    expect(plain).toEqual({ state: { ...DEFAULT_STATE, focus: "CpuMonitor" }, kept: undefined });
    // a screen picked while focused is not overwritten on leaving
    const kept = { screen: "my-default", page: "", size: "", cells: "", spacing: "" };
    const picked = { ...DEFAULT_STATE, focus: "CpuMonitor", screen: "tpl-x" };
    expect(focusScreen(picked, { ...picked, focus: "" }, kept).state.screen).toBe("tpl-x");
    // nothing kept: leaving focus draws the sizes
    expect(focusScreen({ ...DEFAULT_STATE, focus: "CpuMonitor" }, DEFAULT_STATE).state.screen).toBe("");
  });
});

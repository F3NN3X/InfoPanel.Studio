import { describe, expect, it } from "vitest";
import { DEFAULT_PANEL, planFree, planSizes, planSurfaces, writtenNote, type Frame, type Plan } from "@/qa/engine";
import { allNotes, anotherTarget, frameTarget, noteRowPatch, resolveSel, seenOn, widgetTarget, type NoteTarget } from "@/qa/page/note-targets";

const MY_DEFAULT = { width: 1920, height: 550, cols: 12, rows: 12, gap: 4, padding: 4 };
const zone: Frame = { ...planSizes({ id: "NowPlaying" }, MY_DEFAULT, [[3, 2]])[0], key: "NowPlaying@zone:z1", canvas: "screen", layout: "my-default" };
const plan = { frames: [zone], screen: { page: 1, grid: { cols: 12, rows: 12 } } } as unknown as Plan;
// as the page writes a note from a target
const write = (t: NoteTarget, text: string, status: "open" | "fixed", was?: Parameters<typeof writtenNote>[2]) => writtenNote(text, status, was, t.frame && seenOn(t.frame, plan, "MyDefault"));

describe("a note's target", () => {
  it("files a frame's note under its span, a zone's and a free frame's alike, and the widget's under *", () => {
    expect(frameTarget(zone, "NowPlaying · 3x2")).toMatchObject({ widget: "NowPlaying", key: "3x2", label: "NowPlaying · 3x2" });
    const free = planFree({ id: "Clock" }, DEFAULT_PANEL, [360, 228]);
    expect(frameTarget(free, "free 360×228").key).toBe(`${free.span.cols}x${free.span.rows}`);
    expect(widgetTarget("Clock")).toEqual({ widget: "Clock", key: "*", label: "the widget" });
    expect(widgetTarget("Clock", zone)).not.toHaveProperty("frame");
    expect(widgetTarget("NowPlaying", zone).frame).toBe(zone);
  });

  it("files a surface's note under its own view key, with no at, and resolves a note row's selection to the frame", () => {
    const frames = planSurfaces(MY_DEFAULT);
    const toast = frames.find((f) => f.surface === "toast")!;
    expect(frameTarget(toast, "surface toast")).toMatchObject({ widget: "AppSurfaces", key: "view:surface-toast", frame: toast });
    expect(write(frameTarget(toast, "surface toast"), "Hides the corner.", "open")).toEqual({ text: "Hides the corner.", status: "open" });
    expect(seenOn(toast, undefined, "")).toMatchObject({ canvas: "surfaces", px: { w: 560, h: 140 } });
    expect(noteRowPatch({ widget: "AppSurfaces", key: "view:surface-toast" }, "sizes")).toEqual({ w: "AppSurfaces", sel: "AppSurfaces@view:surface-toast" });
    expect(noteRowPatch({ widget: "AppSurfaces", key: "view:surface-toast" }, "screen")).toEqual({ w: "AppSurfaces", sel: "AppSurfaces@view:surface-toast" });
    expect(resolveSel("AppSurfaces@view:surface-toast", frames)).toBe(toast.key);
    expect(resolveSel(toast.key, frames)).toBe(toast.key);
    expect(resolveSel("AppSurfaces@view:surface-gone", frames)).toBe("AppSurfaces@view:surface-gone");
    // a span's note on a frame that is not a surface resolves as it always did
    expect(resolveSel("NowPlaying@3x2", [zone])).toBe("NowPlaying@3x2");
  });

  it("sets at from a screen zone and drops it from Sizes", () => {
    expect(write(frameTarget(zone, ""), "Cut.", "open")).toEqual({ text: "Cut.", status: "open", at: "MyDefault 1920x550 p1 · 475x87 px" });
    const size = planSizes({ id: "NowPlaying" }, MY_DEFAULT, [[3, 2]])[0];
    expect(write(frameTarget(size, "3x2"), "Cut.", "fixed", { text: "Cut.", at: "old" })).toEqual({ text: "Cut.", status: "fixed" });
  });

  it("keeps the at it had when edited from its card (no frame), even with its zone drawn", () => {
    expect(write({ widget: "NowPlaying", key: "3x2", label: "NowPlaying · 3x2" }, "New.", "open", { text: "t", at: "there" })).toEqual({ text: "New.", status: "open", at: "there" });
    expect(write({ widget: "A", key: "4x4", label: "4x4" }, "t", "open", "t")).toEqual({ text: "t", status: "open" });
  });
});

describe("all notes", () => {
  it("lists every open note across widgets and counts the fixed", () => {
    const all = allNotes({ A: { "1x1": "One.", "2x1": { text: "Two.", status: "fixed" } }, B: { "*": { text: "Whole.", at: "here" } } });
    expect(all).toEqual({ open: [{ widget: "A", key: "1x1", text: "One." }, { widget: "B", key: "*", text: "Whole.", at: "here" }], fixed: 1 });
  });

  it("leaves an accepted finding's entry out, neither open nor fixed", () => {
    const accepted = { text: "", status: "accepted" as const, finding: { kind: "overflow", frameKey: "W@1x1" } };
    expect(allNotes({ A: { "1x1": "One.", "accept:overflow-1a2b3c4d": accepted } })).toEqual({ open: [{ widget: "A", key: "1x1", text: "One." }], fixed: 0 });
    expect(allNotes({ A: { "accept:overflow-1a2b3c4d": accepted } })).toEqual({ open: [], fixed: 0 });
  });

  it("goes to a row's widget on Sizes with its frame selected, the widget's own with none", () => {
    expect(noteRowPatch({ widget: "A", key: "2x1" }, "screen")).toEqual({ w: "A", canvas: "sizes", sel: "A@2x1" });
    expect(noteRowPatch({ widget: "A", key: "*" }, "free")).toEqual({ w: "A", sel: "" });
  });
});

describe("several notes on a frame", () => {
  const frame = planSizes({ id: "Clock" }, MY_DEFAULT, [[2, 1]])[0];

  it("n writes or edits the frame's first note; Another note goes beside the ones it holds, and none is offered on a frame with none", () => {
    const first = frameTarget(frame, "2x1");
    expect(first.key).toBe("2x1");
    expect(anotherTarget(first, undefined)).toBeUndefined();
    expect(anotherTarget(first, { "1x1": "Other size." })).toBeUndefined();
    expect(anotherTarget(first, { "2x1": "Clips." })).toEqual({ ...first, key: "2x1~2" });
    expect(anotherTarget(first, { "2x1": "Clips.", "2x1~2": "Bigger." })?.key).toBe("2x1~3");
    expect(anotherTarget(widgetTarget("Clock"), { "*": "Whole." })?.key).toBe("*~2");
  });

  it("a later note's row opens the frame it is on", () => {
    expect(noteRowPatch({ widget: "Clock", key: "2x1~2" }, "sizes")).toEqual({ w: "Clock", sel: "Clock@2x1" });
    expect(noteRowPatch({ widget: "Clock", key: "*~2" }, "sizes")).toEqual({ w: "Clock", sel: "" });
  });
});

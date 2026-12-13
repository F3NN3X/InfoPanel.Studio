import { describe, expect, it, vi } from "vitest";
import type { Capture } from "@/qa/capture";
import { noteFindings, TWEAK_PROPERTIES, writtenNote, type NotesFile, type TweakChange } from "@/qa/engine";
import { applyNoteEdit, freeNoteKey, notesProblems } from "@/qa/engine/notes-file";
import { tweakDiff, tweakNote, tweakPictures } from "@/qa/page/tweak-note";

// Tweak save (4.3): the note a tweak makes, its pictures, and that the note keeps its tweak wherever the file passes it on.

const A = "a".repeat(64);
const B = "b".repeat(64);
const change = (o: Partial<TweakChange> = {}): TweakChange => ({ part: "value", property: "font-size", from: "14 px", to: "18 px", ...o });
const frames = [{ key: "Clock@2x1", widget: "Clock", span: { cols: 2, rows: 1 } }];

describe("a tweak note", () => {
  it("says the diff in words, that it is the result wanted and not CSS to paste, and keeps the changes and pictures", () => {
    const note = tweakNote([change(), change({ part: "unit", property: "hidden", from: "shown", to: "hidden" })], { before: A, after: B }, "Pictures: the frame before, and with the tweak drawn.");
    expect(note.text).toContain("value: font-size 14 → 18 px; unit: hidden");
    expect(note.text).toContain("not CSS to paste");
    expect(note.text).toContain("widget's own tokens");
    expect(note).toMatchObject({ status: "open", tweak: { changes: [change(), change({ part: "unit", property: "hidden", from: "shown", to: "hidden" })], before: A, after: B } });
  });

  it("is a note of its own: on a span that holds notes it goes after them, which stay as they were", () => {
    const was: NotesFile = { Clock: { "2x1": { text: "The value is small.", status: "fixed", at: "Free 1920x550 · 360x228 px" }, "2x1~2": "Also the unit." } };
    const note = tweakNote([change()], {}, "");
    expect(note.text.startsWith("Tweak")).toBe(true);
    expect(note).toMatchObject({ text: expect.not.stringContaining("small"), status: "open", tweak: { changes: [change()] } });
    const key = freeNoteKey(was.Clock, "2x1");
    expect(key).toBe("2x1~3");
    const file = applyNoteEdit(was, { module: "Clock", key, note });
    expect(file.Clock).toEqual({ ...was.Clock, "2x1~3": { text: note.text, tweak: note.tweak } });
    // each is a finding of its own on the 2x1 frame
    expect(noteFindings(file, frames).map((f) => [f.frameKey, f.evidence, f.status])).toEqual([["Clock@2x1", "2x1", "fixed"], ["Clock@2x1", "2x1~2", "open"], ["Clock@2x1", "2x1~3", "open"]]);
  });

  it("is a note the file accepts, whole and under its limits", () => {
    const many = Array.from({ length: 40 }, (_, i) => change({ part: `part-${i}-${"x".repeat(100)}` }));
    const note = tweakNote(many, { before: A }, "Picture.");
    expect(note.text.length).toBeLessThanOrEqual(2000);
    expect(note.tweak?.changes).toHaveLength(24);
    expect(notesProblems({ Clock: { "2x1": note } })).toEqual([]);
  });

  it("is kept by an edit, a status change and the note's findings", () => {
    const note = tweakNote([change()], { before: A }, "");
    const file = applyNoteEdit({}, { module: "Clock", key: "2x1", note });
    expect((file.Clock["2x1"] as { tweak?: unknown }).tweak).toEqual(note.tweak);
    const fixed = applyNoteEdit(file, { module: "Clock", key: "2x1", note: writtenNote("Done.", "fixed", file.Clock["2x1"]) });
    expect(fixed.Clock["2x1"]).toMatchObject({ text: "Done.", status: "fixed", tweak: note.tweak });
    expect(noteFindings(fixed as NotesFile, frames)[0]).toMatchObject({ kind: "note", status: "fixed", tweak: note.tweak });
  });

  it("is no part of a note with none: an old note is as it was", () => {
    const old: NotesFile = { Clock: { "2x1": "Too tight.", "1x1": { text: "Clips.", status: "fixed", at: "here" } } };
    expect(applyNoteEdit(old, { module: "Clock", key: "2x1", note: "Too tight." })).toEqual(old);
    expect(noteFindings(old, frames)[0]).not.toHaveProperty("tweak");
  });
});

describe("the diff", () => {
  it("is one line of the six properties: a size, a gap, hidden", () => {
    expect(TWEAK_PROPERTIES).toHaveLength(6);
    expect(tweakDiff([change(), change({ part: "header", property: "gap", from: "4 px", to: "2 px" }), change({ part: "unit", property: "hidden", from: "shown", to: "hidden" })])).toBe("value: font-size 14 → 18 px; header: gap 4 → 2 px; unit: hidden");
  });
});

const png = new Uint8Array([1, 2, 3]);
const shot = (path: "native" | "playwright"): Capture => ({ ok: true, png, path, width: 10, height: 5, dpr: 1 });

describe("a tweak's pictures", () => {
  const deps = (path: "native" | "playwright" | undefined, capture: () => Promise<Capture>) => ({ capture: vi.fn(capture), put: vi.fn(async () => ({ hash: A })), path: () => path });

  it("takes the after with the tweaks drawn, puts them back, then takes the before: the QA window draws both", async () => {
    const order: string[] = [];
    const d = deps("native", async () => (order.push("capture"), shot("native")));
    const pictures = await tweakPictures("Clock@2x1", () => void order.push("release"), d);
    expect(order).toEqual(["capture", "release", "capture"]);
    expect(pictures).toMatchObject({ before: A, after: A, said: "Pictures: the frame before, and with the tweak drawn." });
  });

  it("takes both under the dev server's capture too: its copy of the page draws the frame's tweaks, so the after is taken before they go", async () => {
    const order: string[] = [];
    const d = deps("playwright", async () => (order.push("capture"), shot("playwright")));
    const pictures = await tweakPictures("Clock@2x1", () => void order.push("release"), d);
    expect(order).toEqual(["capture", "release", "capture"]);
    expect(pictures).toMatchObject({ before: A, after: A, said: "Pictures: the frame before, and with the tweak drawn." });
  });

  it("keeps the before when the after could not be taken, and says so", async () => {
    let n = 0;
    const d = deps("playwright", async () => (n++ === 0 ? { ok: false, why: "the tweaked num is not drawn the same way here" } : shot("playwright")));
    const pictures = await tweakPictures("Clock@2x1", () => undefined, d);
    expect(pictures).toEqual({ before: A, said: "Picture: the frame before; the one with the tweak drawn could not be taken." });
  });

  it("keeps no picture where there is no capture path, and says why; the tweaks are still put back", async () => {
    const release = vi.fn();
    const d = deps(undefined, async () => ({ ok: false, why: "no image here: this tab cannot capture" }));
    const pictures = await tweakPictures("Clock@2x1", release, d);
    expect(release).toHaveBeenCalledTimes(1);
    expect(pictures).toEqual({ said: "No pictures: no image here: this tab cannot capture." });
  });

  it("puts the tweaks back even when the after's capture throws", async () => {
    const release = vi.fn();
    const d = deps("native", async () => Promise.reject(new Error("gone")));
    await expect(tweakPictures("Clock@2x1", release, d)).rejects.toThrow("gone");
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("leaves a picture out when the store will not keep it", async () => {
    const d = { capture: async () => shot("native"), put: async () => Promise.reject(new Error("full")), path: () => "native" as const };
    const pictures = await tweakPictures("Clock@2x1", () => undefined, d);
    expect(pictures.before).toBeUndefined();
    expect(pictures.said).toContain("could not be kept");
  });
});

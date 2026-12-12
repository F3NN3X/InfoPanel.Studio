import { describe, expect, it, vi, type Mock } from "vitest";
import type { Capture } from "@/qa/capture";
import type { Finding } from "@/qa/engine";
import type { NoteExtras, NotesFile } from "@/qa/engine/notes-file";
import { draftOf, extrasOf, markupOf, markupPx, refsWithExtras, type NoteDraft, type Taking } from "@/qa/page/note-extras";

const H1 = "a".repeat(64);
const H2 = "b".repeat(64);
const anchor = { part: "CodingAgents › card.num", box: [0.1, 0.2, 0.3, 0.4] as [number, number, number, number], styles: { fontSize: "14px" } };
const shot = (path: "native" | "playwright" = "native"): Capture => ({ ok: true, png: new Uint8Array([1]), path, width: 100, height: 50, dpr: 1 });

/** A frame 200×100 px as drawn, a capture that answers `shot`, and a store that names what it is given `H1`. */
const taking = (over: Partial<Omit<Taking, "capture">> & { capture?: Mock<Taking["capture"]> } = {}): Taking & { capture: Mock<Taking["capture"]> } => ({
  size: () => ({ w: 200, h: 100 }),
  capture: vi.fn<Taking["capture"]>(async () => shot()),
  keep: async () => H1,
  ...over,
});

describe("a note's markup", () => {
  it("is the drawn box and arrow as fractions, rounded; none when nothing is drawn", () => {
    expect(markupOf(undefined)).toBeUndefined();
    expect(markupOf({ frameKey: "A@1x1" })).toBeUndefined();
    expect(markupOf({ frameKey: "A@1x1", box: { x: 0.123456, y: 0.2, w: 0.3, h: 0.4 } })).toEqual({ boxes: [{ x: 0.1235, y: 0.2, w: 0.3, h: 0.4 }] });
    expect(markupOf({ frameKey: "A@1x1", arrow: { x1: 0, y1: 0, x2: 1, y2: 1 } })).toEqual({ arrows: [{ x1: 0, y1: 0, x2: 1, y2: 1 }] });
  });

  it("is drawn back on a frame from its fractions, and the capture takes it in the frame's px", () => {
    const m = { boxes: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.5 }], arrows: [{ x1: 0, y1: 0, x2: 1, y2: 0.5 }] };
    expect(draftOf(m, "A@1x1")).toEqual({ frameKey: "A@1x1", box: m.boxes[0], arrow: m.arrows[0] });
    expect(draftOf(undefined, "A@1x1")).toBeUndefined();
    expect(markupPx(m, 200, 100)).toEqual({ boxes: [{ x: 20, y: 20, w: 100, h: 50 }], arrows: [{ x1: 0, y1: 0, x2: 200, y2: 50 }] });
  });
});

describe("the fields a note is written with", () => {
  const frame = (over: Partial<NoteDraft> = {}): NoteDraft => ({ frameKey: "A@1x1", markup: { frameKey: "A@1x1", box: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 } }, images: [], ...over });

  it("captures the frame with the markup in its px when it is drawn or changed, and keeps the before image by its name", async () => {
    const t = taking();
    const { extras, notice } = await extrasOf(frame({ anchor, images: [H2] }), undefined, t);
    expect(t.capture).toHaveBeenCalledWith({ boxes: [{ x: 20, y: 20, w: 60, h: 40 }] });
    expect(extras).toEqual({ anchor, markup: { boxes: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.4 }] }, images: [H2], before: { hash: H1, path: "native" } });
    expect(notice).toBeUndefined();
  });

  it("takes no second picture of markup that did not change, and none of a note with none", async () => {
    const was = { text: "t", markup: { boxes: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.4 }] }, before: { hash: H2, path: "playwright" } };
    const t = taking();
    expect((await extrasOf(frame(), was, t)).extras.before).toEqual({ hash: H2, path: "playwright" });
    expect(t.capture).not.toHaveBeenCalled();
    expect(await extrasOf(frame({ markup: undefined }), was, t)).toEqual({ extras: {} });
  });

  it("keeps the coordinates and says no image was taken where no capture path exists or the store refuses it", async () => {
    const none = taking({ capture: vi.fn<Taking["capture"]>(async () => ({ ok: false, why: "no image here" })) });
    const one = await extrasOf(frame(), undefined, none);
    expect(one.extras.markup).toBeDefined();
    expect(one.extras.before).toBeUndefined();
    expect(one.notice).toBe("No image was taken: no image here. The note keeps what was drawn, as coordinates.");
    const full = await extrasOf(frame(), undefined, taking({ keep: async () => Promise.reject(new Error("the store is full")) }));
    expect(full.notice).toContain("No image was taken: the store is full");
    const gone = await extrasOf(frame(), undefined, taking({ size: () => undefined }));
    expect(gone.notice).toContain("A@1x1 is not drawn on the page now");
  });

  it("leaves a card's or the widget's markup and before image as they were, and takes the owner's anchor and pictures", async () => {
    const was = { text: "t", anchor, markup: { arrows: [{ x1: 0, y1: 0, x2: 1, y2: 1 }] }, images: [H1], before: { hash: H2, path: "native" } } as const;
    const t = taking();
    const kept = await extrasOf({ frameKey: undefined, anchor: undefined, images: [H1, H2] }, was as unknown as NoteExtras & { text: string }, t);
    expect(kept.extras).toEqual({ markup: was.markup, images: [H1, H2], before: was.before });
    expect(t.capture).not.toHaveBeenCalled();
  });

  it("holds a note to 4 pictures", async () => {
    const { extras } = await extrasOf({ frameKey: undefined, images: [H1, H2, H1, H2, H1] }, undefined, taking());
    expect(extras.images).toHaveLength(4);
  });
});

describe("the notes Send to Claude names for qa_inbox", () => {
  const finding = (over: Partial<Finding>): Finding => ({ kind: "note", widget: "A", evidence: "2x4", status: "open", ...over }) as Finding;
  const file: NotesFile = { A: { "2x4": { text: "t", images: [H1] }, "1x1": "plain", "*": { text: "u", anchor } } };

  it("lists the open ones that hold an anchor, markup or pictures, and no others", () => {
    expect(refsWithExtras([finding({}), finding({ evidence: "1x1" }), finding({ evidence: "*" }), finding({ evidence: "9x9" }), finding({ widget: "B" }), finding({ kind: "overflow" }), finding({ status: "fixed" })], file)).toEqual([
      { widget: "A", key: "2x4" },
      { widget: "A", key: "*" },
    ]);
  });
});

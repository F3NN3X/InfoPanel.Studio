import { describe, expect, it } from "vitest";
import { issueFindings, flagFindings, lookFindings, type Finding } from "@/qa/engine/findings";
import type { AcceptedNote } from "@/qa/engine/notes-file";
import { listStatus, mostFirst, statusCounts, withAccepted } from "@/qa/engine/status";

const frame = { key: "A@2x1", widget: "A" };
const overflow = (dy = 9): Finding => issueFindings(frame, [{ kind: "clipped", selector: "a", dx: 0, dy, edges: ["bottom"] }])[0];
const flag = (): Finding => flagFindings(frame, [{ kind: "colour", at: "card", prop: "color", value: "red" }])[0];
const accept = (f: Finding): AcceptedNote => ({ text: "fine here", status: "accepted", finding: { kind: f.kind, frameKey: f.frameKey, evidence: f.evidence ?? "", edges: f.edges ?? [], dx: f.dx ?? 0, dy: f.dy ?? 0 } });

describe("qa engine status", () => {
  it("is red for an issue, amber for a flag or a looks kind, a note marker for an open note", () => {
    expect(listStatus([overflow()], undefined)).toBe("error");
    expect(listStatus([flag()], undefined)).toBe("warn");
    expect(listStatus(lookFindings(frame, [{ kind: "tiny", title: "Tiny text", evidence: "x", key: "x" } as never]), undefined)).toBe("warn");
    expect(listStatus([], { "1x1": "look at this" })).toBe("note");
    expect(listStatus([], undefined)).toBe("ok");
    expect(listStatus(undefined, undefined)).toBe("unchecked");
  });

  it("does not count an accepted issue toward red, and brings back one that changed", () => {
    const f = overflow(9);
    const notes = { [`accept:${f.id}`]: accept(f) };
    expect(listStatus([f], notes)).toBe("ok");
    expect(listStatus([overflow(12)], notes)).toBe("error");
    expect(withAccepted([f], { A: notes })[0]).toMatchObject({ accepted: true, reason: "fine here" });
    expect(withAccepted([overflow(12)], { A: notes })[0].accepted).toBeUndefined();
    // the accept entry itself is no note
    expect(listStatus([f], notes)).not.toBe("note");
  });

  it("leaves out what was not checked and what is fixed", () => {
    expect(listStatus([overflow()], undefined, new Set([frame.key]))).toBe("ok");
    expect(listStatus([{ ...overflow(), status: "fixed" }], undefined)).toBe("ok");
  });

  it("counts for the tooltip", () => {
    const f = overflow(9);
    const notes = { [`accept:${f.id}`]: accept(f), "2x1": "open note" };
    expect(statusCounts([f, flag()], notes)).toEqual({ issues: 0, flags: 1, looks: 0, notes: 1, accepted: 1 });
  });

  it("sorts the most findings first and keeps ties in order", () => {
    expect(mostFirst(["a", "b", "c", "d"], (w) => ({ a: 1, b: 3, c: 3, d: 0 })[w]!)).toEqual(["b", "c", "a", "d"]);
  });
});

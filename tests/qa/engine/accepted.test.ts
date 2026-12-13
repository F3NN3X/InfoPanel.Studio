import { describe, expect, it } from "vitest";
import { acceptEdit, acceptedFor, reopenEdit } from "@/qa/engine/accepted";
import { applyNoteEdit, editProblem } from "@/qa/engine/notes-file";
import type { WidgetNotes } from "@/qa/engine/notes-file";

const finding = { kind: "overflow", frameKey: "CodingAgents@2x1", evidence: "div.a", edges: ["bottom"], dx: 0, dy: 9 };
const entry = { text: "", status: "accepted" as const, finding };
const notes: WidgetNotes = { "1x1": "A note.", "accept:overflow-1a2b3c4d": entry };
const same = { id: "overflow-1a2b3c4d", kind: "overflow", edges: ["bottom"], dx: 0, dy: 9 };

describe("acceptedFor", () => {
  it("returns the stored entry for the same kind, edge and amount", () => {
    expect(acceptedFor(notes, same)).toBe(entry);
  });

  it("comes back undefined for a changed finding: another edge, another amount, another kind", () => {
    expect(acceptedFor(notes, { ...same, edges: ["right"] })).toBeUndefined();
    expect(acceptedFor(notes, { ...same, edges: ["bottom", "right"] })).toBeUndefined();
    expect(acceptedFor(notes, { ...same, dy: 10 })).toBeUndefined();
    expect(acceptedFor(notes, { ...same, dx: undefined })).toBeUndefined();
    expect(acceptedFor(notes, { ...same, kind: "bleed" })).toBeUndefined();
  });

  it("ignores the order of edges, an unaccepted id, and anything that is not an accepted entry", () => {
    const two: WidgetNotes = { "accept:overflow-1a2b3c4d": { ...entry, finding: { ...finding, edges: ["bottom", "right"] } } };
    expect(acceptedFor(two, { ...same, edges: ["right", "bottom"] })).toBeDefined();
    expect(acceptedFor(notes, { ...same, id: "overflow-00000000" })).toBeUndefined();
    expect(acceptedFor({ "accept:overflow-1a2b3c4d": "x" }, same)).toBeUndefined();
    expect(acceptedFor({}, same)).toBeUndefined();
  });

  it("compares per-edge amounts where both carry them, and an older entry by dx and dy", () => {
    const both: WidgetNotes = { "accept:overflow-1a2b3c4d": { ...entry, finding: { ...finding, edges: ["left", "right"], amounts: { left: 2, right: 8 }, dx: 8, dy: 0 } } };
    const now = { id: "overflow-1a2b3c4d", kind: "overflow", edges: ["right", "left"], amounts: { right: 8, left: 2 }, dx: 8, dy: 0 };
    expect(acceptedFor(both, now)).toBeDefined();
    expect(acceptedFor(both, { ...now, amounts: { right: 8, left: 5 } })).toBeUndefined();
    const old: WidgetNotes = { "accept:overflow-1a2b3c4d": { ...entry, finding: { ...finding, edges: ["left", "right"], dx: 8, dy: 0 } } };
    expect(acceptedFor(old, now)).toBeDefined();
    expect(acceptedFor(old, { ...now, dx: 9 })).toBeUndefined();
  });

  it("matches a finding with no edge or amount to an entry with none", () => {
    const flat: WidgetNotes = { "accept:flag-1a2b3c4d": { text: "", status: "accepted", finding: { kind: "flag", frameKey: "A@1x1" } } };
    expect(acceptedFor(flat, { id: "flag-1a2b3c4d", kind: "flag" })).toBeDefined();
    expect(acceptedFor(flat, { id: "flag-1a2b3c4d", kind: "flag", dx: 3 })).toBeUndefined();
  });
});

describe("acceptEdit", () => {
  const f = { id: "overflow-1a2b3c4d", widget: "CodingAgents", frameKey: "CodingAgents@2x1", kind: "overflow", evidence: "div.a", edges: ["bottom"], amounts: { bottom: 9 }, dx: 0, dy: 9 };

  it("writes an accept: entry under the finding's id that accepts that finding and no changed one", () => {
    const edit = acceptEdit(f, "Known.");
    expect(edit).toEqual({ module: "CodingAgents", key: "accept:overflow-1a2b3c4d", note: { text: "Known.", status: "accepted", finding: { kind: "overflow", frameKey: "CodingAgents@2x1", evidence: "div.a", edges: ["bottom"], amounts: { bottom: 9 }, dx: 0, dy: 9 } } });
    const file = applyNoteEdit({}, edit);
    expect(acceptedFor(file.CodingAgents, f)).toBeDefined();
    expect(acceptedFor(file.CodingAgents, { ...f, amounts: { bottom: 10 } })).toBeUndefined();
  });

  it("passes the notes rules, with an over-long path cut to what they allow, and reopens by deleting the entry", () => {
    const long = acceptEdit({ ...f, evidence: "x".repeat(500) }, "");
    expect(editProblem(long)).toBeUndefined();
    const file = applyNoteEdit({}, acceptEdit(f, ""));
    expect(applyNoteEdit(file, reopenEdit(f)).CodingAgents ?? {}).toEqual({});
  });
});

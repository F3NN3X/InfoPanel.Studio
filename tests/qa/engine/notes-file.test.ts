import { describe, expect, it } from "vitest";
import { applyNoteEdit, AT_MAX, editProblem, EXPORT_IMAGES_KEY, exportFile, freeNoteKey, importEdits, isAcceptKey, NOTE_MAX, noteAt, noteExtras, noteFrameOf, noteImageNames, noteOf, NOTES_MAX_BYTES, noteStatus, notesJson, notesProblems, noteText, noteWhere, sizeProblem, splitExport, WIDGET_ID_MAX, writtenNote, type NoteEdit, type NotesFile } from "@/qa/engine/notes-file";
import rules from "../../fixtures/qa/notes-rules.json";

// The notes file is the owner's queue: an edit that drops or garbles another widget's note loses it, so the edits are pinned here.
const file: NotesFile = {
  CodingAgents: { "1x1": "Sparkline.", "2x1": { text: "Beside the count.", status: "fixed" } },
  CpuMonitor: { "*": "Whole widget." },
};

describe("a note", () => {
  it("is its text when open and { text, status } once fixed; a note with no status is open", () => {
    expect(noteText("a")).toBe("a");
    expect(noteText({ text: "b", status: "fixed" })).toBe("b");
    expect(noteStatus("a")).toBe("open");
    expect(noteStatus({ text: "b" })).toBe("open");
    expect(noteStatus({ text: "b", status: "fixed" })).toBe("fixed");
    expect(noteOf("a", "open")).toBe("a");
    expect(noteOf("a", "fixed")).toEqual({ text: "a", status: "fixed" });
  });
});

describe("the file's shape", () => {
  it("passes today's file and one with statuses", () => {
    expect(notesProblems({ CodingAgents: { "1x1": "Room for a sparkline." } })).toEqual([]);
    expect(notesProblems(file)).toEqual([]);
  });

  it("names each wrong id, key, text and status", () => {
    expect(notesProblems([])).toEqual(["not an object of widgets"]);
    expect(
      notesProblems({ "bad id": {}, A: [], B: { "layout:x": "x", "2x1": " ", "1x1": { text: "t", status: "done" }, "1x2": { text: "t", extra: 1 }, "view:v": "x".repeat(2001) } })
    ).toEqual([
      "bad id: not a widget id",
      "A: not an object of frames",
      "B layout:x: not a span, a view or *",
      "B 2x1: no text",
      'B 1x1: status "done" is not open or fixed',
      "B 1x2: unknown field extra",
      "B view:v: longer than 2000 characters",
    ]);
  });
});

describe("an edit", () => {
  it("is checked before it is applied", () => {
    expect(editProblem({ module: "CpuMonitor", key: "2x1", note: "x" })).toBeUndefined();
    expect(editProblem({ module: "CpuMonitor", key: "2x1", note: null })).toBeUndefined();
    expect(editProblem({ clear: "fixed" })).toBeUndefined();
    expect(editProblem({ clear: "open" })).toBe("clear takes only fixed");
    expect(editProblem({ module: "../x", key: "2x1", note: "x" })).toBe("no widget id");
    expect(editProblem({ module: "CpuMonitor", key: "surface:rail", note: "x" })).toBe("surface:rail: not a span, a view or *");
    expect(editProblem({ module: "CpuMonitor", key: "2x1", note: { text: "" } })).toBe("no text");
    expect(editProblem("x")).toBe("not an edit");
  });

  it("takes a recipe's id as its package names it (recipe:<lowercase name>), and no other namespaced id", () => {
    expect(editProblem({ module: "recipe:cpu-card", key: "2x2", note: "x" })).toBeUndefined();
    expect(editProblem({ module: "recipe:cpu-card", key: "accept:overflow-0a1b2c3d", note: null })).toBeUndefined();
    for (const module of ["recipe:CPU", "recipe:-cpu", "recipe:", `recipe:${"x".repeat(49)}`, "ext:acme.clock", "recipe:../x"])
      expect(editProblem({ module, key: "2x2", note: "x" }), module).toBe("no widget id");
    expect(notesProblems({ "recipe:cpu-card": { "2x2": "x" } })).toEqual([]);
  });

  it("sets one note, trimmed, in place or last, and writes an open one as its text", () => {
    expect(applyNoteEdit(file, { module: "CodingAgents", key: "1x1", note: { text: " Done. ", status: "fixed" } })).toEqual({
      CodingAgents: { "1x1": { text: "Done.", status: "fixed" }, "2x1": { text: "Beside the count.", status: "fixed" } },
      CpuMonitor: { "*": "Whole widget." },
    });
    const reopened = applyNoteEdit(file, { module: "CodingAgents", key: "2x1", note: { text: "Beside the count.", status: "open" } });
    expect(reopened.CodingAgents["2x1"]).toBe("Beside the count.");
    const added = applyNoteEdit(file, { module: "Bluetooth", key: "view:list", note: "New." });
    expect(Object.keys(added)).toEqual(["CodingAgents", "CpuMonitor", "Bluetooth"]);
    expect(Object.keys(applyNoteEdit(file, { module: "CodingAgents", key: "4x2", note: "x" }).CodingAgents)).toEqual(["1x1", "2x1", "4x2"]);
  });

  it("removes a note, and a widget with none left", () => {
    expect(applyNoteEdit(file, { module: "CodingAgents", key: "1x1", note: null }).CodingAgents).toEqual({ "2x1": { text: "Beside the count.", status: "fixed" } });
    expect(applyNoteEdit(file, { module: "CpuMonitor", key: "*", note: null })).toEqual({ CodingAgents: file.CodingAgents });
    expect(applyNoteEdit(file, { module: "Nope", key: "1x1", note: null })).toEqual(file);
  });

  it("clears every fixed note and leaves the open ones", () => {
    expect(applyNoteEdit(file, { clear: "fixed" })).toEqual({ CodingAgents: { "1x1": "Sparkline." }, CpuMonitor: { "*": "Whole widget." } });
    expect(applyNoteEdit({ A: { "1x1": { text: "t", status: "fixed" } } }, { clear: "fixed" })).toEqual({});
  });

  it("writes the file as it is checked in: two-space JSON, a final line end, in the file's own line ends", () => {
    expect(notesJson({ A: { "1x1": "t" } })).toBe('{\n  "A": {\n    "1x1": "t"\n  }\n}\n');
    expect(notesJson({ A: { "1x1": "t" } }, "\r\n")).toBe('{\r\n  "A": {\r\n    "1x1": "t"\r\n  }\r\n}\r\n');
  });
});

describe("where a note was seen (at)", () => {
  const at = "MyDefault 1920x550 p1 · 311x87 px";
  it("is the object form only when a note needs it, and keeps the order text, status, at", () => {
    expect(noteAt("a")).toBeUndefined();
    expect(noteAt({ text: "a", at })).toBe(at);
    expect(noteOf("a", "open", at)).toEqual({ text: "a", at });
    expect(Object.keys(noteOf("a", "fixed", at) as object)).toEqual(["text", "status", "at"]);
    expect(noteOf("a", "open")).toBe("a");
  });

  it("round-trips through an edit and the file text", () => {
    const next = applyNoteEdit(file, { module: "CpuMonitor", key: "2x1", note: { text: " Wide. ", at } });
    expect(next.CpuMonitor["2x1"]).toEqual({ text: "Wide.", at });
    expect(JSON.parse(notesJson(next))).toEqual(next);
    expect(notesProblems(next)).toEqual([]);
    expect(applyNoteEdit(next, { module: "CpuMonitor", key: "2x1", note: { text: "Wide.", status: "fixed", at } }).CpuMonitor["2x1"]).toEqual({ text: "Wide.", status: "fixed", at });
  });

  it("is dropped by an edit that carries none (a gallery frame), and a note without it is written as before", () => {
    const seen = { CpuMonitor: { "2x1": { text: "Wide.", at } } };
    expect(applyNoteEdit(seen, { module: "CpuMonitor", key: "2x1", note: { text: "Wide.", status: "open" } }).CpuMonitor["2x1"]).toBe("Wide.");
    expect(notesJson(applyNoteEdit(file, { module: "CpuMonitor", key: "2x1", note: "x" }))).not.toContain('"at"');
  });

  it("is rejected when it is not text", () => {
    expect(notesProblems({ A: { "1x1": { text: "t", at: 3 } } })).toEqual(["A 1x1: at is not text"]);
    expect(editProblem({ module: "A", key: "1x1", note: { text: "t", at: {} } })).toBe("at is not text");
    expect(editProblem({ module: "A", key: "1x1", note: { text: "t", at: "here" } })).toBeUndefined();
  });
});

// tests/fixtures/qa/notes-rules.json is the rules' one source of truth: sidegrid-server's qa_notes.rs is tested against the same cases
describe("the shared rules (notes-rules.json)", () => {
  it("checks each edit to the letter", () => {
    for (const c of rules.edits) expect(editProblem(c.edit) ?? null, JSON.stringify(c.edit).slice(0, 80)).toBe(c.problem);
  });

  it("checks each file to the letter", () => {
    for (const c of rules.files) expect(notesProblems(c.file)).toEqual(c.problems);
  });

  it("applies each edit, keys in order", () => {
    for (const c of rules.applies) expect(JSON.stringify(applyNoteEdit(c.file as NotesFile, c.edit as NoteEdit))).toBe(JSON.stringify(c.after));
  });

  it("holds the same limits: a note, an at, a widget id and the whole file", () => {
    expect({ note: NOTE_MAX, at: AT_MAX, widgetId: WIDGET_ID_MAX, fileBytes: NOTES_MAX_BYTES }).toEqual(rules.limits);
    for (const c of rules.sizes) expect(sizeProblem(c.bytes) ?? null).toBe(c.problem);
  });
});

describe("a note's at, written from a frame", () => {
  const panel = { width: 1920, height: 550, cols: 12, rows: 12 };
  const screen = { name: "MyDefault", page: 1, grid: { cols: 12, rows: 12 } };

  it("names the layout, the Panel's size, the page and the frame's px on a screen", () => {
    expect(noteWhere({ canvas: "screen", px: { w: 475.01, h: 87 }, panel, screen })).toBe("MyDefault 1920x550 p1 · 475x87 px");
  });

  it("adds the grid only when the Panel's is not the layout's own", () => {
    expect(noteWhere({ canvas: "screen", px: { w: 311, h: 87 }, panel: { ...panel, cols: 16 }, screen: { ...screen, page: 2 } })).toBe("MyDefault 1920x550 p2 · 311x87 px · cells 16x12");
  });

  it("names the Panel's size on Free, and is none on Sizes (or a screen frame with no screen built)", () => {
    expect(noteWhere({ canvas: "free", px: { w: 360, h: 228.4 }, panel })).toBe("Free 1920x550 · 360x228 px");
    expect(noteWhere({ canvas: "sizes", px: { w: 315, h: 42 }, panel })).toBeUndefined();
    expect(noteWhere({ canvas: "screen", px: { w: 315, h: 42 }, panel })).toBeUndefined();
  });
});

describe("a note as written", () => {
  const panel = { width: 1920, height: 550, cols: 12, rows: 12 };
  const seen = { canvas: "screen" as const, px: { w: 475, h: 87 }, panel, screen: { name: "MyDefault", page: 1, grid: { cols: 12, rows: 12 } } };

  it("takes its at from the frame it is written on: a Screen or Free frame sets it, a Sizes frame drops it", () => {
    expect(writtenNote("t", "open", { text: "t", at: "old" }, seen)).toEqual({ text: "t", status: "open", at: "MyDefault 1920x550 p1 · 475x87 px" });
    expect(writtenNote("t", "fixed", { text: "t", at: "old" }, { canvas: "sizes", px: { w: 1, h: 1 }, panel })).toEqual({ text: "t", status: "fixed" });
  });

  it("keeps the at it had when written from a card or the widget with no frame: a text edit never moves where it was seen", () => {
    expect(writtenNote("New text.", "open", { text: "Old.", at: "MyDefault 1920x550 p1 · 475x87 px" })).toEqual({ text: "New text.", status: "open", at: "MyDefault 1920x550 p1 · 475x87 px" });
    expect(writtenNote("t", "open", "t")).toEqual({ text: "t", status: "open" });
    expect(writtenNote("t", "open", undefined)).toEqual({ text: "t", status: "open" });
  });
});

describe("an import", () => {
  it("adds what is new, replaces what differs (the imported note wins) and counts what is the same", () => {
    const imported: NotesFile = {
      CodingAgents: { "1x1": " Sparkline. ", "2x1": "Beside the count, again.", "4x2": { text: "Wide.", at: "MyDefault 1920x550 p1 · 311x87 px" } },
      Clock: { "*": { text: "Seconds.", status: "fixed" } },
    };
    const merge = importEdits(file, imported);
    expect({ added: merge.added, replaced: merge.replaced, same: merge.same }).toEqual({ added: 2, replaced: 1, same: 1 });
    expect(merge.edits.map((e) => ("module" in e ? `${e.module} ${e.key}` : "other"))).toEqual(["CodingAgents 2x1", "CodingAgents 4x2", "Clock *"]);
    const after = merge.edits.reduce(applyNoteEdit, file);
    expect(after.CodingAgents).toEqual({ "1x1": "Sparkline.", "2x1": "Beside the count, again.", "4x2": { text: "Wide.", at: "MyDefault 1920x550 p1 · 311x87 px" } });
    expect(after.Clock).toEqual({ "*": { text: "Seconds.", status: "fixed" } });
    expect(after.CpuMonitor).toEqual(file.CpuMonitor);
  });

  it("never reads a note from the prototype (a widget named constructor is new)", () => {
    expect(importEdits({}, { constructor: { "1x1": "t" } })).toMatchObject({ added: 1, replaced: 0 });
  });

  it("counts a status change as a replace, and an empty file as nothing", () => {
    expect(importEdits(file, { CpuMonitor: { "*": { text: "Whole widget.", status: "fixed" } } })).toMatchObject({ added: 0, replaced: 1, same: 0 });
    expect(importEdits(file, {})).toEqual({ edits: [], added: 0, replaced: 0, same: 0 });
  });
});

describe("an accepted finding", () => {
  const key = "accept:overflow-1a2b3c4d";
  const finding = { kind: "overflow", frameKey: "CodingAgents@2x1", evidence: "div.a", edges: ["bottom"], dx: 0, dy: 9 };
  const accepted = { text: "Fine here.", status: "accepted" as const, finding };
  const withNotes: NotesFile = { ...file, CodingAgents: { ...file.CodingAgents, [key]: accepted } };

  it("is keyed accept:<kind>-<8 hex>, and only that form", () => {
    expect(isAcceptKey(key)).toBe(true);
    expect(isAcceptKey("2x1")).toBe(false);
    expect(editProblem({ module: "A", key, note: accepted })).toBeUndefined();
    expect(editProblem({ module: "A", key: "accept:overflow-1A2B3C4D", note: accepted })).toBe("accept:overflow-1A2B3C4D: not a span, a view or *");
    expect(editProblem({ module: "A", key: "accept:overflow", note: accepted })).toBe("accept:overflow: not a span, a view or *");
  });

  it("takes the ~<n> of a duplicate finding id, and no other suffix", () => {
    for (const ok of [`${key}~2`, `${key}~12`]) expect(editProblem({ module: "A", key: ok, note: accepted })).toBeUndefined();
    for (const bad of [`${key}~`, `${key}~x`, `${key}~2~3`, `${key}~2x`]) expect(editProblem({ module: "A", key: bad, note: accepted })).toBe(`${bad}: not a span, a view or *`);
  });

  it("is the only note that takes status accepted and a finding, and the only one an accept key takes", () => {
    expect(notesProblems(withNotes)).toEqual([]);
    expect(editProblem({ module: "A", key: "2x1", note: { text: "t", status: "accepted" } })).toBe('status "accepted" is not open or fixed');
    expect(editProblem({ module: "A", key: "2x1", note: { text: "t", finding } })).toBe("unknown field finding");
    expect(editProblem({ module: "A", key, note: "t" })).toBe("an accepted finding is not a note");
    expect(editProblem({ module: "A", key, note: { text: "t", status: "fixed", finding } })).toBe("an accepted finding's status is accepted");
    expect(editProblem({ module: "A", key, note: { text: "t", status: "accepted" } })).toBe("finding is not an object");
  });

  it("takes no reason, but holds the caps and finite numbers", () => {
    expect(editProblem({ module: "A", key, note: { ...accepted, text: "" } })).toBeUndefined();
    expect(editProblem({ module: "A", key, note: { ...accepted, text: "x".repeat(NOTE_MAX + 1) } })).toBe("longer than 2000 characters");
    expect(editProblem({ module: "A", key, note: { ...accepted, finding: { ...finding, evidence: "x".repeat(301) } } })).toBe("finding evidence longer than 300 characters");
    expect(editProblem({ module: "A", key, note: { ...accepted, finding: { ...finding, dx: Number.POSITIVE_INFINITY } } })).toBe("finding dx is not a finite number");
    expect(editProblem({ module: "A", key, note: { ...accepted, finding: { ...finding, edges: "bottom" } } })).toBe("finding edges is not up to 4 edge names");
  });

  it("is stored trimmed with its finding and at, replaced, and removed", () => {
    const at = "MyDefault 1920x550 p1 · 475x87 px";
    const next = applyNoteEdit(file, { module: "CodingAgents", key, note: { ...accepted, text: " Fine here. ", at } });
    expect(next.CodingAgents[key]).toEqual({ ...accepted, at });
    expect(Object.keys(next.CodingAgents[key] as object)).toEqual(["text", "status", "finding", "at"]);
    expect(applyNoteEdit(next, { module: "CodingAgents", key, note: null })).toEqual(file);
  });

  it("is left alone by Clear fixed", () => {
    expect(applyNoteEdit(withNotes, { clear: "fixed" }).CodingAgents).toEqual({ "1x1": "Sparkline.", [key]: accepted });
    expect(applyNoteEdit({ A: { [key]: accepted } }, { clear: "fixed" })).toEqual({ A: { [key]: accepted } });
  });

  it("travels with an import: added, then the same, then replaced when its reason changes", () => {
    const added = importEdits(file, withNotes);
    expect(added).toMatchObject({ added: 1, replaced: 0, same: 3 });
    expect(added.edits.reduce(applyNoteEdit, file)).toEqual(withNotes);
    expect(importEdits(withNotes, withNotes)).toMatchObject({ added: 0, replaced: 0, same: 4 });
    expect(importEdits(withNotes, { CodingAgents: { [key]: { ...accepted, text: "Other reason." } } })).toMatchObject({ added: 0, replaced: 1, same: 0 });
    expect(importEdits(withNotes, { CodingAgents: { [key]: { ...accepted, text: " Fine here. " } } })).toMatchObject({ same: 1 });
  });

  it("is no problem for an old file: today's shape still loads", () => {
    expect(notesProblems({ CodingAgents: { "1x1": "Sparkline.", "2x1": { text: "Beside the count.", status: "fixed" }, "view:gauge": { text: "Clips.", at: "MyDefault 1920x550 p1 · 475x87 px" } } })).toEqual([]);
  });
});

describe("a note's V3 fields (anchor, markup, images, before)", () => {
  const h1 = "a".repeat(64);
  const h2 = "b".repeat(64);
  const anchor = { part: "CodingAgents › card.num", box: [0.1, 0.2, 0.3, 0.4] as [number, number, number, number], styles: { fontSize: "14px" }, src: "src/widgets/x.tsx:3" };
  const before = { hash: h1, path: "native" };
  const note = { text: "Too small.", at: "Free 1920x550 · 360x228 px", anchor, images: [h2], before };

  it("makes the object form and keeps its order: text, status, at, then the V3 block", () => {
    expect(Object.keys(noteOf("t", "fixed", "at", { before, anchor }) as object)).toEqual(["text", "status", "at", "anchor", "before"]);
    expect(noteOf("t", "open", undefined, { images: [h1] })).toEqual({ text: "t", images: [h1] });
    expect(noteOf("t", "open", undefined, {})).toBe("t");
  });

  it("is read from a note and is none for a text", () => {
    expect(noteExtras("t")).toEqual({});
    expect(noteExtras({ text: "t", status: "fixed" })).toEqual({});
    expect(Object.keys(noteExtras({ ...note, before }))).toEqual(["anchor", "images", "before"]);
  });

  it("stays on a note through an edit, a status change and Clear fixed", () => {
    const f: NotesFile = { A: { "2x1": note } };
    expect(applyNoteEdit(f, { module: "A", key: "2x1", note: writtenNote("Too small.", "fixed", note) }).A["2x1"]).toEqual({ ...note, status: "fixed" });
    expect(applyNoteEdit(f, { module: "A", key: "2x1", note: writtenNote("Bigger.", "open", note) }).A["2x1"]).toEqual({ ...note, text: "Bigger." });
    expect(applyNoteEdit({ A: { "2x1": { ...note, status: "fixed" }, "1x1": note } }, { clear: "fixed" })).toEqual({ A: { "1x1": note } });
  });

  it("is replaced by an edit that brings its own and cleared by one that brings {}", () => {
    expect(writtenNote("t", "open", note, undefined, { images: [h1] })).toEqual({ text: "t", status: "open", at: note.at, images: [h1] });
    expect(writtenNote("t", "open", note, undefined, {})).toEqual({ text: "t", status: "open", at: note.at });
  });

  it("is checked: an anchor, markup, up to 4 image names and a before image", () => {
    expect(editProblem({ module: "A", key: "1x1", note })).toBeUndefined();
    expect(editProblem({ module: "A", key: "1x1", note: { text: "t", images: [h1, h1, h1, h1, h1] } })).toBe("images is not up to 4 image names");
    expect(editProblem({ module: "A", key: "1x1", note: { text: "t", markup: { boxes: [{ x: 0, y: 0, w: "1", h: 1 }] } } })).toContain("markup is not");
    expect(notesProblems({ A: { "accept:overflow-0123abcd": { text: "", status: "accepted", finding: { kind: "k", frameKey: "f" }, images: [h1] } } })).toEqual(["A accept:overflow-0123abcd: unknown field images"]);
  });

  it("is still the file an older note is: one with none loads and exports unchanged", () => {
    const old: NotesFile = { A: { "1x1": "Plain.", "2x1": { text: "Seen.", status: "fixed", at: "x" } } };
    expect(notesProblems(old)).toEqual([]);
    expect(notesJson(applyNoteEdit(old, { module: "A", key: "1x1", note: "Plain." }))).toBe(notesJson(old));
  });
});

describe("an export's images", () => {
  const h1 = "a".repeat(64);
  const h2 = "b".repeat(64);
  const notes: NotesFile = { A: { "1x1": { text: "t", images: [h1], before: { hash: h2, path: "playwright" } }, "2x1": { text: "u", images: [h1] } } };

  it("lists a tweak's before and after pictures too, once each, and an export carries and restores them", () => {
    const h3 = "c".repeat(64);
    const tweaked: NotesFile = { A: { "1x1": { text: "t", before: { hash: h2, path: "native" }, tweak: { changes: [{ part: "value", property: "font-size", from: "14 px", to: "18 px" }], before: h3, after: h1 } } } };
    expect(noteImageNames(tweaked)).toEqual([h2, h3, h1]);
    expect(notesProblems(tweaked)).toEqual([]);
    const carried = { [h1]: "AAAA", [h3]: "CCCC" };
    expect(splitExport(exportFile(tweaked, carried))).toEqual({ notes: tweaked, images: carried });
    // a tweak is a note's field like the others: kept through a status change
    expect(noteExtras(writtenNote("t", "fixed", tweaked.A["1x1"])).tweak).toEqual((tweaked.A["1x1"] as { tweak: unknown }).tweak);
  });

  it("lists each image once, reference and before", () => {
    expect(noteImageNames(notes)).toEqual([h1, h2]);
    expect(noteImageNames({ A: { "1x1": "plain" } })).toEqual([]);
  });

  it("is the notes alone with no images, and carries them under one key that is no widget id", () => {
    expect(exportFile(notes, {})).toEqual(notes);
    const out = exportFile(notes, { [h1]: "AAAA" });
    expect(Object.keys(out)).toEqual(["A", EXPORT_IMAGES_KEY]);
    expect(notesProblems(out)).toEqual([`${EXPORT_IMAGES_KEY}: not a widget id`]);
  });

  it("is split on import into its notes and the images some note holds", () => {
    expect(splitExport(notes)).toEqual({ notes, images: {} });
    const carried = { [h1]: "AAAA", [h2]: "BBBB", ["c".repeat(64)]: "CCCC" };
    expect(splitExport(exportFile(notes, carried))).toEqual({ notes, images: { [h1]: "AAAA", [h2]: "BBBB" } });
  });

  it("is a problem when its images are not base64 text by name", () => {
    expect(splitExport({ ...notes, [EXPORT_IMAGES_KEY]: { nope: "AAAA" } }).problem).toContain("not base64 text by image name");
    expect(splitExport({ ...notes, [EXPORT_IMAGES_KEY]: [] }).problem).toContain("not base64 text");
  });
});

describe("several notes on a frame", () => {
  const A = "a".repeat(64);
  const B = "b".repeat(64);
  const several: NotesFile = {
    Clock: {
      "2x1": { text: "The seconds clip.", anchor: { part: "Clock › time", box: [0, 0, 0.5, 1], styles: {} } },
      "2x1~2": { text: "Tweak: bigger.", tweak: { changes: [{ part: "time", property: "font-size", from: "14 px", to: "18 px" }], before: A } },
      "2x1~3": { text: "Done.", status: "fixed", images: [B] },
      "*": "Whole.",
      "*~2": "Whole, again.",
    },
  };

  it("files each after the frame's first under `~<n>`, and each names its frame", () => {
    expect(notesProblems(several)).toEqual([]);
    expect(freeNoteKey(undefined, "2x1")).toBe("2x1");
    expect(freeNoteKey({ "1x1": "a" }, "2x1")).toBe("2x1");
    expect(freeNoteKey(several.Clock, "2x1")).toBe("2x1~4");
    expect(freeNoteKey(several.Clock, "*")).toBe("*~3");
    // a gap is filled first
    expect(freeNoteKey({ "2x1": "a", "2x1~3": "c" }, "2x1")).toBe("2x1~2");
    expect(noteFrameOf("2x1~2")).toBe("2x1");
    expect(noteFrameOf("view:gauge~12")).toBe("view:gauge");
    expect(noteFrameOf("*~2")).toBe("*");
    expect(noteFrameOf("2x1")).toBe("2x1");
    expect(noteFrameOf("accept:overflow-1a2b3c4d~2")).toBe("accept:overflow-1a2b3c4d~2");
  });

  it("keeps each note's own text, extras and status through an edit, a status change and Clear fixed of another", () => {
    const edited = applyNoteEdit(several, { module: "Clock", key: "2x1~2", note: writtenNote("Tweak: bigger, please.", "fixed", several.Clock["2x1~2"]) });
    expect(edited.Clock["2x1"]).toEqual(several.Clock["2x1"]);
    expect(edited.Clock["2x1~2"]).toMatchObject({ text: "Tweak: bigger, please.", status: "fixed", tweak: (several.Clock["2x1~2"] as { tweak: unknown }).tweak });
    const cleared = applyNoteEdit(edited, { clear: "fixed" });
    expect(Object.keys(cleared.Clock)).toEqual(["2x1", "*", "*~2"]);
    const gone = applyNoteEdit(several, { module: "Clock", key: "2x1", note: null });
    expect(Object.keys(gone.Clock)).toEqual(["2x1~2", "2x1~3", "*", "*~2"]);
  });

  it("exports every note's pictures and imports each note on its own", () => {
    expect(noteImageNames(several).sort()).toEqual([A, B]);
    const back = splitExport(JSON.parse(notesJson(exportFile(several, { [A]: "AA==", [B]: "AA==" }) as NotesFile)));
    expect(back.notes).toEqual(several);
    expect(Object.keys(back.images).sort()).toEqual([A, B]);
    const into = importEdits({ Clock: { "2x1": "Other text." } }, several);
    expect(into).toMatchObject({ added: 4, replaced: 1, same: 0 });
    expect(into.edits.map((e) => (e as { key: string }).key)).toEqual(["2x1", "2x1~2", "2x1~3", "*", "*~2"]);
  });

  it("is a key an older checker refuses, so an older importer or app refuses the file rather than drop a note", () => {
    const OLD_NOTE_KEY = /^(\*|\d+x\d+|view:[\w-]+|accept:[a-z]+-[0-9a-f]{8}(~\d+)?)$/;
    expect(Object.keys(several.Clock).filter((k) => !OLD_NOTE_KEY.test(k))).toEqual(["2x1~2", "2x1~3", "*~2"]);
  });
});

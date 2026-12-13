import { describe, expect, it } from "vitest";
import { DEFAULT_PANEL, formatPanel } from "@/qa/engine";
import { cellText, draftOf, fieldOk, panelChanges, panelOfDraft, sameSpans, settingsParam, toggleSpan, trimmed, withLevers } from "@/qa/page/configure-model";

describe("Configure's draft", () => {
  it("makes the Panel its fields say, and none for a field out of bounds or a cell under the minimum", () => {
    const d = draftOf(DEFAULT_PANEL);
    expect(formatPanel(panelOfDraft({ ...d, cols: "10", gap: "10" })!)).toBe("1024x600/10x6/10,8");
    expect(panelOfDraft({ ...d, cols: "1" })).toBeUndefined();
    expect(panelOfDraft({ ...d, width: "99" })).toBeUndefined();
    expect(panelOfDraft({ ...d, gap: "201" })).toBeUndefined();
    expect(panelOfDraft({ ...d, width: "100", cols: "24", gap: "20" })).toBeUndefined();
    expect(fieldOk("rows", "24")).toBe(true);
    expect(fieldOk("rows", "25")).toBe(false);
    expect(fieldOk("rows", "")).toBe(false);
  });
  it("says the cell px, or why there is none", () => {
    const d = draftOf(DEFAULT_PANEL);
    expect(cellText(d)).toEqual({ text: "73×87", ok: true });
    expect(cellText({ ...d, rows: "99" }).ok).toBe(false);
    expect(cellText({ ...d, width: "100", cols: "24", gap: "20" })).toMatchObject({ ok: false });
  });
  it("counts the fields that differ", () => {
    expect(panelChanges({ ...draftOf(DEFAULT_PANEL), cols: "8", gap: "10" }, DEFAULT_PANEL)).toBe(2);
  });
});

describe("Configure's spans and levers", () => {
  it("toggles a span in reading order", () => {
    expect(toggleSpan([[2, 1]], [1, 1])).toEqual([[1, 1], [2, 1]]);
    expect(toggleSpan([[1, 1], [2, 1]], [1, 1])).toEqual([[2, 1]]);
    expect(sameSpans([[2, 1], [1, 1]], [[1, 1], [2, 1]])).toBe(true);
  });
  it("writes below= and settings= into the query and leaves the rest", () => {
    expect(withLevers("?qa&w=Fans&module=Fans", { below: true, settings: { a: 1 } })).toBe("?qa&w=Fans&module=Fans&below=1&settings=%7B%22a%22%3A1%7D");
    expect(withLevers("?qa&below=1&settings=%7B%7D", { below: false, settings: {} })).toBe("?qa");
    expect(settingsParam("?settings=%7B%22a%22%3Atrue%7D")).toEqual({ a: true });
    expect(settingsParam("?settings=nope")).toEqual({});
  });
  it("keeps only what differs from what the widget draws with", () => {
    expect(trimmed({ a: 1, b: 2 }, { a: 1, b: 3 })).toEqual({ b: 2 });
  });
});

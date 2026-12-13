import { describe, expect, it } from "vitest";
import type { NotesFile } from "@/qa/engine";
import type { Proposal } from "@/qa/page/channel";
import { facetCounts, filterNotes, groupNotes, noteItems, statusCounts, tagOf, widgetPath } from "@/qa/page/notes-view";

const accepted = { text: "Known, fine here.", status: "accepted" as const, finding: { kind: "wasted", frameKey: "NowPlaying@6x3" } };
const file: NotesFile = {
  CodingAgents: { "1x1": "Show the count only.", "2x1~2": { text: "Second note.", status: "fixed" }, "*": "Use the warn colour." },
  NowPlaying: { "view:compact": "Album art squashes.", "accept:wasted-9f3c21aa": accepted },
  AppSurfaces: { "view:surface-toast": "Hides the corner." },
};
const proposal = { id: "p1", noteKey: { widget: "CodingAgents", span: "1x1", noteId: "n" }, note: "Show the count only.", message: "Done.", at: 1 } as unknown as Proposal;

describe("the Notes screen's model", () => {
  it("says a key as the card does", () => {
    expect(tagOf("2x1")).toBe("2×1");
    expect(tagOf("2x1~2")).toBe("2×1~2");
    expect(tagOf("*")).toBe("Whole widget");
    expect(tagOf("view:gauge")).toBe("view:gauge");
  });

  it("lists notes and accepted findings with their scope, state and proposal", () => {
    const items = noteItems(file, [proposal]);
    expect(items).toHaveLength(6);
    const by = (w: string, k: string) => items.find((i) => i.widget === w && i.key === k)!;
    expect(by("CodingAgents", "1x1")).toMatchObject({ state: "open", scope: "frame", tag: "1×1", place: "1x1" });
    expect(by("CodingAgents", "1x1").proposal).toBe(proposal);
    expect(by("CodingAgents", "2x1~2").state).toBe("fixed");
    expect(by("CodingAgents", "*")).toMatchObject({ scope: "widget", tag: "Whole widget" });
    expect(by("AppSurfaces", "view:surface-toast").scope).toBe("surface");
    expect(by("NowPlaying", "accept:wasted-9f3c21aa")).toMatchObject({ state: "accepted", tag: "6×3", place: "6x3", text: "Known, fine here." });
  });

  it("counts by status, and facets by scope and widget in the chosen status", () => {
    const items = noteItems(file, [proposal]);
    expect(statusCounts(items)).toEqual({ open: 4, fixed: 1, accepted: 1, claude: 1 });
    const open = facetCounts(items, "open");
    expect(open.scope).toEqual({ frame: 2, widget: 1, surface: 1 });
    expect(open.widget.get("CodingAgents")).toBe(2);
    expect(facetCounts(items, "fixed").scope.frame).toBe(1);
  });

  it("filters by status, scope and widget, and groups by widget title", () => {
    const items = noteItems(file, [proposal]);
    expect(filterNotes(items, { status: "fixed" }).map((i) => i.key)).toEqual(["2x1~2"]);
    expect(filterNotes(items, { status: "claude" }).map((i) => i.key)).toEqual(["1x1"]);
    expect(filterNotes(items, { status: "open", scope: "frame", widget: "NowPlaying" }).map((i) => i.key)).toEqual(["view:compact"]);
    const titles: Record<string, string> = { CodingAgents: "Coding agents", NowPlaying: "Media Now Playing", AppSurfaces: "App surfaces" };
    expect(groupNotes(items, (w) => titles[w]).map((g) => g.title)).toEqual(["App surfaces", "Coding agents", "Media Now Playing"]);
  });

  it("names a widget's main file", () => {
    const files = { CpuMonitor: { folder: "cpu", files: ["widget.ts", "meta.ts", "CpuMonitor.tsx"] }, Bare: { folder: "bare", files: ["widget.ts"] } };
    expect(widgetPath("CpuMonitor", files)).toBe("src/widgets/cpu/CpuMonitor.tsx");
    expect(widgetPath("Bare", files)).toBe("src/widgets/bare/widget.ts");
    expect(widgetPath("AppSurfaces", files)).toBeUndefined();
  });
});

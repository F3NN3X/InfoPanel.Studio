import { describe, expect, it } from "vitest";
import { parsePanel, planSizes, type Finding, type Frame } from "@/qa/engine";
import { claudeAllText, claudeText, contextText, frameList, reproCommand, type ReproState } from "@/qa/page/claude";

describe("qa page copy for Claude", () => {
  it("says the context, the counts, each finding where it is, the address and the files", () => {
    const panel = parsePanel("1920x550/12x12/4,4")!;
    const frames = planSizes({ id: "CodingAgents" }, panel, [[2, 1]]);
    const findings: Finding[] = [
      { id: "o", kind: "overflow", severity: "error", widget: "CodingAgents", frameKey: "CodingAgents@2x1", title: "Content clipped by 3×1 px", evidence: "div.row:nth-child(1)" },
      { id: "n", kind: "note", severity: "info", widget: "CodingAgents", frameKey: "CodingAgents@2x1", title: "Room for a sparkline.", evidence: "2x1", status: "fixed" },
    ];
    const text = claudeText({ scope: "CodingAgents", canvas: "sizes", panel, look: "", data: "fixtures", frames, findings, href: "http://x/?qa&w=CodingAgents", files: { folder: "coding-agents", files: ["widget.ts", "meta.ts"] } });
    expect(text.split("\n")).toEqual([
      "Widget QA · CodingAgents · Sizes (panel 1920x550/12x12/4,4, cell 156×42, look none, fixtures)",
      "1 issues · 0 flags · 0 empty · 0 open notes",
      "- Issue · 2x1 (315×42 px): Content clipped by 3×1 px  [div.row:nth-child(1)]",
      '- Note · 2x1 (315×42 px): "Room for a sparkline." (fixed)',
      "Open: http://x/?qa&w=CodingAgents",
      "Files: src/widgets/coding-agents/: widget.ts, meta.ts",
    ]);
  });

  it("says each note on a size on its own, and a later one's key, which qa_resolve takes", () => {
    const panel = parsePanel("1920x550/12x12/4,4")!;
    const frames = planSizes({ id: "CodingAgents" }, panel, [[2, 1]]);
    const note = (id: string, key: string, title: string): Finding => ({ id, kind: "note", severity: "info", widget: "CodingAgents", frameKey: "CodingAgents@2x1", title, evidence: key, status: "open" });
    const lines = claudeText({ scope: "CodingAgents", canvas: "sizes", panel, look: "", data: "fixtures", frames, findings: [note("a", "2x1", "Room for a sparkline."), note("b", "2x1~2", "Bigger value.")], href: "h" }).split("\n");
    expect(lines).toContain('- Note · 2x1 (315×42 px): "Room for a sparkline."');
    expect(lines).toContain('- Note · 2x1 (315×42 px): "Bigger value."  [2x1~2]');
  });

  it("says one cause once, with its part, edge and every size it is at", () => {
    const panel = parsePanel("1920x550/12x12/4,4")!;
    const frames = planSizes({ id: "CodingAgents" }, panel, [[1, 1], [2, 1], [3, 1]]);
    const cut = (span: string, id: string, extra: Partial<Finding> = {}): Finding => ({ id, kind: "overflow", severity: "error", widget: "CodingAgents", frameKey: `CodingAgents@${span}`, title: "9 px cut off at the bottom", issue: "clipped", edges: ["bottom"], dy: 9, dx: 0, evidence: "div[header] > span[value]:nth-child(1)", part: "header.value", ...extra });
    const findings = [cut("1x1", "a"), cut("2x1", "b"), cut("3x1", "c"), cut("1x1", "d", { evidence: "p:nth-child(2)", part: "p > em", unnamed: true, title: "3 px past the right edge", edges: ["right"], dx: 3, dy: 0 })];
    const lines = claudeText({ scope: "CodingAgents", canvas: "sizes", panel, look: "", data: "fixtures", frames, findings, href: "h" }).split("\n");
    expect(lines).toContain("- Issue · 1x1, 2x1, 3x1: CodingAgents › header.value: 9 px cut off at the bottom  [div[header] > span[value]:nth-child(1)]");
    expect(lines).toContain("- Issue · 1x1 (156×42 px): CodingAgents › p > em (unnamed part): 3 px past the right edge  [p:nth-child(2)]");
  });

  it("says which sizes of a cause are accepted, never calling it accepted while one is open, and counts by cause", () => {
    const panel = parsePanel("1920x550/12x12/4,4")!;
    const frames = planSizes({ id: "Clock" }, panel, [[1, 1], [2, 1], [3, 1]]);
    const cut = (span: string, extra: Partial<Finding> = {}): Finding => ({ id: `c${span}`, kind: "overflow", severity: "error", widget: "Clock", frameKey: `Clock@${span}`, title: "9 px cut off", issue: "clipped", edges: ["bottom"], dy: 9, dx: 0, evidence: "p:nth-child(1)", part: "body.row", ...extra });
    const text = (findings: Finding[]) => claudeText({ scope: "Clock", canvas: "sizes", panel, look: "", data: "fixtures", frames, findings, href: "h" });
    // the worst (3x1) is the open one, the accepted is 2x1
    const mixed = text([cut("1x1", { dy: 5 }), cut("2x1", { accepted: true, reason: "ok" }), cut("3x1", { dy: 11 })]);
    expect(mixed).toContain("(accepted at 2x1; still open at 1x1, 3x1)");
    expect(mixed.split("\n")[1]).toBe("1 issues · 0 flags · 0 empty · 0 open notes");
    // the worst is the accepted one: still not called accepted while 1x1 is live
    expect(text([cut("1x1", { dy: 5 }), cut("2x1", { accepted: true, dy: 11 })])).toContain("(accepted at 2x1; still open at 1x1)");
    const all = text([cut("1x1", { accepted: true, reason: "ok" }), cut("2x1", { accepted: true })]);
    expect(all).toContain("(accepted at 1x1, 2x1: ok)");
    expect(all.split("\n")[1]).toBe("0 issues · 0 flags · 0 empty · 0 open notes");
    // fixed is per size too: the worst one fixed never hides a size still open
    expect(text([cut("1x1", { dy: 5 }), cut("2x1", { status: "fixed", dy: 11 })])).toContain("(fixed at 2x1; still open at 1x1)");
    expect(text([cut("1x1", { status: "fixed" }), cut("2x1", { status: "fixed" })])).toContain("(fixed)");
  });

  it("marks an accepted finding with its reason", () => {
    const panel = parsePanel("1920x550/12x12/4,4")!;
    const frames = planSizes({ id: "Clock" }, panel, [[2, 1]]);
    const accepted: Finding = { id: "a", kind: "overflow", severity: "error", widget: "Clock", frameKey: "Clock@2x1", title: "2 px past the right edge", accepted: true, reason: "the face is meant to bleed" };
    expect(claudeText({ scope: "Clock", canvas: "sizes", panel, look: "", data: "fixtures", frames, findings: [accepted], href: "h" })).toContain("past the right edge (accepted: the face is meant to bleed)");
  });

  it("copies every finding held, a section per widget with its counts, address and files", () => {
    const panel = parsePanel("1920x550/12x12/4,4")!;
    const frames = [...planSizes({ id: "CodingAgents" }, panel, [[1, 1], [2, 1]]), ...planSizes({ id: "Clock" }, panel, [[1, 1]])];
    const findings: Finding[] = [
      { id: "a", kind: "overflow", severity: "error", widget: "CodingAgents", frameKey: "CodingAgents@1x1", title: "Content clipped by 0×9 px" },
      { id: "b", kind: "overflow", severity: "error", widget: "Clock", frameKey: "Clock@1x1", title: "Content clipped by 2×0 px" },
      { id: "c", kind: "overflow", severity: "error", widget: "CodingAgents", frameKey: "CodingAgents@2x1", title: "Content clipped by 0×9 px" },
    ];
    const text = claudeAllText({ panel, look: "", data: "fixtures", frames, findings, href: (w) => `http://x/?qa&w=${w}`, files: (w) => (w === "Clock" ? { folder: "clock", files: ["widget.ts"] } : undefined) });
    expect(text.split("\n")).toEqual([
      "Widget QA · all checked widgets (panel 1920x550/12x12/4,4, cell 156×42, look none, fixtures)",
      "3 issues · 0 flags · 0 empty · 0 open notes · 2 widgets with findings",
      "",
      "## CodingAgents · 2 issues · 0 flags · 0 empty · 0 open notes",
      "- Issue · 1x1 (156×42 px): Content clipped by 0×9 px",
      "- Issue · 2x1 (315×42 px): Content clipped by 0×9 px",
      "Open: http://x/?qa&w=CodingAgents",
      "",
      "## Clock · 1 issues · 0 flags · 0 empty · 0 open notes",
      "- Issue · 1x1 (156×42 px): Content clipped by 2×0 px",
      "Open: http://x/?qa&w=Clock",
      "Files: src/widgets/clock/: widget.ts",
    ]);
  });

  it("counts frames read before they settled in the header, only when there are any, and lists each as Unsettled", () => {
    const panel = parsePanel("1920x550/12x12/4,4")!;
    const frames = planSizes({ id: "CodingAgents" }, panel, [[2, 1]]);
    const read: Finding = { id: "u", kind: "unsettled", severity: "info", widget: "CodingAgents", frameKey: "CodingAgents@2x1", title: "Read before it settled", detail: "a font face still loading after 5 s" };
    const text = claudeText({ scope: "CodingAgents", canvas: "sizes", panel, look: "", data: "fixtures", frames, findings: [read], href: "http://x/?qa&w=CodingAgents" }).split("\n");
    expect(text[1]).toBe("0 issues · 0 flags · 0 empty · 0 open notes · 1 read before settled");
    expect(text[2]).toBe("- Unsettled · 2x1 (315×42 px): Read before it settled — a font face still loading after 5 s");
  });

  it("names a screen's zones by widget and span, never by placement id, and tells two alike apart", () => {
    const panel = parsePanel("1920x550/12x12/4,4")!;
    const zone = (id: string, cols: number, rows: number): Frame => ({ ...planSizes({ id: "FpsMonitor" }, panel, [[cols, rows]])[0], key: `FpsMonitor@zone:${id}`, canvas: "screen", layout: "my-default" });
    const frames = [zone("FpsMonitor-a1", 2, 1), zone("FpsMonitor-b2", 2, 1), { ...zone("NowPlaying-mv6n6z2q-368", 3, 2), widget: "NowPlaying", key: "NowPlaying@zone:NowPlaying-mv6n6z2q-368" }];
    const findings: Finding[] = [
      { id: "c", kind: "overflow", severity: "error", widget: "NowPlaying", frameKey: "NowPlaying@zone:NowPlaying-mv6n6z2q-368", title: "Content clipped by 36×7 px" },
      { id: "b", kind: "bleed", severity: "error", widget: "FpsMonitor", frameKey: "FpsMonitor@zone:FpsMonitor-b2", title: "Bleeds into Clock by 2×0 px" },
    ];
    const lines = claudeText({ scope: "MyDefault page 1", canvas: "screen", panel, look: "", data: "fixtures", frames, findings, href: "h" }).split("\n");
    expect(lines).toContain("- Issue · NowPlaying · 3x2 (475×87 px): Content clipped by 36×7 px");
    expect(lines).toContain("- Bleed · FpsMonitor · 2x1 #2 (315×42 px): Bleeds into Clock by 2×0 px");
    expect(lines.join("\n")).not.toContain("zone:");
  });

  it("gives the repro command for a widget's Sizes, a screen's page and a free frame, with the Look and data", () => {
    const panel = parsePanel("1920x550/12x12/4,8")!;
    const base: ReproState = { canvas: "sizes", widget: "Clock", layout: "", page: 1, panel, look: "", variant: "", data: "fixtures", spans: [[1, 1], [2, 1]] };
    expect(reproCommand(base)).toBe("node tools/qa/report.mjs --module Clock --spans 1x1,2x1 --panel 1920x550/12x12/4,8 --shots .qa-shots");
    expect(reproCommand({ ...base, spans: [] })).toBe("node tools/qa/report.mjs --module Clock --panel 1920x550/12x12/4,8 --shots .qa-shots");
    expect(reproCommand({ ...base, spans: [], classic: true })).toBe("node tools/qa/report.mjs --module Clock --classic --panel 1920x550/12x12/4,8 --shots .qa-shots");
    expect(reproCommand({ ...base, look: "tui", variant: "dark", data: "stress" })).toBe("node tools/qa/report.mjs --module Clock --spans 1x1,2x1 --panel 1920x550/12x12/4,8 --look tui/dark --data stress --shots .qa-shots");
    expect(reproCommand({ ...base, canvas: "screen", layout: "my-default", page: 2 })).toBe("node tools/qa/report.mjs --screen my-default --page 2 --panel 1920x550/12x12/4,8 --shots .qa-shots");
    expect(reproCommand({ ...base, canvas: "free", free: [360.4, 228] })).toBe("node tools/qa/report.mjs --focus Clock --free 360x228 --panel 1920x550/12x12/4,8 --frame free --shots .qa-shots");
    expect(reproCommand({ ...base, canvas: "surfaces" })).toBeUndefined();
  });

  it("sends the Copy for Claude block with every frame and the repro command under it", () => {
    const panel = parsePanel("1920x550/12x12/4,4")!;
    const frames = planSizes({ id: "Clock" }, panel, [[1, 1], [2, 1]]);
    const c = { scope: "Clock", canvas: "sizes" as const, panel, look: "", data: "fixtures" as const, frames, findings: [], href: "h" };
    expect(frameList(frames)).toEqual([
      { key: "Clock@1x1", label: "1x1", px: "156×42 px" },
      { key: "Clock@2x1", label: "2x1", px: "315×42 px" },
    ]);
    const lines = contextText(c, "node tools/qa/report.mjs --module Clock").split("\n");
    expect(lines.slice(0, 3)).toEqual(claudeText(c).split("\n"));
    expect(lines.slice(-2)).toEqual(["Frames: 1x1 156×42 px, 2x1 315×42 px", "Repro: node tools/qa/report.mjs --module Clock"]);
  });
});

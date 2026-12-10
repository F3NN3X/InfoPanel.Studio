import { describe, expect, it } from "vitest";
import { parsePanel, planSizes, type Finding, type Frame } from "@/qa/engine";
import { claudeText } from "@/qa/page/claude";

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
});

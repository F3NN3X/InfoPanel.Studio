import { cellPx, formatPanel, summarize, type Canvas, type Finding, type FindingKind, type Frame, type Panel, type QaData } from "@/qa/engine";
import { findingFrame, frameLabels } from "./labels";

/** What a Copy for Claude block says the page is showing. */
export interface ClaudeContext {
  /** The widget, or the layout and page on a screen. */
  scope: string;
  canvas: Canvas;
  panel: Panel;
  look: string;
  data: QaData;
  frames: readonly Frame[];
  findings: readonly Finding[];
  /** The page's address, to open it as it is. */
  href: string;
  /** The widget's folder and files (`files.generated.ts`); unset on a screen. */
  files?: { folder: string; files: readonly string[] };
}

const KIND: Readonly<Record<FindingKind, string>> = { overflow: "Issue", bleed: "Bleed", flag: "Flag", empty: "Empty", note: "Note" };
const CANVAS: Readonly<Record<Canvas, string>> = { sizes: "Sizes", screen: "Screen", free: "Free", surfaces: "Surfaces" };

const px = (f: Pick<Frame, "px">) => `${Math.round(f.px.w)}×${Math.round(f.px.h)} px`;

/** One finding as a line: what, where (its frame and px), the detail and the element, where it was seen and whether it is done. */
function findingLine(f: Finding, frames: ReadonlyMap<string, Frame>, labels: ReadonlyMap<string, string>): string {
  const frame = frames.get(f.frameKey);
  const label = findingFrame(f.frameKey, labels);
  const where = frame ? `${label} (${px(frame)})` : label;
  const text = f.kind === "note" ? `"${f.title}"` : f.title;
  return `- ${KIND[f.kind]} · ${where}: ${text}${f.detail ? ` — ${f.detail}` : ""}${f.evidence && f.kind !== "note" ? `  [${f.evidence}]` : ""}${f.at ? ` · seen at ${f.at}` : ""}${f.status === "fixed" ? " (fixed)" : ""}`;
}

/** The page as it is, as text for Claude: the context, the counts, each finding, the address and the widget's files. */
export function claudeText(c: ClaudeContext): string {
  const cell = cellPx(c.panel);
  const s = summarize(c.findings);
  const frames = new Map(c.frames.map((f) => [f.key, f]));
  const labels = frameLabels(c.frames);
  return [
    `Widget QA · ${c.scope} · ${CANVAS[c.canvas]} (panel ${formatPanel(c.panel)}, cell ${Math.round(cell.w)}×${Math.round(cell.h)}, look ${c.look || "none"}, ${c.data})`,
    `${s.byKind.overflow + s.byKind.bleed} issues · ${s.byKind.flag} flags · ${s.byKind.empty} empty · ${s.byKind.note} open notes`,
    ...c.findings.map((f) => findingLine(f, frames, labels)),
    `Open: ${c.href}`,
    ...(c.files ? [`Files: src/widgets/${c.files.folder}/: ${c.files.files.join(", ")}`] : []),
  ].join("\n");
}

/** What the repro command draws: the page's state, its Panel, and the widget (Sizes, Free) or the layout and page (Screen); Surfaces: none (`undefined`). */
export interface ReproState {
  canvas: Canvas;
  widget: string;
  layout: string;
  page: number;
  panel: Panel;
  look: string;
  variant: string;
  data: QaData;
  spans: readonly [number, number][];
  /** Free: the frame's px. */
  free?: readonly [number, number];
}

/** What Send to Claude says for a canvas with no repro command (`tools/qa/report.mjs` draws widgets and screens, not the app's surfaces). */
export const NO_REPRO = "none: the app's surfaces are only on the page (open its Surfaces canvas)";

/** Where the repro command writes its PNGs. */
export const SHOTS_DIR = ".qa-shots";

/**
 * The command that reports on what the page shows and writes a PNG of each flagged frame (`tools/qa/report.mjs`, run in the repo). It
 * draws on the report's own page (`?widget-qa`), so a widget's Sizes keep their spans but not this Panel's cell; a screen is drawn at the
 * Panel's size, grid and spacing.
 */
export function reproCommand(s: ReproState): string | undefined {
  if (s.canvas === "surfaces") return undefined;
  const look = s.look ? ` --look ${s.variant ? `${s.look}/${s.variant}` : s.look}` : "";
  const data = s.data === "fixtures" ? "" : ` --data ${s.data}`;
  const what =
    s.canvas === "screen"
      ? `--screen ${s.layout || "my-default"} --page ${s.page} --size ${s.panel.width}x${s.panel.height} --cells ${s.panel.cols}x${s.panel.rows} --spacing ${s.panel.gap},${s.panel.padding}`
      : s.canvas === "free" && s.free
        ? `--focus ${s.widget} --free ${Math.round(s.free[0])}x${Math.round(s.free[1])} --frame free`
        : `--module ${s.widget} --spans ${s.spans.map(([c, r]) => `${c}x${r}`).join(",")}`;
  return `node tools/qa/report.mjs ${what}${look}${data} --shots ${SHOTS_DIR}`;
}

/** Each frame drawn, by its label, with its px size. */
export function frameList(frames: readonly Frame[]): { key: string; label: string; px: string }[] {
  const labels = frameLabels(frames);
  return frames.map((f) => ({ key: f.key, label: findingFrame(f.key, labels), px: px(f) }));
}

/** What Send to Claude adds under the owner's message: the Copy for Claude block, every frame drawn and the repro command. */
export function contextText(c: ClaudeContext, repro: string | undefined): string {
  const frames = frameList(c.frames);
  return [claudeText(c), ...(frames.length ? [`Frames: ${frames.map((f) => `${f.label} ${f.px}`).join(", ")}`] : []), `Repro: ${repro ?? NO_REPRO}`].join("\n");
}

/** Copies text, falling back to a hidden text area where the Clipboard API is missing (a plain-http LAN address). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = Object.assign(document.createElement("textarea"), { value: text });
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

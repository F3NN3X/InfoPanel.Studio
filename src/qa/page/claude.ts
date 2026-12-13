import { cellPx, formatPanel, groupFindings, summarize, type Canvas, type Finding, type FindingGroup, type FindingKind, type Frame, type Panel, type QaData } from "@/qa/engine";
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

const KIND: Readonly<Record<FindingKind, string>> = { overflow: "Issue", bleed: "Bleed", flag: "Flag", empty: "Empty", note: "Note", unsettled: "Unsettled", truncated: "Truncated", tiny: "Tiny", wasted: "Wasted", stacked: "Stacked" };
const CANVAS: Readonly<Record<Canvas, string>> = { sizes: "Sizes", screen: "Screen", free: "Free", surfaces: "Surfaces" };

const px = (f: Pick<Frame, "px">) => `${Math.round(f.px.w)}×${Math.round(f.px.h)} px`;

/** The sizes of the members that pass the test, by their frame labels. */
const framesOf = (members: readonly Finding[], labels: ReadonlyMap<string, string>) => [...new Set(members.map((m) => findingFrame(m.frameKey, labels)))].join(", ");

/** A cause's accepted state: none; all members accepted ("accepted at 2x1" where it is at several sizes, with the reason); or some, naming both sides. */
function acceptedState(g: FindingGroup, labels: ReadonlyMap<string, string>): string {
  const accepted = g.members.filter((m) => m.accepted);
  if (!accepted.length) return "";
  const reason = accepted.find((m) => m.reason)?.reason;
  const open = g.members.filter((m) => !m.accepted && m.status !== "fixed");
  if (open.length) return ` (accepted at ${framesOf(accepted, labels)}; still open at ${framesOf(open, labels)})`;
  return ` (accepted${g.frameKeys.length > 1 ? ` at ${framesOf(accepted, labels)}` : ""}${reason ? `: ${reason}` : ""})`;
}

/**
 * One cause as a line: what, where (its frame and px; the same cause at several sizes lists them), the element by part (`CodingAgents ›
 * header.value`, with its DOM path after), the detail, where it was seen and whether it is done or accepted: of a cause at several sizes,
 * which sizes are accepted, and still open where one is not.
 */
function findingLine(g: FindingGroup, frames: ReadonlyMap<string, Frame>, labels: ReadonlyMap<string, string>): string {
  const f = g.finding;
  const [first] = g.frameKeys;
  const frame = g.frameKeys.length === 1 ? frames.get(first) : undefined;
  const where = g.frameKeys.map((k) => findingFrame(k, labels)).join(", ") + (frame ? ` (${px(frame)})` : "");
  const name = f.part ? `${f.widget} › ${f.part}${f.unnamed ? " (unnamed part)" : ""}: ` : "";
  const text = f.kind === "note" ? `"${f.title}"` : f.title;
  const fixed = g.members.filter((m) => m.status === "fixed");
  const live = g.members.filter((m) => m.status !== "fixed" && !m.accepted);
  const state = !fixed.length ? acceptedState(g, labels) : !live.length && fixed.length === g.members.length ? " (fixed)" : live.length ? ` (fixed at ${framesOf(fixed, labels)}; still open at ${framesOf(live, labels)})` : ` (fixed at ${framesOf(fixed, labels)})${acceptedState(g, labels)}`;
  return `- ${KIND[f.kind]} · ${where}: ${name}${text}${f.detail ? ` — ${f.detail}` : ""}${f.evidence && (f.kind !== "note" || f.evidence.includes("~")) ? `  [${f.evidence}]` : ""}${f.at ? ` · seen at ${f.at}` : ""}${state}`;
}

const setup = (c: Pick<ClaudeContext, "panel" | "look" | "data">) => {
  const cell = cellPx(c.panel);
  return `panel ${formatPanel(c.panel)}, cell ${Math.round(cell.w)}×${Math.round(cell.h)}, look ${c.look || "none"}, ${c.data}`;
};

/** The counts line, by cause as the lines are (one live member makes the cause live): issues, flags, empty, open notes and frames read before they settled. */
function counts(findings: readonly Finding[]): string {
  const s = summarize(groupFindings(findings).map((g) => g.members.find((m) => !m.accepted && m.status !== "fixed") ?? g.finding));
  return `${s.byKind.overflow + s.byKind.bleed} issues · ${s.byKind.flag} flags · ${s.byKind.empty} empty · ${s.byKind.note} open notes${s.byKind.unsettled ? ` · ${s.byKind.unsettled} read before settled` : ""}`;
}

const filesLine = (files: ClaudeContext["files"]) => (files ? [`Files: src/widgets/${files.folder}/: ${files.files.join(", ")}`] : []);

/** The page as it is, as text for Claude: the context, the counts, each finding, the address and the widget's files. */
export function claudeText(c: ClaudeContext): string {
  const frames = new Map(c.frames.map((f) => [f.key, f]));
  const labels = frameLabels(c.frames);
  return [
    `Widget QA · ${c.scope} · ${CANVAS[c.canvas]} (${setup(c)})`,
    counts(c.findings),
    ...groupFindings(c.findings).map((g) => findingLine(g, frames, labels)),
    `Open: ${c.href}`,
    ...filesLine(c.files),
  ].join("\n");
}

/** Everything the page holds (a Check all's results and the notes), for Copy all. */
export interface ClaudeAllContext extends Pick<ClaudeContext, "panel" | "look" | "data"> {
  /** Every frame the findings are on: the checked ones and those shown. */
  frames: readonly Frame[];
  findings: readonly Finding[];
  /** The address that opens a widget's Sizes. */
  href: (widget: string) => string;
  files: (widget: string) => ClaudeContext["files"];
}

/** Every finding the page holds as text for Claude: the totals, then a section per widget with findings, each with its address and files. */
export function claudeAllText(c: ClaudeAllContext): string {
  const byWidget = new Map<string, Finding[]>();
  for (const f of c.findings) byWidget.set(f.widget, [...(byWidget.get(f.widget) ?? []), f]);
  const frames = new Map(c.frames.map((f) => [f.key, f]));
  const sections = [...byWidget].map(([widget, found]) => {
    const labels = frameLabels(c.frames.filter((f) => f.widget === widget));
    return [`## ${widget} · ${counts(found)}`, ...groupFindings(found).map((g) => findingLine(g, frames, labels)), `Open: ${c.href(widget)}`, ...filesLine(c.files(widget))].join("\n");
  });
  return [`Widget QA · all checked widgets (${setup(c)})\n${counts(c.findings)} · ${byWidget.size} widgets with findings`, ...sections].join("\n\n");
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
  /** Sizes: the old fixed list. */
  classic?: boolean;
  /** Free: the frame's px. */
  free?: readonly [number, number];
}

/** What Send to Claude says for a canvas with no repro command (`tools/qa/report.mjs` draws widgets and screens, not the app's surfaces). */
export const NO_REPRO = "none: the app's surfaces are only on the page (open its Surfaces canvas)";

/** Where the repro command writes its PNGs. */
export const SHOTS_DIR = ".qa-shots";

/**
 * The command that reports on what the page shows and writes a PNG of each flagged frame (`tools/qa/report.mjs`, run in the repo): the
 * same frames on the same Panel (`--panel`), a widget's Sizes, a screen's page or a free frame.
 */
export function reproCommand(s: ReproState): string | undefined {
  if (s.canvas === "surfaces") return undefined;
  const look = s.look ? ` --look ${s.variant ? `${s.look}/${s.variant}` : s.look}` : "";
  const data = s.data === "fixtures" ? "" : ` --data ${s.data}`;
  const panel = `--panel ${formatPanel(s.panel)}`;
  const what =
    s.canvas === "screen"
      ? `--screen ${s.layout || "my-default"} --page ${s.page} ${panel}`
      : s.canvas === "free" && s.free
        ? `--focus ${s.widget} --free ${Math.round(s.free[0])}x${Math.round(s.free[1])} ${panel} --frame free`
        : `--module ${s.widget}${s.spans.length ? ` --spans ${s.spans.map(([c, r]) => `${c}x${r}`).join(",")}` : s.classic ? " --classic" : ""} ${panel}`;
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

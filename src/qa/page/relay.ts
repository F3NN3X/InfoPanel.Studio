import { summarize, SURFACES_ID, type Finding, type FindingKind, type Frame, type QaUrl, type Summary } from "@/qa/engine";
import type { Capture } from "@/qa/capture";
import { toBase64 } from "@/qa/capture/caps";
import { NO_CAPTURE } from "@/qa/capture/host";
import type { Overlay } from "@/qa/capture/overlay";
import { deadlineOf, shotKeys, shotsOf, type Shot } from "@/qa/capture/shots";
import type { QaSet } from "./api";
import type { Command } from "./channel";
import type { Reloaded } from "./watch";

/** What a relayed command does to the page: the page's own state, store and engine, no checks of its own. */
export interface RelayPage {
  url(): QaUrl;
  /** Moves the page as a control would; resolves with its state once it has drawn. A change of data reloads the page: `after` does it. */
  open(change: QaSet): Promise<{ state: unknown; after?: () => void }>;
  /** Waits for the frames shown to settle and be checked, under the server's wait; their counts. */
  checkVisible(): Promise<Summary>;
  /**
   * Starts Check all in the background (or finds it running) and answers at once with its progress, no counts (the live strip would read
   * them as its end): `qa_findings` tells its progress and counts.
   */
  startCheckAll(): Omit<CheckAllState, "summary"> & { started: boolean };
  /** The findings of what is shown (with `looks`, the four looks reads of the frames as drawn now), the Copy for agent text, the state they are of, and Check all's progress and counts. */
  findings(opts?: { looks?: boolean }): { state: unknown; findings: readonly Finding[]; text: string; all: CheckAllState };
  /** The repro command for what is shown and each frame with its px. */
  shot(): { command: string | undefined; frames: readonly { key: string; label: string; px: string }[] };
  /** Dev: what the last hot reload of a shown widget's files changed on its frames (watch mode, `changedSinceReload`). */
  reloaded?(): Reloaded | undefined;
  /** The frames drawn now (src/qa/capture: a shot's and a proof's frames). */
  frames?(): readonly Frame[];
  /** A frame as a PNG (`captureFrame`, within `timeoutMs`), or why there is none. */
  capture?(frameKey: string, timeoutMs?: number): Promise<Capture>;
  /**
   * The desktop app's QA window only: a frame as a tab of the app shows it (`qa_capture`, ips-server qa_channel.rs `capture_in_window`):
   * this page moved to the tab's address, the frame's tweaks drawn on it, captured, and the tweaks taken off again.
   */
  captureAs?(ask: CaptureAsk): Promise<Capture>;
}

/** A tab's ask for a picture in the QA window: its address, the frame, the frame's tweaks (src/qa/capture/overlay.ts) and the time it has. */
export interface CaptureAsk {
  frameKey: string;
  search: string;
  tweaks?: Overlay;
  timeoutMs?: number;
}

/** Check all's run: idle (none yet), starting (waiting for the Panel and the Look), running, done (every frame has a result), cancelled. */
export type CheckAllRun = "idle" | "starting" | "running" | "done" | "cancelled";

/** A Check all run and the scope it checked (`checkScope`); "" while it waits to start. */
export interface CheckAllRunIn {
  state: CheckAllRun;
  total: number;
  scope: string;
}

/** What Check all checks: the checks' scope (Panel, Look, data, theme check), the spans, and the widgets listed. */
export const checkScope = (scopeKey: string, spans: readonly [number, number][] | "classic", widgets: readonly string[]): string =>
  `${scopeKey}#${spans === "classic" ? spans : spans.map(([c, r]) => `${c}x${r}`).join(",")}#${widgets.join(",")}`;

/**
 * A run as it reads in the page's scope now: one that ran on another scope (the Panel, Look, data, spans or widget list changed since)
 * reads idle, so a finished run is never taken as this scope's.
 */
export function runInScope(run: CheckAllRunIn, scope: string): CheckAllRunIn {
  return run.state !== "starting" && run.state !== "idle" && run.scope !== scope ? { state: "idle", total: 0, scope } : run;
}

/** Check all as the agent reads it: its run, whether it is under way, how far, and the counts of everything the page holds. */
export interface CheckAllState {
  state: CheckAllRun;
  running: boolean;
  done: number;
  total: number;
  summary: Summary;
}

/** The most findings `qa_findings` lists (its text says every one): a screen's list stays readable. */
export const FINDINGS_LISTED = 200;

/** A command's answer, and what the page does once it is posted. */
export interface Dispatched {
  result: unknown;
  after?: () => void;
}

/**
 * `qa_open`'s arguments as a change of the page: a widget opens its Sizes (or the canvas asked for), a layout its Screen at a page; a Look
 * may name its variant (`tui/dark`). The server has checked each argument's type.
 */
export function openChange(args: Readonly<Record<string, unknown>>, url: QaUrl): QaSet {
  const text = (k: string) => (typeof args[k] === "string" ? (args[k] as string) : undefined);
  const canvas = text("canvas") as QaUrl["canvas"] | undefined;
  const change: QaSet = {};
  const widget = text("widget");
  const layout = text("layout");
  if (widget) Object.assign(change, { w: widget, canvas: canvas ?? (widget === SURFACES_ID ? "surfaces" : url.canvas === "screen" || url.canvas === "surfaces" ? "sizes" : url.canvas) });
  else if (layout) Object.assign(change, { canvas: "screen", layout, page: typeof args.page === "number" ? args.page : 1 });
  else if (canvas) change.canvas = canvas;
  const panel = text("panel");
  if (panel) change.panel = panel;
  const look = text("look");
  if (look !== undefined) {
    const [id, variant = ""] = look.split("/");
    Object.assign(change, { look: id, variant });
  }
  const data = text("data") as QaUrl["data"] | undefined;
  if (data) change.data = data;
  return change;
}

const LOOK_KINDS: readonly FindingKind[] = ["truncated", "tiny", "wasted", "stacked"];

/** Keeps the state of the frames shown before a fix, for a proposal's proof to compare with (src/qa/capture/proof.ts). */
async function remember(page: RelayPage): Promise<void> {
  if (!page.frames) return;
  const { rememberShown } = await import("@/qa/capture/proof");
  rememberShown(page.frames(), page.findings().findings);
}

/**
 * Runs a relayed command on the page: each tool to its page action. A tool the page does not know throws. A capture's frames are taken
 * until the command's deadline (`expiresAt`), then answered with those taken and why the rest were left out.
 */
export async function dispatch(command: Pick<Command, "tool" | "args" | "expiresAt">, page: RelayPage, now: () => number = Date.now): Promise<Dispatched> {
  const { tool, args } = command;
  const until = deadlineOf(command.expiresAt);
  if (tool === "qa_open") {
    const { state, after } = await page.open(openChange(args, page.url()));
    return { result: state, after };
  }
  if (tool === "qa_check") {
    if (args.scope === "all") return { result: { scope: "all", ...page.startCheckAll() } };
    return { result: { scope: "visible", summary: await page.checkVisible() } };
  }
  if (tool === "qa_findings") {
    await remember(page);
    const kinds = Array.isArray(args.kinds) ? (args.kinds as FindingKind[]) : undefined;
    // the looks reads are not part of the checks: they run only when a looks kind is asked for
    const { state, findings, text, all } = page.findings(kinds?.some((k) => LOOK_KINDS.includes(k)) ? { looks: true } : undefined);
    const shown = kinds ? findings.filter((f) => kinds.includes(f.kind)) : findings;
    const more = shown.length - FINDINGS_LISTED;
    const changedSinceReload = page.reloaded?.();
    return { result: { state, summary: summarize(shown), findings: shown.slice(0, FINDINGS_LISTED), ...(more > 0 ? { more } : {}), text, all, ...(changedSinceReload ? { changedSinceReload } : {}) } };
  }
  if (tool === "qa_shot") {
    await remember(page);
    const { command: repro, frames } = page.shot();
    const keys = shotKeys(args.frames, page.findings().findings, page.frames?.() ?? frames);
    const shots: Shot[] = page.capture ? await shotsOf(keys, page.capture, until, now) : keys.map((frameKey) => ({ frameKey, none: NO_CAPTURE }));
    const note = shots.some((s) => s.png)
      ? `Each frame as this page drew it (its path says how). ${repro ? "The command writes the same frames as PNGs in the repo." : "The app's surfaces have no repro command."}`
      : page.capture
        ? `No picture: ${shots.map((s) => s.none).filter(Boolean).join("; ")}.`
        : repro
        ? "No picture: the page cannot capture itself here. Run the command in the repo; it writes a PNG of each flagged frame."
        : "No picture: the page cannot capture itself here, and the app's surfaces have no repro command.";
    return { result: { ...(repro ? { command: repro } : {}), frames, note, shots } };
  }
  if (tool === "qa_proof") {
    const { frames, capture } = page;
    if (!frames || !capture) throw new Error("this page gives no proof");
    const { proofOf } = await import("@/qa/capture/proof");
    return { result: await proofOf({ widget: String(args.widget), span: String(args.span) }, { frames: () => frames(), findings: () => page.findings(), capture: (k, ms) => capture(k, ms), until, now }) };
  }
  if (tool === "qa_capture") {
    if (!page.captureAs) throw new Error("this page takes no picture for another: only Widget QA's window does");
    const shot = await page.captureAs(args as unknown as CaptureAsk);
    if (!shot.ok) throw new Error(shot.why);
    return { result: { png: toBase64(shot.png), width: shot.width, height: shot.height, dpr: shot.dpr, path: shot.path } };
  }
  throw new Error(`the page has no tool ${tool}`);
}

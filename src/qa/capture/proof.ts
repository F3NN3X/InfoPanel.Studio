import { noteFrameOf, type Frame } from "@/qa/engine";
import { frameBox } from "@/qa/page/tools";
import { diffSnapshots, qaSnapshot, type QaSnapshot, type TripDiff } from "@/qa/look/round-trip";
import type { StoredImage } from "./caps";
import { putFitted } from "./images";
import type { Capture } from "./index";
import { captureBudget, TIME_UP } from "./shots";

/**
 * `qa_resolve`'s proof (4.6), which the page gives when the agent's proposal arrives: an after image of each frame the note is on, and what
 * changed since the note: each named part's box, font and colour, the findings gone and new, and the frames' computed colours
 * (`qaSnapshot` / `diffSnapshots`, the round trip's). "Since the note" is the first time this page read those frames in this session
 * (`rememberShown`, on each of the agent's reads: a fix comes after them); sessionStorage keeps it across the reload a build makes.
 */

/** A part of a frame as the proof reads it: its box in the frame, its font and its colour. */
export interface PartState {
  box: string;
  font: string;
  colour: string;
}

/** A frame as the proof reads it: its findings' ids, its named parts, and its computed colours. */
export interface FrameState {
  frameKey: string;
  findings: string[];
  parts: Record<string, PartState>;
  colours: QaSnapshot["colours"];
}

export interface ProofDiff {
  /** One line: "1 finding gone · value: font 14px 400 → 18px 400 · no new findings". */
  summary: string;
  gone: string[];
  added: string[];
  /** `<frame> <part>: <what> <before> → <after>`. */
  changes: string[];
  colours: TripDiff["colours"];
  /** The frames with no state from before the fix (not read before it). */
  unread?: string[];
}

export interface ProofFrame {
  frameKey: string;
  hash?: string;
  width?: number;
  height?: number;
  dpr?: number;
  path?: string;
  /** The stored image's width over the capture's, when it was scaled down to the caps. */
  scale?: number;
  none?: string;
}

export interface Proof {
  frames: ProofFrame[];
  diff: ProofDiff;
}

/** The most frames a proof covers, and changes it lists. */
const PROOF_FRAMES = 8;
const CHANGES_LISTED = 40;
const STORE_KEY = "qa-proof-before:";

/** The frames drawn that a note on `widget` at `key` is on: a span's, a view's (`view:gauge`), or (`*`) every one of the widget; `2x1~2` is on `2x1`. */
export function noteFrames(frames: readonly Frame[], widget: string, key: string, viewOf: (key: string) => string | undefined = () => undefined): Frame[] {
  const span = noteFrameOf(key);
  const mine = frames.filter((f) => f.widget === widget);
  if (span === "*") return mine.slice(0, PROOF_FRAMES);
  if (span.startsWith("view:")) return mine.filter((f) => viewOf(f.key) === span.slice(5)).slice(0, PROOF_FRAMES);
  return mine.filter((f) => `${f.span.cols}x${f.span.rows}` === span).slice(0, PROOF_FRAMES);
}

/** The view a frame's card draws now (`data-wp-view`). */
export const viewOf = (key: string): string | undefined => frameBox(key)?.querySelector("[data-wp-tier]")?.getAttribute("data-wp-view") ?? undefined;

const round = (n: number) => Math.round(n * 10) / 10;

/** A named part as read off a box: its state, and its box in px from the frame's top left (`[x, y, w, h]`), for what draws over it. */
export interface PartRead {
  name: string;
  state: PartState;
  rect: [number, number, number, number];
}

/**
 * The named parts (`data-part`) of a frame's box, each with its box, font and colour; a name that repeats is numbered (`value#2`). Read in the
 * box's own window, so a box in another document of this origin (a Compare column's iframe) reads as it is drawn there.
 */
export function readParts(box: HTMLElement): PartRead[] {
  const at = box.getBoundingClientRect();
  const view = box.ownerDocument.defaultView ?? window;
  const seen = new Set<string>();
  const out: PartRead[] = [];
  for (const el of box.querySelectorAll<HTMLElement>("[data-part]")) {
    const base = el.getAttribute("data-part") ?? "";
    let name = base;
    for (let n = 2; seen.has(name); n++) name = `${base}#${n}`;
    seen.add(name);
    const r = el.getBoundingClientRect();
    const s = view.getComputedStyle(el);
    out.push({ name, rect: [round(r.left - at.left), round(r.top - at.top), round(r.width), round(r.height)], state: { box: `${round(r.width)}x${round(r.height)} at ${round(r.left - at.left)},${round(r.top - at.top)}`, font: `${s.fontSize} ${s.fontWeight} ${s.fontFamily.split(",")[0].trim()}`, colour: s.color } });
  }
  return out;
}

/** The frame `frameKey` as drawn now, with `findings` (its findings' ids); not drawn: `undefined`. */
export function frameState(frameKey: string, findings: readonly string[]): FrameState | undefined {
  const box = frameBox(frameKey);
  if (!box) return undefined;
  const parts: Record<string, PartState> = {};
  for (const p of readParts(box)) parts[p.name] = p.state;
  const colours = Object.fromEntries(Object.entries(qaSnapshot().colours).filter(([k]) => k.startsWith(`${frameKey}|`)));
  return { frameKey, findings: [...findings].sort(), parts, colours };
}

/** What changed from `before` to `after`, frame by frame (a frame with no `before` is named in `unread`). */
export function diffStates(before: readonly (FrameState | undefined)[], after: readonly FrameState[]): ProofDiff {
  const gone: string[] = [];
  const added: string[] = [];
  const changes: string[] = [];
  const unread: string[] = [];
  const was: QaSnapshot = { colours: {}, vars: {}, sheets: [], attrs: {} };
  const now: QaSnapshot = { colours: {}, vars: {}, sheets: [], attrs: {} };
  after.forEach((a, i) => {
    const b = before[i];
    if (!b) return void unread.push(a.frameKey);
    gone.push(...b.findings.filter((f) => !a.findings.includes(f)));
    added.push(...a.findings.filter((f) => !b.findings.includes(f)));
    for (const name of new Set([...Object.keys(b.parts), ...Object.keys(a.parts)])) {
      const [p, q] = [b.parts[name], a.parts[name]];
      if (!p || !q) changes.push(`${a.frameKey} ${name}: ${p ? "gone" : "new"}`);
      else for (const k of ["font", "box", "colour"] as const) if (p[k] !== q[k]) changes.push(`${a.frameKey} ${name}: ${k} ${p[k]} → ${q[k]}`);
    }
    Object.assign(was.colours, b.colours);
    Object.assign(now.colours, a.colours);
  });
  const parts = changes.slice(0, 3).map((c) => c.replace(/^\S+ /, ""));
  const summary = [
    ...(gone.length ? [`${gone.length} finding${gone.length === 1 ? "" : "s"} gone`] : []),
    ...parts,
    ...(changes.length > 3 ? [`${changes.length - 3} more changes`] : []),
    added.length ? `${added.length} new finding${added.length === 1 ? "" : "s"}` : "no new findings",
    ...(unread.length ? [`${unread.length} frame${unread.length === 1 ? "" : "s"} not read before the fix`] : []),
  ].join(" · ");
  return { summary, gone, added, changes: changes.slice(0, CHANGES_LISTED), colours: diffSnapshots(was, now).colours, ...(unread.length ? { unread } : {}) };
}

/** The state kept from before the fix of each frame, if this session read it. */
export function beforeOf(frameKey: string, store: Pick<Storage, "getItem"> = sessionStorage): FrameState | undefined {
  try {
    const text = store.getItem(`${STORE_KEY}${frameKey}`);
    return text ? (JSON.parse(text) as FrameState) : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps the state of each frame shown that has none kept yet: the "before" a later proof compares with. */
export function rememberShown(frames: readonly Frame[], findings: readonly { id: string; frameKey?: string }[], store: Pick<Storage, "getItem" | "setItem"> = sessionStorage): void {
  for (const f of frames.slice(0, 24)) {
    if (beforeOf(f.key, store)) continue;
    const state = frameState(
      f.key,
      findings.filter((x) => x.frameKey === f.key).map((x) => x.id)
    );
    try {
      if (state) store.setItem(`${STORE_KEY}${f.key}`, JSON.stringify(state));
    } catch {
      // storage full: this frame's proof will say it was not read before
    }
  }
}

/** What the proof needs of the page. */
export interface ProofPage {
  frames(): readonly Frame[];
  findings(): { findings: readonly { id: string; frameKey?: string }[] };
  capture(frameKey: string, timeoutMs?: number): Promise<Capture>;
  put?: (png: Uint8Array) => Promise<StoredImage & { scale?: number }>;
  /** When the proof must be given by (ms on `now`): frames it has no time for are left out, each saying so. */
  until?: number;
  now?: () => number;
}

/**
 * The proof for a proposal on `widget`'s note at `span`: each frame's after image (kept in the image store, scaled down to its caps if a
 * capture is over them) and the diff. Frames past the deadline have no image and say so; the diff is still given.
 */
export async function proofOf(key: { widget: string; span: string }, page: ProofPage): Promise<Proof> {
  const frames = noteFrames(page.frames(), key.widget, key.span, viewOf);
  if (!frames.length) throw new Error(`${key.widget} ${key.span}: no frame of the note is drawn; open the widget (qa_open) first`);
  const findings = page.findings().findings;
  const put = page.put ?? putFitted;
  const shots: ProofFrame[] = [];
  for (const f of frames) {
    const budget = captureBudget(page.until, page.now);
    if (budget === undefined) {
      shots.push({ frameKey: f.key, none: TIME_UP });
      continue;
    }
    const shot = await page.capture(f.key, budget);
    if (!shot.ok) {
      shots.push({ frameKey: f.key, none: shot.why });
      continue;
    }
    try {
      const stored = await put(shot.png);
      shots.push({ frameKey: f.key, hash: stored.hash, width: shot.width, height: shot.height, dpr: shot.dpr, path: shot.path, ...(stored.scale !== undefined && stored.scale < 1 ? { scale: Math.round(stored.scale * 1000) / 1000 } : {}) });
    } catch (e) {
      shots.push({ frameKey: f.key, none: `the image was not kept: ${(e as Error).message}` });
    }
  }
  const after = frames.flatMap((f) => frameState(f.key, findings.filter((x) => x.frameKey === f.key).map((x) => x.id)) ?? []);
  return { frames: shots, diff: diffStates(after.map((a) => beforeOf(a.frameKey)), after) };
}

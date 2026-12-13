/**
 * Findings: what every check found and what the owner noted, as one typed list. A finding's `id` is a hash of its kind, its frame's
 * key and what it is about (an element's path, a flag's property, a note's key), never of a measure that moves between runs, so the
 * same finding keeps its id from one run to the next and a list can say what was fixed.
 */
import type { Flag } from "./adoption";
import type { Frame } from "./frames";
import { isAcceptKey, noteAt, noteFrameOf, noteStatus, noteText, noteExtras, type NotesFile, type NoteTweak } from "./notes-file";
import type { LookRead } from "./looks";
import { stablePath, type Edge, type Issue } from "./probe";

/**
 * `unsettled`: a frame read before it settled (`unsettledFindings`); info only, neither an issue nor a theme flag. `truncated`, `tiny`,
 * `wasted` and `stacked`: the four reads of how a frame looks (`looks.ts`), warnings, computed only when asked.
 */
export type FindingKind = "overflow" | "flag" | "bleed" | "empty" | "note" | "unsettled" | "truncated" | "tiny" | "wasted" | "stacked";
export const FINDING_KINDS: readonly FindingKind[] = ["overflow", "flag", "bleed", "empty", "note", "unsettled", "truncated", "tiny", "wasted", "stacked"];
export type Severity = "error" | "warn" | "info";
export const SEVERITIES: readonly Severity[] = ["error", "warn", "info"];

export interface Finding {
  id: string;
  kind: FindingKind;
  severity: Severity;
  widget: string;
  /** The frame it is in (`Frame.key`); a widget's own note: `<widget>@*`. */
  frameKey: string;
  title: string;
  detail?: string;
  /** What it is about, to find it by eye: an element's short path, a flag's element, a note's key. */
  evidence?: string;
  /** An overflow's or bleed's element by part (`header.value`; unnamed: its nearest named ancestor and tag, `header > span`), the readable name the DOM path in `evidence` backs up. */
  part?: string;
  /** The element has no `data-part` of its own: `part` is its nearest named ancestor and its tag. */
  unnamed?: boolean;
  /** Marked Accepted ("known, fine here"): an `accept:` entry of its widget's notes stands for it as it is now (`withAccepted`); it does not count toward red. */
  accepted?: boolean;
  /** An accepted finding's reason; unset: none was given. */
  reason?: string;
  /** A note's where it was seen (`MyDefault 1920x550 p1 · 311x87 px`). */
  at?: string;
  /** A note's; unset: open. */
  status?: "open" | "fixed";
  /** A tweak note's changes and its before and after images (V5). */
  tweak?: NoteTweak;
  /** An overflow's or bleed's sub-kind (`Issue.kind`: exceeds, overlaps, clipped, bleeds): what its title says in words. */
  issue?: Issue["kind"];
  /** A flag's sub-kind (`Flag.kind`: colour, font, frame, contrast). */
  flag?: Flag["kind"];
  /** The sides an overflow crosses (`Issue.edges`); unset for an overlap or a bleed. */
  edges?: Edge[];
  /** How far an overflow crosses each of `edges`, in px (`Issue.amounts`). */
  amounts?: Partial<Record<Edge, number>>;
  /** An overflow's or bleed's amount in px (`Issue.dx`, `dy`); an overlap's `dx` is its area in whole px² and its `dy` 0. */
  dx?: number;
  dy?: number;
  /** An overflow's, bleed's or flag's element as it was read when its frame was checked; only `__qa2.findings({ detail: true })` gives it. */
  element?: FindingElement;
}

/** Where a finding's element is and what it says. */
export interface FindingElement {
  /** Its box in px from the frame box's top left, `[x, y, w, h]`; an overlap's second element's after it. */
  rects: [number, number, number, number][];
  /** Its text, whitespace collapsed, at most 120 characters. */
  text: string;
  /** The view its card draws (`data-wp-view`); unset: the card names none. */
  view?: string;
}

/** A finding without its element: what the page, its list and the agent's channel carry. */
export const plainFinding = ({ element: _, ...f }: Finding): Finding => f;

/** 32-bit FNV-1a, as 8 hex digits. */
function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** A finding's id from its kind, frame and evidence key: `<kind>-<hash>`. The key's element paths leave out their `[part]` names, so naming an element does not change an id. */
export const findingId = (kind: FindingKind, frameKey: string, key: string): string => `${kind}-${fnv1a(`${kind}\n${frameKey}\n${stablePath(key)}`)}`;

type Draft = Omit<Finding, "id"> & { key: string };

/** Drafts as findings, each id unique: a second with the same key (two elements with one short path) takes `~2`, in order. */
function withIds(drafts: readonly Draft[]): Finding[] {
  const seen = new Map<string, number>();
  return drafts.map(({ key, ...f }) => {
    const id = findingId(f.kind, f.frameKey, key);
    const n = (seen.get(id) ?? 0) + 1;
    seen.set(id, n);
    return { id: n > 1 ? `${id}~${n}` : id, ...f };
  });
}

type FrameRef = Pick<Frame, "key" | "widget">;

/** How far an overflow goes past one of its sides: its own amount, else (an issue without them) a left or right one by `dx`, a top or bottom one by `dy`. */
const amountAt = (e: Edge, i: Pick<Issue, "dx" | "dy" | "amounts">) => i.amounts?.[e] ?? (e === "left" || e === "right" ? i.dx : i.dy);

const ISSUE_TITLE: Record<Issue["kind"], (i: Issue) => string> = {
  exceeds: (i) => (i.edges?.length ? i.edges.map((e) => `${amountAt(e, i)} px past the ${e} edge`).join(", ") : `${i.dx}×${i.dy} px past the zone`),
  overlaps: (i) => `Text overlaps text (${Math.round(i.dx)} px²)`,
  clipped: (i) => (i.edges?.length ? i.edges.map((e, n) => `${amountAt(e, i)} px ${n ? "" : "cut off "}at the ${e}`).join(", ") : `${i.dx}×${i.dy} px cut off`),
  bleeds: (i) => `Bleeds ${i.selector.split(" · ")[0]} by ${i.dx}×${i.dy} px`,
};

/** An element read with a finding (`elements[i]` is the `i`th issue's or flag's), if any. */
const withElement = (elements: readonly (FindingElement | undefined)[] | undefined, i: number) => (elements?.[i] ? { element: elements[i] } : {});

/** A frame's probe issues as findings: `bleeds` as bleeds (a screen zone's, `overlap.ts`), the rest as overflow. All errors. */
export function issueFindings(frame: FrameRef, issues: readonly Issue[], elements?: readonly (FindingElement | undefined)[]): Finding[] {
  return withIds(
    issues.map((i, n): Draft => ({ kind: i.kind === "bleeds" ? "bleed" : "overflow", severity: "error", widget: frame.widget, frameKey: frame.key, title: ISSUE_TITLE[i.kind](i), issue: i.kind, ...(i.edges ? { edges: i.edges } : {}), ...(i.amounts && Object.keys(i.amounts).length ? { amounts: i.amounts } : {}), dx: i.kind === "overlaps" ? Math.round(i.dx) : i.dx, dy: i.dy, evidence: i.selector, ...(i.part ? { part: i.part } : {}), ...(i.unnamed ? { unnamed: true } : {}), ...withElement(elements, n), key: `${i.kind}|${i.selector}` }))
  );
}

/** A frame's bleeds (`zoneBleeds`' issues) as findings. */
export function bleedFindings(frame: FrameRef, bleeds: readonly Issue[], elements?: readonly (FindingElement | undefined)[]): Finding[] {
  const kept = bleeds.flatMap((i, n) => (i.kind === "bleeds" ? [{ i, element: elements?.[n] }] : []));
  return issueFindings(frame, kept.map((k) => k.i), kept.map((k) => k.element));
}

const FLAG_TITLE: Record<Flag["kind"], string> = { colour: "Colour not the Look's", font: "Font not the Look's", frame: "Pack decoration on chrome", contrast: "Text does not read on its ground" };

/** A frame's theme flags (`adoption.ts`) as warnings. A contrast flag's key leaves out its ratio, which moves with the colours. */
export function flagFindings(frame: FrameRef, flags: readonly Flag[], elements?: readonly (FindingElement | undefined)[]): Finding[] {
  return withIds(
    flags.map((f, n): Draft => ({
      kind: "flag",
      severity: "warn",
      widget: frame.widget,
      frameKey: frame.key,
      title: FLAG_TITLE[f.kind],
      flag: f.kind,
      detail: `${f.prop} ${f.value}`,
      evidence: f.at,
      ...withElement(elements, n),
      key: f.kind === "contrast" ? `${f.kind}|${f.at}|${f.prop}` : `${f.kind}|${f.at}|${f.prop}|${f.value}`,
    }))
  );
}

/** A frame's looks reads (`readLooks`, `looks.ts`) as warnings. */
export function lookFindings(frame: FrameRef, reads: readonly LookRead[]): Finding[] {
  return withIds(reads.map(({ key, ...r }): Draft => ({ ...r, severity: "warn", widget: frame.widget, frameKey: frame.key, key })));
}

/** A frame's empty state (`emptyState`) as a finding: the frame draws no content, which on fixtures is the demo data's gap. */
export function emptyFindings(frame: FrameRef, empty: string | undefined): Finding[] {
  return empty ? withIds([{ kind: "empty", severity: "info", widget: frame.widget, frameKey: frame.key, title: "Draws an empty state", detail: empty, key: "empty" }]) : [];
}

/**
 * A frame read before it settled (`runner.ts`: a face still loading or a pack's motion still running past its cap) as an info finding of
 * its own kind: what its checks found may be a fallback face's metrics or a frame mid-motion, not what the kiosk draws at rest.
 */
export function unsettledFindings(frame: FrameRef, waits: readonly string[]): Finding[] {
  return waits.length ? withIds([{ kind: "unsettled", severity: "info", widget: frame.widget, frameKey: frame.key, title: "Read before it settled", detail: waits.join("; "), key: "unsettled" }]) : [];
}

/** The key a note on a frame is filed under: its span (`2x1`), or for a surface its own (`view:surface-<id>`, as a surface has no span of its own). */
export const noteKeyOf = (f: Pick<Frame, "span" | "surface">): string => (f.surface ? `view:surface-${f.surface}` : `${f.span.cols}x${f.span.rows}`);

/**
 * The owner's notes (`notes.json`) as findings, one per note (several on a frame: `2x1`, `2x1~2`, each its own, `evidence` its key). A
 * span key (`2x1`) is one finding on each of `frames` of that widget at that span (a
 * size, a zone, a free frame); `*` is the widget's own (`<widget>@*`); a key no frame has (a view, a size not planned) stands on its
 * own frame key (`<widget>@<key>`). Each keeps its `at` and its status.
 */
export function noteFindings(notes: Readonly<NotesFile>, frames: readonly Pick<Frame, "key" | "widget" | "span" | "surface">[]): Finding[] {
  return withIds(
    Object.entries(notes).flatMap(([widget, byKey]) =>
      Object.entries(byKey).filter(([key]) => !isAcceptKey(key)).flatMap(([key, note]) => {
        // a second note on a frame (`2x1~2`) is on that frame too
        const frame = noteFrameOf(key);
        const on = frame === "*" ? [] : frames.filter((f) => f.widget === widget && noteKeyOf(f) === frame).map((f) => f.key);
        const at = noteAt(note);
        const { tweak } = noteExtras(note);
        return (on.length ? on : [`${widget}@${frame}`]).map(
          (frameKey): Draft => ({ kind: "note", severity: "info", widget, frameKey, title: noteText(note), evidence: key, ...(at ? { at } : {}), status: noteStatus(note), ...(tweak ? { tweak } : {}), key })
        );
      })
    )
  );
}

export interface Summary {
  total: number;
  /** Notes set to fixed: done, waiting for the owner; not counted below. */
  fixed: number;
  /** Findings marked Accepted: known and fine here; not counted below. */
  accepted: number;
  byKind: Record<FindingKind, number>;
  bySeverity: Record<Severity, number>;
}

/** Counts by kind and by severity of what is still open. */
export function summarize(findings: readonly Finding[]): Summary {
  const accepted = findings.filter((f) => f.accepted && f.status !== "fixed");
  const open = findings.filter((f) => f.status !== "fixed" && !f.accepted);
  const count = <K extends string>(keys: readonly K[], of: (f: Finding) => K) => Object.fromEntries(keys.map((k) => [k, open.filter((f) => of(f) === k).length])) as Record<K, number>;
  return { total: findings.length, fixed: findings.filter((f) => f.status === "fixed").length, accepted: accepted.length, byKind: count(FINDING_KINDS, (f) => f.kind), bySeverity: count(SEVERITIES, (f) => f.severity) };
}

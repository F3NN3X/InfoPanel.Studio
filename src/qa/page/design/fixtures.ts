/**
 * Gate 1 design fixtures: the data the target states are drawn with, until the V1 engine (grouped findings, part names, Accepted),
 * V3 (pick, markup) and V4 (capture, proof) give the page the real thing. Everything here is FIXTURE. The component props they feed
 * (`FindingGroup`, `StatusCounts`, `TweakChange`, `Proof`) are the shapes those tracks fill in.
 */
import type { FindingKind, Severity } from "@/qa/engine";
import type { StatusCounts } from "../filters";
import { TWEAK_PROPERTIES, type TweakChange, type TweakProperty } from "@/qa/engine/notes-file";
import { tweakDiff } from "../tweak-note";

/** The element a finding is about, as 3.2 names it. */
export interface PartRef {
  /** `CodingAgents › header.value`; an unnamed element: the nearest named ancestor plus its tag. */
  name: string;
  /** The DOM path, secondary and copyable. */
  domPath: string;
  /** False: the element has no part, so `name` is its nearest named ancestor and a tag. */
  named: boolean;
}

export interface GroupFrame {
  key: string;
  label: string;
  /** This size is Accepted though the cause is not at every size. */
  accepted?: boolean;
}

/** Findings of one kind on one element at one edge, across sizes: one card. */
export interface FindingGroup {
  id: string;
  widget: string;
  severity: Severity;
  /** The members' kind, for the chip it is under; unset (the fixtures): by its severity. */
  kind?: FindingKind;
  /** "Value cut off 9 px at the bottom". */
  title: string;
  /** More of what is wrong, when the finding has it (a flag's property and value). */
  detail?: string;
  part: PartRef;
  frames: readonly GroupFrame[];
  /** Marked Accepted ("known, fine here"), with its reason. */
  accepted?: { reason: string };
  /** FIXTURE: where the element is on its frame (fractions of the frame) and the tag its box wears; the engine's cards have none (they measure the element). */
  evidence?: { x: number; y: number; w: number; h: number; tag: string };
}

/** The widget the design states are drawn on, and its frames at the 1920×550 panel's spans. */
export const DESIGN_WIDGET = "CodingAgents";

/** FIXTURE: what the engine's grouping will give CodingAgents at the panel's spans. */
export const FIXTURE_GROUPS: readonly FindingGroup[] = [
  {
    id: "g-value-bottom",
    widget: DESIGN_WIDGET,
    severity: "error",
    title: "Value cut off 9 px at the bottom",
    part: { name: "CodingAgents › header.value", domPath: "div.relative.flex:nth-child(1) > span.tabular-nums", named: true },
    frames: [
      { key: "CodingAgents@1x2", label: "1x2" },
      { key: "CodingAgents@2x4", label: "2x4" },
      { key: "CodingAgents@3x4", label: "3x4" },
    ],
    evidence: { x: 0.08, y: 0.1, w: 0.52, h: 0.2, tag: "cut 9 px" },
  },
  {
    id: "g-label-right",
    widget: DESIGN_WIDGET,
    severity: "error",
    title: "Label 6 px past the right edge",
    part: { name: "CodingAgents › header.label", domPath: "div.flex > span.truncate", named: true },
    frames: [{ key: "CodingAgents@1x2", label: "1x2" }],
    evidence: { x: 0.08, y: 0.5, w: 0.84, h: 0.12, tag: "over 6 px" },
  },
  {
    id: "g-contrast",
    widget: DESIGN_WIDGET,
    severity: "warn",
    title: "Text 3.1:1 on its background, needs 4.5:1",
    part: { name: "CodingAgents › div (part not named)", domPath: "div.mt-auto > div:nth-child(2)", named: false },
    frames: [
      { key: "CodingAgents@2x4", label: "2x4" },
      { key: "CodingAgents@4x6", label: "4x6" },
    ],
    evidence: { x: 0.08, y: 0.72, w: 0.6, h: 0.14, tag: "flag · contrast 3.1:1" },
  },
  {
    id: "g-unit-right",
    widget: DESIGN_WIDGET,
    severity: "error",
    title: "Unit 2 px past the right edge",
    part: { name: "CodingAgents › header.unit", domPath: "span.text-xs", named: true },
    frames: [{ key: "CodingAgents@1x2", label: "1x2" }],
    accepted: { reason: "Known: the unit is hidden on a one-row strip by design." },
    evidence: { x: 0.7, y: 0.12, w: 0.2, h: 0.1, tag: "over 2 px" },
  },
];

/** FIXTURE: the list's counts for some widgets, over what the page has really checked; the rest read the real checks. */
export const FIXTURE_COUNTS: Readonly<Record<string, StatusCounts>> = {
  CodingAgents: { checked: true, issues: 2, flags: 1, looks: 0, notes: 2, accepted: 1 },
  KpiTiles: { checked: true, issues: 3, flags: 4, looks: 0, notes: 0, accepted: 0 },
  MenuBar: { checked: true, issues: 0, flags: 5, looks: 0, notes: 1, accepted: 0 },
  SystemOverview: { checked: true, issues: 0, flags: 2, looks: 0, notes: 0, accepted: 2 },
  Memory: { checked: true, issues: 0, flags: 0, looks: 0, notes: 1, accepted: 0 },
  ProcessList: { checked: true, issues: 1, flags: 0, looks: 0, notes: 0, accepted: 0 },
  Fans: { checked: true, issues: 0, flags: 0, looks: 0, notes: 0, accepted: 0 },
  Thermals: { checked: true, issues: 0, flags: 0, looks: 0, notes: 0, accepted: 0 },
};

/** FIXTURE: a note's box on its frame, as fractions of the frame so it redraws at any zoom. */
export interface NoteBox {
  frameKey: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export const FIXTURE_NOTE_BOX: NoteBox = { frameKey: "CodingAgents@2x4", x: 0.06, y: 0.12, w: 0.42, h: 0.3 };

// the tweak's types and one-line diff are the page's own (V5): the design states draw them from there
export { TWEAK_PROPERTIES, tweakDiff, type TweakChange, type TweakProperty };

export const FIXTURE_TWEAKS: readonly TweakChange[] = [
  { part: "num", property: "font-size", from: "14 px", to: "18 px" },
  { part: "card", property: "gap", from: "4 px", to: "2 px" },
];

/** FIXTURE: The agent's proposal on a note, as V4's proof will carry it: a diff of the page, and the frames before and after. */
export interface Proof {
  frameKey: string;
  findingsGone: number;
  findingsNew: number;
  changes: readonly TweakChange[];
}

export const FIXTURE_PROOF: Proof = {
  frameKey: "CodingAgents@2x4",
  findingsGone: 1,
  findingsNew: 0,
  changes: [{ part: "num", property: "font-size", from: "14 px", to: "18 px" }],
};

/** "1 finding gone · num: font-size 14 → 18 px · no new findings". */
export function proofLine(p: Proof): string {
  const gone = `${p.findingsGone} ${p.findingsGone === 1 ? "finding" : "findings"} gone`;
  const fresh = p.findingsNew === 0 ? "no new findings" : `${p.findingsNew} new ${p.findingsNew === 1 ? "finding" : "findings"}`;
  return [gone, ...(p.changes.length ? [tweakDiff(p.changes)] : []), fresh].join(" · ");
}

/** FIXTURE: the note the proof sits on. */
export const FIXTURE_PROPOSAL_NOTE = { key: "2x4", text: "Make the percentage bigger: it reads small in the 2x4 card.", at: "MyDefault 1920x550 · 315×170 px" } as const;

/** FIXTURE: the Look's tokens a tweak's colour may use (never a free colour). */
export const FIXTURE_TOKENS: readonly { id: string; name: string }[] = [
  { id: "foreground", name: "Text" },
  { id: "muted-foreground", name: "Muted text" },
  { id: "primary", name: "Accent" },
  { id: "destructive", name: "Danger" },
];

/** The sizes the page's Sizes canvas draws for the 156×42 panel, from the cell shape (3.1), and the old fixed list. */
export const FIXTURE_PANEL_SPANS: readonly [number, number][] = [
  [1, 2],
  [2, 4],
  [3, 4],
  [4, 6],
];

/** FIXTURE: how many of Sizes' frames come from the owner's screens. */
export const FIXTURE_SCREEN_SIZES = 2;

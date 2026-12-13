import type { Appearance } from "@/lib/style-resolve";
import type { ModuleSettings } from "@/modules/types";
import { SEVERITIES, type Finding, type Frame, type QaData, type Severity } from "@/qa/engine";
import type { ListStatus } from "./filters";
import type { OnBox } from "./FrameBox";
import type { MarkupView } from "./MarkupOverlay";

/** A list dot's fill: an error red, a warning amber, a note the accent, read before it settled an amber ring, clean green, not checked an empty ring. */
export const STATUS_DOT: Readonly<Record<ListStatus, string>> = {
  error: "bg-ui-danger",
  warn: "bg-ui-warn",
  note: "bg-ui-accent",
  unsettled: "border border-ui-warn",
  ok: "bg-ui-ok",
  unchecked: "border border-ui-control",
};

/**
 * The kiosk's root typography (Tailwind's preflight on `html`, `antialiased` on `body`, `text-foreground` on the kiosk's `main`), on every
 * box a widget or surface is drawn in: the page's chrome wears `font-ui`, which a frame would inherit, and draw in a face the kiosk never does.
 */
export const KIOSK_TYPE = "font-sans text-base font-normal not-italic tracking-normal antialiased text-foreground";

export const SEVERITY_DOT: Readonly<Record<Severity, string>> = { error: "bg-ui-danger", warn: "bg-ui-warn", info: "bg-ui-accent" };

/** The worst severity of what is still open; none: undefined. */
export function worst(findings: readonly Finding[]): Severity | undefined {
  const open = findings.filter((f) => f.status !== "fixed");
  return SEVERITIES.find((s) => open.some((f) => f.severity === s));
}

/** What the floating toolbar under the selected frame does: each is an action the page already has, drawn at the frame. */
export interface FrameActions {
  onNote: () => void;
  /** The frame holds a note: another beside it. */
  onAnother?: () => void;
  onPick: () => void;
  onSend: () => void;
  /** Sizes: this widget at this size under other Looks, in Compare. */
  onCompare?: () => void;
  /** Sizes, Screen and Surfaces: the same widget at this size on Free. */
  onFree?: () => void;
  /** The frame holds an open note: marks it fixed. */
  onFixed?: () => void;
}

/** What the selected finding is about on its frame: the dashed box round its element (`EvidenceMark`). */
export interface Evidence {
  frameKey: string;
  /** The card's id: what the dashed box is called (`data-qa2-evidence`). */
  id: string;
  finding?: Finding;
  /** A design scene's fixture group: its box, as there is no element to measure. */
  fixture?: FixtureEvidence;
}

/** A fixture finding's box on its frame (fractions of the frame) and the tag it wears. */
export interface FixtureEvidence {
  x: number;
  y: number;
  w: number;
  h: number;
  tag: string;
  severity: "error" | "warn" | "info";
}

/** What every canvas draws its frames with and tells its selection to. */
export interface StageView {
  data: QaData;
  /** The screen level the widgets resolve under (a worn Look); unset: none. */
  appearance?: Appearance;
  /** Over every Sizes and Free frame's demo settings (`settings=`, `surface=`). */
  settings: ModuleSettings;
  /** A widget's revision (a package's content on the server); a frame draws and is checked again when it changes. */
  revision: (widget: string) => string;
  onBox: OnBox;
  /** What a frame's checks found, and its notes. */
  found: (frame: Frame) => Finding[];
  /** Whether a frame's checks have run. */
  checked: (frame: Frame) => boolean;
  /** The selected frame's key; "": none. */
  selected: string;
  onSelect: (key: string) => void;
  /** A note's box drawn on a frame, and drawing one (4.2); unset: none. */
  markup?: MarkupView;
  /** A picture is being taken: the page's own marks on and around the frames (pins, outlines, labels, handles) are off. */
  capturing?: boolean;
  /** The toolbar under the selected frame; unset: none. */
  toolbar?: FrameActions;
  /** The selected finding's element, boxed on its frame; unset: none. */
  evidence?: Evidence;
  /** A frame's open note as the canvas shows it (a bubble at the frame), and whether it was sent to the agent and read; unset: no note. */
  bubble?: (frame: Frame) => NoteBubble | undefined;
}

/** What a frame's note bubble says. */
export interface NoteBubble {
  text: string;
  label: string;
  sent: "none" | "sent" | "read";
}

/** A frame's label: its span and its px on the Panel. */
export const frameLabel = (f: { span: { cols: number; rows: number }; px: { w: number; h: number } }): string => `${f.span.cols}x${f.span.rows} · ${Math.round(f.px.w)}×${Math.round(f.px.h)}`;

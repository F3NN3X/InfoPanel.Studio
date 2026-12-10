import type { Appearance } from "@/lib/style-resolve";
import { SEVERITIES, type Finding, type Frame, type QaData, type Severity } from "@/qa/engine";
import type { ListStatus } from "./filters";
import type { OnBox } from "./FrameBox";

/** A list dot's fill: an error red, a warning amber, a note the accent, clean green, not checked an empty ring. */
export const STATUS_DOT: Readonly<Record<ListStatus, string>> = {
  error: "bg-ui-danger",
  warn: "bg-ui-warn",
  note: "bg-ui-accent",
  ok: "bg-ui-ok",
  unchecked: "border border-ui-control",
};

export const SEVERITY_DOT: Readonly<Record<Severity, string>> = { error: "bg-ui-danger", warn: "bg-ui-warn", info: "bg-ui-accent" };

/** The worst severity of what is still open; none: undefined. */
export function worst(findings: readonly Finding[]): Severity | undefined {
  const open = findings.filter((f) => f.status !== "fixed");
  return SEVERITIES.find((s) => open.some((f) => f.severity === s));
}

/** What every canvas draws its frames with and tells its selection to. */
export interface StageView {
  data: QaData;
  /** The screen level the widgets resolve under (a worn Look); unset: none. */
  appearance?: Appearance;
  onBox: OnBox;
  /** What a frame's checks found, and its notes. */
  found: (frame: Frame) => Finding[];
  /** Whether a frame's checks have run. */
  checked: (frame: Frame) => boolean;
  /** The selected frame's key; "": none. */
  selected: string;
  onSelect: (key: string) => void;
}

/** A frame's label: its span and its px on the Panel. */
export const frameLabel = (f: { span: { cols: number; rows: number }; px: { w: number; h: number } }): string => `${f.span.cols}x${f.span.rows} · ${Math.round(f.px.w)}×${Math.round(f.px.h)}`;

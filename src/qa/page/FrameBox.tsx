import { useEffect, useMemo, useRef, type CSSProperties, type ReactNode } from "react";
import { LivePlacement, placementContent } from "@/components/studio/placement-content";
import type { Placement } from "@/lib/layout";
import type { Appearance } from "@/lib/style-resolve";
import type { ModuleSettings } from "@/modules/types";
import { withDemo } from "@/qa/data/demo-settings";
import { sensorsOf } from "@/qa/data/sensors";
import type { Frame, QaData } from "@/qa/engine";
import { MarkEmptyCtx } from "@/widgets/core/primitives";
import { KIOSK_TYPE } from "./tone";

/** Told a frame's box once it is drawn (read when the checks run); what it returns runs when the box goes or its frame changes. */
export type OnBox = (frame: Frame, box: () => HTMLElement | null) => (() => void) | undefined;

/**
 * A frame as a placement at the top left of its own grid: its widget at its span, on fixture data with the demo settings it needs and
 * `settings` (the page's `settings=` and `surface=`) over them.
 */
export const placementOf = (frame: Pick<Frame, "key" | "widget" | "span">, live: boolean, settings: ModuleSettings = {}): Placement => ({
  id: `qa2-${frame.key.replace(/[^\w-]/g, "-")}`,
  module: frame.widget,
  colStart: 1,
  rowStart: 1,
  colSpan: frame.span.cols,
  rowSpan: frame.span.rows,
  visible: true,
  settings: withDemo(frame.widget, settings, live),
});

interface FrameBoxProps {
  frame: Frame;
  data: QaData;
  /** The screen level the widget resolves under (a worn Look); unset: none. */
  appearance?: Appearance;
  /** Over every frame's demo settings (`settings=`, `surface=`); unset: none. */
  settings?: ModuleSettings;
  /** Its widget's revision: another asks for its check again. */
  revision?: string;
  onBox: OnBox;
}

/**
 * A Sizes or Free frame: its widget drawn through the kiosk's own `placementContent` in a box of the frame's exact px (`data-qa-mounted`,
 * so a box with nothing in it reads as a widget that drew nothing; `data-qa2-box`, its frame's key, for the tools), in the kiosk's type
 * (`KIOSK_TYPE`). Live data draws from the server's sensors.
 */
export function FrameBox({ frame, data, appearance, settings, revision, onBox }: FrameBoxProps) {
  const ref = useRef<HTMLDivElement>(null);
  const live = data === "live";
  const p = useMemo(() => placementOf(frame, live, settings), [frame.key, live, settings]);
  // a box no longer on the page is no box: its frame is not checked, nor cached, from a detached copy
  useEffect(() => onBox(frame, () => (ref.current?.isConnected ? ref.current : null)), [onBox, frame.key, frame.px.w, frame.px.h, appearance, revision]);
  const box = (content: ReactNode, scope?: CSSProperties) => (
    <div ref={ref} data-qa-mounted="" data-qa2-box={frame.key} className={`relative overflow-visible ${KIOSK_TYPE}`} style={{ width: frame.px.w, height: frame.px.h, ...scope }}>
      <MarkEmptyCtx.Provider value>{content}</MarkEmptyCtx.Provider>
    </div>
  );
  if (live) return <LivePlacement placement={p} appearance={appearance}>{(r) => box(r.content, r.scope)}</LivePlacement>;
  const r = placementContent(p, sensorsOf(data), [], appearance);
  return box(r.content, r.scope);
}

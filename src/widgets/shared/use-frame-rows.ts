// The per-frame mode of the frame-time graphs: Rust Panel's RTSS table of the last frames, drawn when the widget's Graph
// detail is Every frame, instead of the one reading a second. The mode needs a table of at least ENTER rows to begin and
// keeps going through a thin one for HOLD_MS (a table just emptied by a map load, a plugin restarting), so the graph does
// not flip between two scales.
import { useMemo, useRef } from "react";
import { frameSample } from "../core/frame-time";

const ENTER = 30;
const LEAVE = 10;
const HOLD_MS = 3000;

/**
 * The frame times to draw: `rows` (each checked against the frame rate, `frameSample`) while the per-frame mode is on,
 * undefined while it is off. Off while idle or with no rows.
 */
export function useFrameRows(rows: readonly number[], idle: boolean, fps: number, now: () => number = Date.now): number[] | undefined {
  const mode = useRef<{ on: boolean; thinSince: number | null }>({ on: false, thinSince: null });
  const m = mode.current;
  if (idle || rows.length === 0) {
    m.on = false;
    m.thinSince = null;
  } else if (!m.on) {
    m.on = rows.length >= ENTER;
  } else if (rows.length < LEAVE) {
    m.thinSince ??= now();
    if (now() - m.thinSince >= HOLD_MS) {
      m.on = false;
      m.thinSince = null;
    }
  } else {
    m.thinSince = null;
  }
  const on = m.on;
  return useMemo(() => (on ? rows.map((ms) => frameSample(ms, fps)) : undefined), [on, rows, fps]);
}

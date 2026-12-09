import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { LivePlacement, placementContent } from "@/components/studio/placement-content";
import type { Placement } from "@/lib/layout";
import type { Appearance } from "@/lib/style-resolve";
import { fixtureSensors } from "../__fixtures__";
import { MarkEmptyCtx } from "../core/primitives";
import type { SensorMap } from "@/modules/types";
import type { WidgetData } from "./params";
import { stressSensors } from "./stress";

// The fixture sensors every frame and surface draws from: `data=stress` pushes them to their extremes; changing `data` reloads the page, so this is read once.
export const SENSORS = new URLSearchParams(window.location.search).get("data") === "stress" ? stressSensors(fixtureSensors()) : fixtureSensors();
let stressed: SensorMap | undefined;
const NO_SENSORS: SensorMap = {};

/** What one frame draws from: its widget's own data (`wdata=`), else the page's. */
export function sensorsFor(data: WidgetData | undefined): SensorMap {
  if (data === "empty") return NO_SENSORS;
  if (data === "stress") return (stressed ??= stressSensors(fixtureSensors()));
  return SENSORS;
}
/** How long a frame's widget gets to measure and lay itself out before `onSettled` reads it. */
const SETTLE_MS = 1500;

// Frames that settle together are checked together: each check reads layout and style (the probe, the theme check), and a frame's
// result writes state (its badges, the summary). One at a time, each read had the browser lay out and restyle the whole page again
// after the write before. Queued, the frames settled in the same 100 ms are read in one task, after `prepare` (the theme check's
// palettes, read for them all at once), and React draws what they found in one render after it.
const BATCH_MS = 100;
const due: { box: () => HTMLElement | null; check: () => void }[] = [];
let batch: ReturnType<typeof setTimeout> | undefined;
let prepare: ((boxes: HTMLElement[]) => () => void) | undefined;

/** What the page reads for a batch of frames before their checks run (its returned function runs after them); unset: nothing. */
export function prepareChecks(fn: typeof prepare): void {
  prepare = fn;
}

function whenSettled(box: () => HTMLElement | null, check: () => void): () => void {
  const entry = { box, check };
  due.push(entry);
  if (batch === undefined)
    batch = setTimeout(() => {
      batch = undefined;
      const now = due.splice(0);
      const done = prepare?.(now.flatMap((e) => e.box() ?? []));
      try {
        for (const e of now) e.check();
      } finally {
        done?.();
      }
    }, BATCH_MS);
  return () => {
    const at = due.indexOf(entry);
    if (at >= 0) due.splice(at, 1);
  };
}

// Frames mount as they scroll into view; `forceMountAll` (called by `__qaOverflow`) mounts the rest for good.
let forced = false;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
export function forceMountAll() {
  forced = true;
  listeners.forEach((fn) => fn());
}

/** How many 250 ms samples `mountAllSettled` takes at most: 30 s. */
const SETTLE_SAMPLES = 120;

/**
 * Mounts every frame and waits for the page to settle: the element count and the number of fetched files (a lazy chunk, a pack's
 * parts) unchanged over 0.75 s of samples. Lazy chunks and ResizeObserver re-renders land at load-dependent times, so a fixed
 * wait let a slow run read a half-built frame (ledger L50, L60). Text is left out: the demo streams keep changing it and would
 * never settle. Bounded at 30 s (a full page settles in about 5 s; 6 s, the cap before, was reached on a loaded runner and the
 * measures after it read a page still mounting); a cap that is reached is logged and returned as false.
 */
export async function mountAllSettled(): Promise<boolean> {
  flushSync(forceMountAll);
  await document.fonts.ready;
  // The default buffer holds 250 entries; past that the count would stop growing and a late chunk would not keep the page unsettled (L70).
  performance.setResourceTimingBufferSize(5000);
  let last = -1;
  let still = 0;
  for (let i = 0; i < SETTLE_SAMPLES && still < 3; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const now = document.body.getElementsByTagName("*").length + performance.getEntriesByType("resource").length / 1e4;
    still = now === last ? still + 1 : 0;
    last = now;
  }
  if (still < 3) console.warn(`__qaMountAll: the page did not settle within ${(SETTLE_SAMPLES * 250) / 1000} s`);
  return still >= 3;
}

interface FrameProps {
  p: Placement;
  w: number;
  h: number;
  live: boolean;
  eager: boolean;
  /** The screen level the zone resolves under (a worn Look, `theme.tsx`), as a kiosk zone's. */
  appearance?: Appearance;
  /** Called with the zone box once the content has mounted and settled, and again after each change of placement or size. */
  onSettled?: (box: HTMLElement) => void;
  /** The widget's own data (`wdata=`): drawn from no sensors or the stress ones, live or not. Unset: the page's. */
  data?: WidgetData;
}

/** One zone's box at its exact pixel size, its content mounted lazily unless `eager`. */
export function Frame({ p, w, h, live, eager, appearance, onSettled, data }: FrameProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  const all = useSyncExternalStore(subscribe, () => forced, () => false);
  const mounted = eager || all || seen;
  useEffect(() => {
    if (mounted || !ref.current) return;
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setSeen(true), { rootMargin: "800px" });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [mounted]);
  const settled = useRef(onSettled);
  settled.current = onSettled;
  // What the frame draws, as text: the placement is rebuilt on every render of the page (each frame that reports re-renders it), so
  // its identity changed all the time and re-armed every frame's settle, and the frames checked themselves one after another, 1.5 s
  // apart. Its content changes only when a setting does.
  const drawn = JSON.stringify(p);
  useEffect(() => {
    if (!mounted) return;
    let drop: (() => void) | undefined;
    const t = setTimeout(() => {
      drop = whenSettled(
        () => ref.current,
        () => ref.current && settled.current?.(ref.current),
      );
    }, SETTLE_MS - BATCH_MS);
    return () => {
      clearTimeout(t);
      drop?.();
    };
  }, [mounted, drawn, w, h, appearance, data]);
  // `data-qa-mounted`: the content is drawn here, so a box with nothing in it draws nothing (a widget with no data, as the kiosk
  // leaves its zone), not a frame still waiting to mount
  const frame = (content: ReactNode, scope?: CSSProperties) => (
    <div ref={ref} data-qa-box data-qa-mounted={mounted ? "" : undefined} className="relative overflow-visible" style={{ width: w, height: h, ...scope }}>
      <MarkEmptyCtx.Provider value>{content}</MarkEmptyCtx.Provider>
    </div>
  );
  if (!mounted) return frame(null);
  if (live && !data) return <LivePlacement placement={p} appearance={appearance}>{(r) => frame(r.content, r.scope)}</LivePlacement>;
  const r = placementContent(p, sensorsFor(data), [], appearance);
  return frame(r.content, r.scope);
}

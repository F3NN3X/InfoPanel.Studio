import { useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { cn } from "@/lib/utils";
import type { ZoomHandle } from "./stage-control";

/** The tools that act on the canvas itself: Hand pans it, Zoom steps its zoom, Measure reads px between two points. */
export type StageTool = "hand" | "zoom" | "measure";

interface Point {
  x: number;
  y: number;
}

/** What a measure drag reads: its two points (in the layer's px), the frame under its start, and the px between them as drawn on the frame. */
interface Measured {
  a: Point;
  b: Point;
  frame: string;
  dx: number;
  dy: number;
  distance: number;
}

/** Whether the frame under a point is named by the stage: the element under `x`, `y` that is a frame (a Sizes or Free frame, a surface, a Screen zone). */
function frameAt(x: number, y: number): string {
  for (const el of document.elementsFromPoint(x, y)) {
    const frame = el.closest("[data-qa2-frame]");
    if (frame) return frame.getAttribute("data-qa2-frame") ?? "";
  }
  return "";
}

/**
 * The stage's tool layer: while Hand, Zoom or Measure is the tool, a transparent sheet over the canvas takes the pointer (so a click selects nothing).
 * Hand drags the canvas (its scroll); Zoom steps in on a click and out on Alt-click, by the canvas's own zoom; Measure draws a line between two
 * points and says the px between them as they are on the frame (the zoom taken off), in mono.
 */
export function ToolLayer({ tool, zoom }: { tool: StageTool; zoom: RefObject<ZoomHandle | null> }) {
  const layer = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [grabbing, setGrabbing] = useState(false);
  const [alt, setAlt] = useState(false);
  const [measured, setMeasured] = useState<Measured>();
  const canvas = () => layer.current?.parentElement?.querySelector<HTMLElement>("[data-qa2-canvas]");
  const local = (e: ReactPointerEvent): Point => {
    const r = layer.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const read = (e: ReactPointerEvent) => {
    const s = start.current;
    if (!s) return;
    const k = zoom.current?.zoom || 1;
    const a = { x: s.x, y: s.y };
    const b = local(e);
    const [dx, dy] = [Math.round(Math.abs(b.x - a.x) / k), Math.round(Math.abs(b.y - a.y) / k)];
    setMeasured((was) => ({ a, b, frame: was?.frame ?? "", dx, dy, distance: Math.round(Math.hypot(b.x - a.x, b.y - a.y) / k) }));
  };
  return (
    <div
      ref={layer}
      data-qa2-tool-layer={tool}
      className={cn("absolute inset-x-0 top-0 bottom-3.5 right-3.5 z-5 touch-none select-none", tool === "hand" ? (grabbing ? "cursor-grabbing" : "cursor-grab") : tool === "zoom" ? (alt ? "cursor-zoom-out" : "cursor-zoom-in") : "cursor-crosshair")}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        if (tool === "zoom") return void zoom.current?.step(e.altKey ? -1 : 1);
        const c = canvas();
        if (tool === "hand") {
          start.current = { x: e.clientX, y: e.clientY, left: c?.scrollLeft ?? 0, top: c?.scrollTop ?? 0 };
          return setGrabbing(true);
        }
        const p = local(e);
        start.current = { x: p.x, y: p.y, left: 0, top: 0 };
        setMeasured({ a: p, b: p, frame: frameAt(e.clientX, e.clientY), dx: 0, dy: 0, distance: 0 });
      }}
      onPointerMove={(e) => {
        setAlt(e.altKey);
        const s = start.current;
        if (!s || !(e.buttons & 1)) return;
        if (tool === "hand") {
          const c = canvas();
          if (c) (c.scrollLeft = s.left - (e.clientX - s.x), (c.scrollTop = s.top - (e.clientY - s.y)));
        } else read(e);
      }}
      onPointerUp={(e) => {
        if (tool === "measure") read(e);
        start.current = null;
        setGrabbing(false);
      }}
      onPointerCancel={() => {
        start.current = null;
        setGrabbing(false);
      }}
    >
      {tool === "measure" && measured && (
        <>
          <svg aria-hidden className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
            <line x1={measured.a.x} y1={measured.a.y} x2={measured.b.x} y2={measured.b.y} strokeWidth={1.5} className="stroke-ui-accent" />
            <circle cx={measured.a.x} cy={measured.a.y} r={3} className="fill-ui-accent" />
            <circle cx={measured.b.x} cy={measured.b.y} r={3} className="fill-ui-accent" />
          </svg>
          <span data-qa2-measure={measured.distance} data-qa2-measure-dx={measured.dx} data-qa2-measure-dy={measured.dy} className="pointer-events-none absolute whitespace-nowrap rounded-ui-sm border border-ui-strong bg-ui-chrome px-1.5 py-0.5 font-ui-mono text-micro text-ui-1 shadow-ui-modal" style={{ left: (measured.a.x + measured.b.x) / 2 + 8, top: (measured.a.y + measured.b.y) / 2 + 8 }}>
            {`${measured.distance} px · ${measured.dx} × ${measured.dy}${measured.frame ? ` on ${measured.frame.replace(/^.*@/, "")}` : ""}`}
          </span>
        </>
      )}
    </div>
  );
}

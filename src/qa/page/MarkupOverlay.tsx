import { useRef, useState } from "react";

/** A box on a frame, and an arrow, as fractions of the frame (the note's `markup`, `NoteMarkup`). */
export interface MarkupBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface MarkupArrow {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}
/** What is drawn on one frame while a note is written (4.2): up to a box and an arrow. */
export interface MarkupDraft {
  frameKey: string;
  box?: MarkupBox;
  arrow?: MarkupArrow;
}
export type MarkupTool = "box" | "arrow";

/** The note's markup on its frame, and what a drag draws (`tool`; unset: nothing is being drawn). */
export interface MarkupView {
  draft?: MarkupDraft;
  tool?: MarkupTool;
  /** The frame the note is written from: the only one a drag draws on. */
  target?: string;
  /** Hidden for the moment a capture is taken: the image gets the markup drawn on it by the capture, not twice. */
  hidden?: boolean;
  onBox: (frameKey: string, box: MarkupBox) => void;
  onArrow: (frameKey: string, arrow: MarkupArrow) => void;
}

const clamp = (n: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, n));
const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
/** A box or an arrow smaller than this (a click, not a drag) is not drawn. */
const MIN_SIDE = 0.03;
const STEP = 0.02;
const COLOUR = "#facc15";

/**
 * Over a frame: the note's box and arrow, saved as fractions of the frame so they redraw at any zoom; while drawing, a crosshair layer
 * where a drag makes the shape the tool names. A shape is a tab stop while drawing: the arrow keys move it, Shift+arrows resize the box
 * or move the arrow's head, so it needs no pointer.
 */
export function MarkupOverlay({ frameKey, markup }: { frameKey: string; markup: MarkupView }) {
  const layer = useRef<HTMLDivElement>(null);
  type Drag = { x: number; y: number; x2: number; y2: number };
  // the drag as the last pointer event left it: React may not have drawn the one before when the next arrives
  const dragged = useRef<Drag | undefined>(undefined);
  const [drag, setDrag] = useState<Drag>();
  const track = (next: Drag | undefined) => {
    dragged.current = next;
    setDrag(next);
  };
  const mine = markup.draft?.frameKey === frameKey ? markup.draft : undefined;
  const drawing = !!markup.tool && markup.target === frameKey;
  const at = (e: React.PointerEvent) => {
    const r = layer.current!.getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
  };
  const drawn = drag && { x: Math.min(drag.x, drag.x2), y: Math.min(drag.y, drag.y2), w: Math.abs(drag.x2 - drag.x), h: Math.abs(drag.y2 - drag.y) };
  const shape = (b: MarkupBox) => ({ left: pct(b.x), top: pct(b.y), width: pct(b.w), height: pct(b.h) });
  const move = (e: React.KeyboardEvent) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d || !drawing) return;
    e.preventDefault();
    e.stopPropagation();
    return d;
  };
  const nudgeBox = (e: React.KeyboardEvent) => {
    const box = mine?.box;
    const d = box && markup.tool === "box" && move(e);
    if (!box || !d) return;
    markup.onBox(frameKey, e.shiftKey ? { ...box, w: clamp(box.w + d[0] * STEP, MIN_SIDE, 1 - box.x), h: clamp(box.h + d[1] * STEP, MIN_SIDE, 1 - box.y) } : { ...box, x: clamp(box.x + d[0] * STEP, 0, 1 - box.w), y: clamp(box.y + d[1] * STEP, 0, 1 - box.h) });
  };
  const nudgeArrow = (e: React.KeyboardEvent) => {
    const a = mine?.arrow;
    const d = a && markup.tool === "arrow" && move(e);
    if (!a || !d) return;
    const [dx, dy] = [d[0] * STEP, d[1] * STEP];
    markup.onArrow(frameKey, e.shiftKey ? { ...a, x2: clamp(a.x2 + dx), y2: clamp(a.y2 + dy) } : { x1: clamp(a.x1 + dx), y1: clamp(a.y1 + dy), x2: clamp(a.x2 + dx), y2: clamp(a.y2 + dy) });
  };
  const head = `qa2-head-${frameKey.replace(/\W/g, "-")}`;
  const arrow = mine?.arrow;
  const preview = drag && markup.tool === "arrow" ? { x1: drag.x, y1: drag.y, x2: drag.x2, y2: drag.y2 } : undefined;
  return (
    <div ref={layer} data-qa2-markup={frameKey} className="pointer-events-none absolute inset-0 z-20" style={markup.hidden ? { visibility: "hidden" } : undefined}>
      {mine?.box && (
        <div data-qa2-markup-box="" tabIndex={markup.tool === "box" ? 0 : -1} role="img" aria-label={`Box drawn on the ${frameKey.split("@")[1]} frame: ${pct(mine.box.x)} from the left, ${pct(mine.box.y)} from the top, ${pct(mine.box.w)} wide, ${pct(mine.box.h)} tall`} onKeyDown={nudgeBox} className="pointer-events-none absolute rounded-sm outline-offset-0 focus-visible:outline-white" style={{ ...shape(mine.box), outline: `2px solid ${COLOUR}`, background: "rgb(250 204 21 / 0.12)" }}>
          <span aria-hidden className="absolute -left-0.5 -top-4 grid h-3.5 min-w-3.5 place-items-center rounded-sm bg-amber-400 px-0.5 font-ui-mono text-nano font-semibold text-black">
            1
          </span>
        </div>
      )}
      {(arrow || preview) && (
        <svg data-qa2-markup-arrow={arrow ? "" : undefined} tabIndex={arrow && markup.tool === "arrow" ? 0 : -1} role="img" aria-label={arrow ? `Arrow drawn on the ${frameKey.split("@")[1]} frame, from ${pct(arrow.x1)}, ${pct(arrow.y1)} to ${pct(arrow.x2)}, ${pct(arrow.y2)}` : undefined} aria-hidden={arrow ? undefined : true} onKeyDown={nudgeArrow} className="pointer-events-none absolute inset-0 h-full w-full overflow-visible focus-visible:outline-2 focus-visible:outline-white">
          <defs>
            <marker id={head} viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="14" markerHeight="14" orient="auto">
              <path d="M1 1 L9 5 L1 9" fill="none" stroke={COLOUR} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </marker>
          </defs>
          {[arrow && { ...arrow, dashed: false }, preview && { ...preview, dashed: true }].filter((a): a is MarkupArrow & { dashed: boolean } => !!a).map((a) => (
            <line key={a.dashed ? "preview" : "arrow"} x1={pct(a.x1)} y1={pct(a.y1)} x2={pct(a.x2)} y2={pct(a.y2)} stroke={COLOUR} strokeWidth="2" strokeLinecap="round" strokeDasharray={a.dashed ? "4 3" : undefined} markerEnd={`url(#${head})`} />
          ))}
        </svg>
      )}
      {drawing && (
        <div
          data-qa2-markup-draw={frameKey}
          data-qa2-markup-tool={markup.tool}
          className="pointer-events-auto absolute inset-0 cursor-crosshair touch-none select-none"
          // a drag that starts on a selection would be taken by the browser (pointercancel) and never end
          onMouseDown={(e) => e.preventDefault()}
          onDragStart={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            const p = at(e);
            track({ x: p.x, y: p.y, x2: p.x, y2: p.y });
          }}
          onPointerMove={(e) => dragged.current && track({ ...dragged.current, ...(({ x, y }) => ({ x2: x, y2: y }))(at(e)) })}
          onPointerCancel={() => track(undefined)}
          onPointerUp={() => {
            const d = dragged.current;
            if (d && markup.tool === "arrow" && Math.hypot(d.x2 - d.x, d.y2 - d.y) >= MIN_SIDE) markup.onArrow(frameKey, { x1: d.x, y1: d.y, x2: d.x2, y2: d.y2 });
            else if (d && markup.tool === "box") {
              const b = { x: Math.min(d.x, d.x2), y: Math.min(d.y, d.y2), w: Math.abs(d.x2 - d.x), h: Math.abs(d.y2 - d.y) };
              if (b.w >= MIN_SIDE && b.h >= MIN_SIDE) markup.onBox(frameKey, b);
            }
            track(undefined);
          }}
        >
          {drawn && markup.tool === "box" && <div className="absolute" style={{ ...shape(drawn), outline: `2px dashed ${COLOUR}` }} />}
        </div>
      )}
    </div>
  );
}

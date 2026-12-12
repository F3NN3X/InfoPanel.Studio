import { useRef, useState } from "react";
import type { NoteBox } from "./design/fixtures";

/** A note's box on its frame, and whether the owner is drawing one (4.2). */
export interface MarkupView {
  box?: NoteBox;
  drawing: boolean;
  onDraw: (box: NoteBox) => void;
}

const clamp = (n: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, n));
const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
/** A box smaller than this (a click, not a drag) is not drawn. */
const MIN_SIDE = 0.03;

/**
 * Over a frame: the note's box, saved as fractions of the frame so it redraws at any zoom; while drawing, a crosshair layer where a drag
 * makes the box. The box is a tab stop while drawing: the arrow keys move it, Shift+arrows resize it, so it needs no pointer.
 */
export function MarkupOverlay({ frameKey, markup }: { frameKey: string; markup: MarkupView }) {
  const layer = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ x: number; y: number; x2: number; y2: number }>();
  const mine = markup.box?.frameKey === frameKey ? markup.box : undefined;
  const at = (e: React.PointerEvent) => {
    const r = layer.current!.getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
  };
  const drawn = drag && { x: Math.min(drag.x, drag.x2), y: Math.min(drag.y, drag.y2), w: Math.abs(drag.x2 - drag.x), h: Math.abs(drag.y2 - drag.y) };
  const shape = (b: { x: number; y: number; w: number; h: number }) => ({ left: pct(b.x), top: pct(b.y), width: pct(b.w), height: pct(b.h) });
  const nudge = (e: React.KeyboardEvent) => {
    if (!mine || !markup.drawing) return;
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const step = 0.02;
    const next = e.shiftKey ? { ...mine, w: clamp(mine.w + d[0] * step, MIN_SIDE, 1 - mine.x), h: clamp(mine.h + d[1] * step, MIN_SIDE, 1 - mine.y) } : { ...mine, x: clamp(mine.x + d[0] * step, 0, 1 - mine.w), y: clamp(mine.y + d[1] * step, 0, 1 - mine.h) };
    markup.onDraw(next);
  };
  return (
    <div ref={layer} data-qa2-markup={frameKey} className="pointer-events-none absolute inset-0 z-20">
      {mine && (
        <div data-qa2-markup-box="" tabIndex={markup.drawing ? 0 : -1} role="img" aria-label={`Box drawn on the ${frameKey.split("@")[1]} frame: ${pct(mine.x)} from the left, ${pct(mine.y)} from the top, ${pct(mine.w)} wide, ${pct(mine.h)} tall`} onKeyDown={nudge} className="pointer-events-none absolute rounded-sm outline-offset-0 focus-visible:outline-white" style={{ ...shape(mine), outline: "2px solid #facc15", background: "rgb(250 204 21 / 0.12)" }}>
          <span aria-hidden className="absolute -left-0.5 -top-4 grid h-3.5 min-w-3.5 place-items-center rounded-sm bg-amber-400 px-0.5 font-ui-mono text-nano font-semibold text-black">
            1
          </span>
        </div>
      )}
      {markup.drawing && (
        <div
          data-qa2-markup-draw={frameKey}
          className="pointer-events-auto absolute inset-0 cursor-crosshair touch-none"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            const p = at(e);
            setDrag({ x: p.x, y: p.y, x2: p.x, y2: p.y });
          }}
          onPointerMove={(e) => drag && setDrag({ ...drag, ...(({ x, y }) => ({ x2: x, y2: y }))(at(e)) })}
          onPointerUp={() => {
            if (drawn && drawn.w >= MIN_SIDE && drawn.h >= MIN_SIDE) markup.onDraw({ frameKey, ...drawn });
            setDrag(undefined);
          }}
        >
          {drawn && <div className="absolute" style={{ ...shape(drawn), outline: "2px dashed #facc15" }} />}
        </div>
      )}
    </div>
  );
}

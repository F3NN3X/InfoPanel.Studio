import { useEffect, useState } from "react";

interface Line {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** The part of the line (0 to 1) that runs under the frame toolbar: not drawn, so the line passes behind it. */
  under?: [number, number];
}

/** The part of the segment that is inside the rect, as the ends of its run in 0..1 (Liang-Barsky); none when it misses it. */
export function crossing(l: Pick<Line, "x1" | "y1" | "x2" | "y2">, r: Pick<DOMRect, "left" | "right" | "top" | "bottom">): [number, number] | undefined {
  let [t0, t1] = [0, 1];
  const [dx, dy] = [l.x2 - l.x1, l.y2 - l.y1];
  for (const [p, q] of [[-dx, l.x1 - r.left], [dx, r.right - l.x1], [-dy, l.y1 - r.top], [dy, r.bottom - l.y1]] as const) {
    if (p === 0) {
      if (q < 0) return undefined;
    } else {
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
    }
  }
  return t0 < t1 ? [t0, t1] : undefined;
}

/** How often the line is measured again besides on scroll and resize (a frame that draws late moves its box), ms. */
const MEASURE_MS = 250;

const visible = (inner: DOMRect, outer: DOMRect | undefined) => !outer || (inner.bottom > outer.top && inner.top < outer.bottom && inner.right > outer.left && inner.left < outer.right);

/** The line from the selected finding's card (its left edge) to the evidence box on the frame (the nearest point of its right edge), in viewport px; none while either is not on screen. */
function measure(): Line | null {
  const card = document.querySelector<HTMLElement>('[data-qa2-card] [data-qa2-group][aria-current="true"]');
  const box = document.querySelector<HTMLElement>("[data-qa2-canvas] [data-qa2-evidence]");
  if (!card || !box) return null;
  const c = card.getBoundingClientRect();
  const e = box.getBoundingClientRect();
  // a card scrolled out of its list, or a box out of the canvas's view, has no line
  if (!visible(c, card.closest("ul")?.getBoundingClientRect()) || !visible(e, box.closest<HTMLElement>("[data-qa2-canvas]")?.getBoundingClientRect())) return null;
  const y1 = c.top + c.height / 2;
  const line = { x1: Math.round(c.left), y1: Math.round(y1), x2: Math.round(e.right), y2: Math.round(Math.min(e.bottom, Math.max(e.top, y1))) };
  // the frame toolbar is on top of the line: the line is not drawn across it
  const bar = document.querySelector<HTMLElement>("[data-qa2-frame-toolbar]")?.getBoundingClientRect();
  const under = bar && crossing(line, { left: bar.left - 2, right: bar.right + 2, top: bar.top - 2, bottom: bar.bottom + 2 });
  return under ? { ...line, under } : line;
}

/**
 * The selected finding's leader line: a 1px line from its card in the right panel to its evidence box on the frame, over the whole page and
 * none of it (it takes no pointer). Measured from both rects, so it follows a scroll, a resize and a frame that moves; none while a picture is
 * taken (the page's marks come off it).
 */
export function LeaderLine({ hidden }: { hidden?: boolean }) {
  const [line, setLine] = useState<Line | null>(null);
  useEffect(() => {
    if (hidden) return setLine(null);
    const read = () =>
      setLine((was) => {
        const now = measure();
        return was && now && was.x1 === now.x1 && was.y1 === now.y1 && was.x2 === now.x2 && was.y2 === now.y2 && was.under?.[0] === now.under?.[0] && was.under?.[1] === now.under?.[1] ? was : now;
      });
    read();
    const timer = setInterval(read, MEASURE_MS);
    // a scroll in any container (the list, the canvas) moves one end
    window.addEventListener("scroll", read, true);
    window.addEventListener("resize", read);
    return () => {
      clearInterval(timer);
      window.removeEventListener("scroll", read, true);
      window.removeEventListener("resize", read);
    };
  }, [hidden]);
  if (!line || hidden) return null;
  return (
    <svg aria-hidden data-qa2-leader="" className="pointer-events-none fixed inset-0 z-40 h-full w-full overflow-visible">
      {(line.under ? [[0, line.under[0]], [line.under[1], 1]] : [[0, 1]]).map(([a, b]) => (
        <line key={a} x1={line.x1 + (line.x2 - line.x1) * a} y1={line.y1 + (line.y2 - line.y1) * a} x2={line.x1 + (line.x2 - line.x1) * b} y2={line.y1 + (line.y2 - line.y1) * b} strokeWidth={1} className="stroke-ui-accent" />
      ))}
      <circle cx={line.x2} cy={line.y2} r={2.5} className="fill-ui-accent" />
    </svg>
  );
}

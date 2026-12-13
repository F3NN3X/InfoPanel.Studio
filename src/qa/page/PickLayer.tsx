import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { firstPart, keysAreTheirs, partName, stepPart, targetAt } from "./pick";

/** An element picked in a frame, and the frame's box it is in. */
export interface Picked {
  el: HTMLElement;
  box: HTMLElement;
}

interface PickLayerProps {
  /** Pick mode: the part under the cursor is outlined and named; a click picks it. */
  active: boolean;
  picked: Picked | null;
  /** Nothing is drawn: the moment a capture is taken. */
  hidden?: boolean;
  /** The frame the arrow keys start in when nothing was hovered (the selected one). */
  startBox: () => HTMLElement | null;
  onPick: (p: Picked) => void;
  /** Esc: leave pick mode. */
  onExit: () => void;
}

const sameSize = (el: HTMLElement) => {
  const r = el.getBoundingClientRect();
  return `${Math.round(r.width * 10) / 10}×${Math.round(r.height * 10) / 10}`;
};

/**
 * The picker's overlay (4.1), above the frames: in pick mode the part under the pointer gets an outline and a label with its name and
 * size; a click picks it. The arrow keys move the cursor (↑ the parent part, ↓ the first child, ←/→ the sibling), Enter picks it, Esc
 * leaves. A picked element keeps its outline. A polite live region says the name the cursor is on, for a screen reader.
 */
export function PickLayer({ active, picked, hidden, startBox, onPick, onExit }: PickLayerProps) {
  const [cursor, setCursor] = useState<Picked | null>(null);
  const [, tick] = useState(0);
  const latest = useRef({ cursor, onPick, onExit, startBox });
  const shown = useRef<HTMLElement[]>([]);
  // the window's handlers read the latest props and cursor, set once each render is committed
  useLayoutEffect(() => {
    latest.current = { cursor, onPick, onExit, startBox };
  });

  useEffect(() => {
    if (!active) return void setCursor(null);
    const move = (e: PointerEvent) => {
      const t = targetAt(e.clientX, e.clientY);
      // off every frame: no cursor, so the label goes and Enter picks nothing stale
      setCursor((now) => (t ? (now?.el === t.el ? now : t) : null));
    };
    // the click picks and goes no further: it must not also select the frame under it or press a control
    const click = (e: MouseEvent) => {
      const t = targetAt(e.clientX, e.clientY);
      if (!t) return;
      e.preventDefault();
      e.stopPropagation();
      latest.current.onPick(t);
    };
    const key = (e: KeyboardEvent) => {
      const now = latest.current;
      // a field, a dialog or a menu has its own keys: they stay its own, Esc included, which only leaves pick mode as well
      if (keysAreTheirs(e.target)) return e.key === "Escape" ? now.onExit() : undefined;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        return now.onExit();
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Enter" && now.cursor) {
        e.preventDefault();
        e.stopPropagation();
        return now.onPick(now.cursor);
      }
      const to = { ArrowUp: "parent", ArrowDown: "child", ArrowLeft: "prev", ArrowRight: "next" }[e.key] as "parent" | "child" | "prev" | "next" | undefined;
      if (!to) return;
      e.preventDefault();
      e.stopPropagation();
      const from = now.cursor;
      if (!from) {
        const box = now.startBox();
        const first = box && firstPart(box);
        return void (box && first && setCursor({ el: first, box }));
      }
      const next = stepPart(from.el, from.box, to);
      if (next) setCursor({ el: next, box: from.box });
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("click", click, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("click", click, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [active]);

  // the outlines are measured when drawn: while one is up (the cursor's, or the picked element's after the pick) they follow a scroll or a resize
  const outlined = active || !!picked;
  useEffect(() => {
    if (!outlined) return;
    // a resize is followed by the canvas fitting its frames (a frame later): the outline is measured again then
    const redraw = () => {
      tick((n) => n + 1);
      requestAnimationFrame(() => requestAnimationFrame(() => tick((n) => n + 1)));
    };
    window.addEventListener("scroll", redraw, true);
    window.addEventListener("resize", redraw);
    // and a layout that moves with no event of its own (the canvas fitting its frames after a resize, a list growing beside it) is seen as it moves
    let frame = 0;
    let last = "";
    const watch = () => {
      const now = shown.current.map((el) => (el.isConnected ? JSON.stringify(el.getBoundingClientRect()) : "")).join("|");
      if (last && now !== last) tick((n) => n + 1);
      last = now;
      frame = requestAnimationFrame(watch);
    };
    frame = requestAnimationFrame(watch);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", redraw, true);
      window.removeEventListener("resize", redraw);
    };
  }, [outlined]);

  const on = active ? cursor : null;
  shown.current = [...(on ? [on.el] : []), ...(picked && !on ? [picked.el] : [])];
  const mark = (p: Picked, kind: "cursor" | "picked") => {
    if (!p.el.isConnected) return null;
    const r = p.el.getBoundingClientRect();
    const { name, named } = partName(p.el, p.box);
    const below = r.top < 26;
    return (
      <div key={kind} data-qa2-pick-mark={kind} aria-hidden className="pointer-events-none fixed z-70" style={{ left: r.left, top: r.top, width: r.width, height: r.height }}>
        <div className="absolute inset-0 outline-2 outline-offset-1" style={{ outlineStyle: kind === "cursor" ? "dashed" : "solid", outlineColor: "var(--ui-accent, #3b82f6)", background: kind === "cursor" ? "color-mix(in srgb, var(--ui-accent, #3b82f6) 14%, transparent)" : "transparent" }} />
        {kind === "cursor" && (
          <span data-qa2-pick-label="" data-qa2-pick-named={named ? "" : undefined} className="absolute left-0 whitespace-nowrap rounded-ui-sm bg-ui-inverse px-1.5 py-0.5 font-ui-mono text-nano text-ui-inverse-fg" style={below ? { top: "calc(100% + 4px)" } : { bottom: "calc(100% + 4px)" }}>
            {name} · {sameSize(p.el)}
          </span>
        )}
      </div>
    );
  };
  const live = on ? `${partName(on.el, on.box).name}, ${sameSize(on.el)}` : "";
  if (hidden) return null;
  return createPortal(
    <>
      {picked && !on && mark(picked, "picked")}
      {on && mark(on, "cursor")}
      <p role="status" aria-live="polite" className="sr-only" data-qa2-pick-live="">
        {live}
      </p>
    </>,
    document.body,
  );
}

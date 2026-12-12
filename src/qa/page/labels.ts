import type { Frame } from "@/qa/engine";

/** A frame as a person names it: its span on Sizes, `free <w>×<h>` on Free, `<widget> · <span>` for a screen's zone, `surface <id>` on Surfaces. */
function labelOf(f: Pick<Frame, "canvas" | "widget" | "span" | "px" | "surface">): string {
  const span = `${f.span.cols}x${f.span.rows}`;
  if (f.surface) return `surface ${f.surface}`;
  if (f.canvas === "screen") return `${f.widget} · ${span}`;
  if (f.canvas === "free") return `free ${Math.round(f.px.w)}×${Math.round(f.px.h)}`;
  return span;
}

/** Each frame's label by its key; two frames with one label (the same widget twice on a page at one size) are told apart by their order (`#2`). */
export function frameLabels(frames: readonly Pick<Frame, "key" | "canvas" | "widget" | "span" | "px" | "surface">[]): Map<string, string> {
  const named = frames.map((f) => ({ key: f.key, label: labelOf(f) }));
  const count = new Map<string, number>();
  for (const { label } of named) count.set(label, (count.get(label) ?? 0) + 1);
  const seen = new Map<string, number>();
  return new Map(
    named.map(({ key, label }) => {
      if ((count.get(label) ?? 0) < 2) return [key, label];
      const n = (seen.get(label) ?? 0) + 1;
      seen.set(label, n);
      return [key, `${label} #${n}`];
    })
  );
}

/** A finding's frame as a label: its frame's, or for a note on no drawn frame its key (`view:gauge`; `*`: the widget as a whole). */
export function findingFrame(frameKey: string, labels: ReadonlyMap<string, string>): string {
  const label = labels.get(frameKey);
  if (label) return label;
  const key = frameKey.slice(frameKey.indexOf("@") + 1);
  return key === "*" ? "whole widget" : key;
}

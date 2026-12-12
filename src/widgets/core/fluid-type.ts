// Fluid type: a font size that follows the card's width in CSS, between two edges, instead of jumping between JS px tiers.
// _docs/redesign/widget-qa-v3/v0c-zoom-spike.md has the rule: the container goes on an element inside the shell's zoomed
// content (the widget's own root, or the button), where `cqi` is the width the widget lays out in and the zoom scales it once.

/**
 * Makes an element the container `cqi` reads: its content box's width. Inline size only: never `size`, which would stop a card sizing to its content.
 * Containment gives the element no width of its own, so it needs a definite one: every user (Timer's running root, a fluid `ButtonTile`) is `w-full` in a
 * `Widget` card that fills its zone box, and Timer has no `compact` slot (nothing draws it inline, content-sized), so none is content-sized today.
 */
export const FLUID_BOX = "[container-type:inline-size]";

const round = (n: number) => Math.round(n * 100) / 100;

/** `from` px at a box `atFrom` px wide, `to` px at `atTo`, in a straight line between; flat outside them. A CSS length (`cqi` is 1 % of the container's width). */
export function fluidRamp(from: number, atFrom: number, to: number, atTo: number): string {
  if (atTo === atFrom) return `${to}px`;
  const slope = (to - from) / (atTo - atFrom);
  return `clamp(${Math.min(from, to)}px, calc(${round(from - slope * atFrom)}px + ${round(slope * 100)}cqi), ${Math.max(from, to)}px)`;
}

/** `share` of the container's width, less `less` px: the room a line of text has. */
export const fluidOfWidth = (share: number, less = 0): string => `calc(${round(share * 100)}cqi - ${round(less)}px)`;

/** The font size: the smallest of `lengths` (CSS lengths or px numbers), and never under `floor` px. */
export const fluidAtMost = (floor: number, ...lengths: (string | number)[]): string => `max(${floor}px, min(${lengths.map((l) => (typeof l === "number" ? `${round(l)}px` : l)).join(", ")}))`;

// Size classes: the one vocabulary a widget reads its size in, built from the edges `layout.ts` already has.
import { lowStrip, roomy, shapeOf } from "./layout";

/** `low-strip` is a card under 56 px tall (one line); the rest are `shapeOf`'s strip / tile / column / box. */
export type SizeClass = "low-strip" | "strip" | "tile" | "column" | "box";

/** The card's size class from its outer size (`outerW` × `outerH`, the zoomed box). */
export const sizeClassOf = (outerW: number, outerH: number): SizeClass => (lowStrip(outerH) ? "low-strip" : shapeOf(outerW, outerH));

/** The 4x4 box (360×340 and up) from the card's outer size: `roomy`, under the size-class name. */
export const isRoomy = (outerW: number, outerH: number): boolean => roomy(outerW, outerH);

/** A tui title sits on the card's border at 12 px in from the edge and takes 70 % of the card: under this width (a page rail's 72 px slot) it is cut to a letter or two, so the card draws none. */
export const LEGEND_MIN_W = 96;

/** Whether a card `outerW` px wide has room for a tui title on its border. */
export const legendFits = (outerW: number): boolean => outerW === 0 || outerW >= LEGEND_MIN_W;

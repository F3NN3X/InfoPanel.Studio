// Size classes: the one vocabulary a widget reads its size in, built from the edges `layout.ts` already has.
import { lowStrip, roomy, shapeOf } from "./layout";

/** `low-strip` is a card under 56 px tall (one line); the rest are `shapeOf`'s strip / tile / column / box. */
export type SizeClass = "low-strip" | "strip" | "tile" | "column" | "box";

/** The card's size class from its outer size (`outerW` × `outerH`, the zoomed box). */
export const sizeClassOf = (outerW: number, outerH: number): SizeClass => (lowStrip(outerH) ? "low-strip" : shapeOf(outerW, outerH));

/** The 4x4 box (360×340 and up) from the card's outer size: `roomy`, under the size-class name. */
export const isRoomy = (outerW: number, outerH: number): boolean => roomy(outerW, outerH);

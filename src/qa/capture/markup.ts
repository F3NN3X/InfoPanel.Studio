/**
 * A note's markup on its frame (4.2): boxes and arrows in the frame's own CSS px, top left 0,0, so they redraw at any zoom and on any
 * capture of the frame, whatever its device pixel ratio.
 */
export interface Markup {
  boxes?: readonly { x: number; y: number; w: number; h: number }[];
  arrows?: readonly { x1: number; y1: number; x2: number; y2: number }[];
}

/** The markup's colour: a red that reads on dark and light Looks alike. */
export const MARKUP_COLOUR = "#ff3b30";

/** Markup in the frame's px, scaled to an image `scale` times its size (device px per CSS px). */
export function scaleMarkup(m: Markup, scale: number): Required<Markup> {
  return {
    boxes: (m.boxes ?? []).map((b) => ({ x: b.x * scale, y: b.y * scale, w: b.w * scale, h: b.h * scale })),
    arrows: (m.arrows ?? []).map((a) => ({ x1: a.x1 * scale, y1: a.y1 * scale, x2: a.x2 * scale, y2: a.y2 * scale })),
  };
}

/** The two short strokes of an arrow's head at its end (x2, y2), `size` long. */
export function arrowHead(a: { x1: number; y1: number; x2: number; y2: number }, size: number): [number, number][] {
  const angle = Math.atan2(a.y2 - a.y1, a.x2 - a.x1);
  return [angle - Math.PI / 7, angle + Math.PI / 7].map((t): [number, number] => [a.x2 - size * Math.cos(t), a.y2 - size * Math.sin(t)]);
}

/** `png` (a capture of a frame `cssWidth` CSS px wide) with `markup` drawn on it, as a PNG. */
export async function drawMarkup(png: Uint8Array, markup: Markup, cssWidth: number): Promise<Uint8Array> {
  const image = await createImageBitmap(new Blob([png as BlobPart], { type: "image/png" }));
  const canvas = new OffscreenCanvas(image.width, image.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2D canvas to draw the markup on");
  ctx.drawImage(image, 0, 0);
  const scale = cssWidth > 0 ? image.width / cssWidth : 1;
  const { boxes, arrows } = scaleMarkup(markup, scale);
  ctx.strokeStyle = MARKUP_COLOUR;
  ctx.lineWidth = 2 * scale;
  ctx.lineCap = "round";
  for (const b of boxes) ctx.strokeRect(b.x, b.y, b.w, b.h);
  for (const a of arrows) {
    ctx.beginPath();
    ctx.moveTo(a.x1, a.y1);
    ctx.lineTo(a.x2, a.y2);
    for (const [x, y] of arrowHead(a, 8 * scale)) {
      ctx.moveTo(a.x2, a.y2);
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  return new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
}

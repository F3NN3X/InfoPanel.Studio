import { putFitted, type ImageStoreOptions } from "./images";

/**
 * Reference images on a note (4.4): a picture pasted or dropped on the note composer, kept in the image store. The store takes PNGs, so
 * any other picture the browser can read is redrawn as one first.
 */

/** The most bytes of a picture read (before it is scaled down to the store's caps): a larger file is refused, not decoded. */
export const REFERENCE_READ_MAX = 10 * 1024 * 1024;

/** The pictures among `files` (a paste's or a drop's). */
export const imagesIn = (files: Iterable<File>): File[] => [...files].filter((f) => f.type.startsWith("image/"));

/** `file` as PNG bytes: a PNG as it is, any other picture redrawn on a canvas. */
export async function pngOf(file: Blob): Promise<Uint8Array> {
  if (file.size > REFERENCE_READ_MAX) throw new Error(`the picture is ${Math.round(file.size / 1024 / 1024)} MB, over ${REFERENCE_READ_MAX / 1024 / 1024} MB`);
  if (file.type === "image/png") return new Uint8Array(await file.arrayBuffer());
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
    return new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
  } finally {
    bitmap.close();
  }
}

/** Keeps a picture in the image store, scaled down to its caps if it is over them; its name (a hash). */
export async function keepReference(file: Blob, opts?: ImageStoreOptions): Promise<string> {
  return (await putFitted(await pngOf(file), opts)).hash;
}

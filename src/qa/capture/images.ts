import { NOTES_HEADER } from "@/qa/engine/notes-file";
import { DEV_IMAGES_ENDPOINT, EDGE_MAX, fromBase64, IMAGE_MAX_BYTES, imageProblem, IMAGES_ENDPOINT, isImageHash, pngSize, toBase64, type StoredImage } from "./caps";

/**
 * The page's image store: a frame as captured (a proposal's after image) and, from the notes, before and reference images, each kept
 * once by its content hash. In the app it is the server's (`/api/qa/images`, the data folder); under `npm run dev` the Vite writer's
 * (images-dev.ts, the repo's git-ignored src/qa/data/images). Every request carries the notes' header, as the channel's do.
 */

export interface ImageStoreOptions {
  /** `import.meta.env.DEV`: the Vite writer is there. */
  dev?: boolean;
  fetch?: typeof fetch;
  /** How `putFitted` scales a picture down (the browser's by default). */
  scale?: Scale;
}

/** `png` redrawn at `width` × `height` px, as a PNG. */
export type Scale = (png: Uint8Array, width: number, height: number) => Promise<Uint8Array>;

/** The most pixels a capture is scaled from: a header can say anything, and a bitmap of it is real memory. */
const PIXELS_MAX = 40_000_000;

/** The browser's `Scale`: a bitmap resized as it is decoded, drawn on an offscreen canvas and encoded again. */
export const browserScale: Scale = async (png, width, height) => {
  const bitmap = await createImageBitmap(new Blob([png as BlobPart], { type: "image/png" }), { resizeWidth: width, resizeHeight: height, resizeQuality: "high" });
  try {
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
    return new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
  } finally {
    bitmap.close();
  }
};

/** A picture within the caps, and how much smaller than the capture it is (its width over the capture's; 1: as taken). */
export interface Fitted {
  png: Uint8Array;
  scale: number;
}

/**
 * `png` held to the caps by scaling it down, keeping its aspect: at most `EDGE_MAX` px on its long edge and `IMAGE_MAX_BYTES`, as small
 * a step down as that takes. A capture is CSS px × DPR, so a wide frame on a scaled screen is past the edge cap with nothing wrong in it;
 * the store refuses what is over, this makes it fit first. One that fits already is itself; not a PNG, or past what is read
 * (`PIXELS_MAX`), or still over the byte cap after six steps: throws.
 */
export async function fitImage(png: Uint8Array, scale: Scale = browserScale): Promise<Fitted> {
  const size = pngSize(png);
  if (!size) throw new Error("the image is not a PNG");
  const edge = Math.max(size.width, size.height);
  if (png.length <= IMAGE_MAX_BYTES && edge <= EDGE_MAX) return { png, scale: 1 };
  if (size.width * size.height > PIXELS_MAX) throw new Error(`the image is ${size.width}x${size.height} px, too large to scale`);
  let k = Math.min(1, EDGE_MAX / edge);
  // PNG size goes roughly with the pixel count
  if (png.length > IMAGE_MAX_BYTES) k = Math.min(k, Math.sqrt(IMAGE_MAX_BYTES / png.length) * 0.9);
  for (let step = 0; step < 6; step++, k *= 0.8) {
    const [width, height] = [Math.max(1, Math.round(size.width * k)), Math.max(1, Math.round(size.height * k))];
    const out = await scale(png, width, height);
    if (out.length <= IMAGE_MAX_BYTES) return { png: out, scale: width / size.width };
  }
  throw new Error(`the image is still over ${IMAGE_MAX_BYTES} bytes scaled down`);
}

const endpointOf = (dev: boolean) => (dev ? DEV_IMAGES_ENDPOINT : IMAGES_ENDPOINT);

/** Keeps a PNG; what the store kept. One that breaks a cap is refused here first, with why. */
export async function putImage(png: Uint8Array, { dev = import.meta.env.DEV, fetch: get = fetch }: ImageStoreOptions = {}): Promise<StoredImage> {
  const problem = imageProblem(png);
  if (problem) throw new Error(problem);
  const res = await get(endpointOf(dev), { method: "POST", cache: "no-store", headers: { [NOTES_HEADER]: "1", "Content-Type": "application/json" }, body: JSON.stringify({ png: toBase64(png) }) });
  if (!res.ok) throw new Error((await res.text()) || `the image store answered ${res.status}`);
  return (await res.json()) as StoredImage;
}

/** Keeps a PNG scaled down to the caps if it is over them (`fitImage`); what the store kept, and its `scale` (1: as taken). */
export async function putFitted(png: Uint8Array, opts: ImageStoreOptions = {}): Promise<StoredImage & { scale: number }> {
  const fitted = await fitImage(png, opts.scale);
  return { ...(await putImage(fitted.png, opts)), scale: fitted.scale };
}

/** The PNG named `hash`. */
export async function getImage(hash: string, { dev = import.meta.env.DEV, fetch: get = fetch }: ImageStoreOptions = {}): Promise<Uint8Array> {
  if (!isImageHash(hash)) throw new Error(`${hash} is not an image's name`);
  const res = await get(`${endpointOf(dev)}/${hash}`, { headers: { [NOTES_HEADER]: "1" } });
  if (!res.ok) throw new Error((await res.text()) || `the image store answered ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** The images `hashes` name, base64 by hash, for an export of the notes; one the store no longer has is left out. */
export async function exportImages(hashes: Iterable<string>, opts: ImageStoreOptions = {}): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const hash of new Set(hashes)) {
    try {
      out[hash] = toBase64(await getImage(hash, opts));
    } catch {
      // gone from the store: the note keeps its hash, the export has no image for it
    }
  }
  return out;
}

/** Keeps an export's images; the hashes kept. One whose bytes are not what its name says is refused. */
export async function importImages(images: Readonly<Record<string, string>>, opts: ImageStoreOptions = {}): Promise<string[]> {
  const kept: string[] = [];
  for (const [hash, data] of Object.entries(images)) {
    const stored = await putImage(fromBase64(data), opts);
    if (stored.hash !== hash) throw new Error(`the image named ${hash.slice(0, 8)} is another image (${stored.hash.slice(0, 8)})`);
    kept.push(hash);
  }
  return kept;
}

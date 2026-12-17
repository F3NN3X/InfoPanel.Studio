/**
 * Widget QA's image caps and checks, the same as the app server's (sidegrid-server qa_images.rs; both hold
 * tests/fixtures/qa/image-caps.json): an image is a PNG, at most `EDGE_MAX` px on its long edge and `IMAGE_MAX_BYTES`; a note holds at
 * most `REFERENCES_MAX` reference images; the folder warns past `FOLDER_WARN_BYTES` and refuses a new image past `FOLDER_MAX_BYTES`.
 * Pure, so the page and the dev server's writer (images-dev.ts, Node) share it. An image over a cap is scaled down by the page before it is
 * kept (images.ts `fitImage`), never refused for its size alone; the store refuses what is still over.
 */

export const EDGE_MAX = 1920;
export const IMAGE_MAX_BYTES = 1024 * 1024;
export const REFERENCES_MAX = 4;
export const FOLDER_MAX_BYTES = 50 * 1024 * 1024;
export const FOLDER_WARN_BYTES = 40 * 1024 * 1024;

/** Where the page keeps images: the app server's route, or under `npm run dev` the Vite writer (images-dev.ts). */
export const IMAGES_ENDPOINT = "/api/qa/images";
export const DEV_IMAGES_ENDPOINT = "/__qa/images";

/** An image as the store keeps it, named by its content's SHA-256. */
export interface StoredImage {
  hash: string;
  bytes: number;
  width: number;
  height: number;
  /** The folder is nearly full. */
  warning?: string;
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A PNG's size from its header; not a PNG: `undefined`. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes.length < 24 || SIGNATURE.some((b, i) => bytes[i] !== b) || String.fromCharCode(...bytes.slice(12, 16)) !== "IHDR") return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const [width, height] = [view.getUint32(16), view.getUint32(20)];
  return width > 0 && height > 0 ? { width, height } : undefined;
}

/** Whether `bytes` are PNG chunks from the signature to an `IEND` that ends them: `IHDR` first, some `IDAT`, nothing after (qa_images.rs `png_whole`). */
export function pngWhole(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = SIGNATURE.length;
  let first = true;
  let data = false;
  while (at + 8 <= bytes.length) {
    const end = at + 12 + view.getUint32(at);
    const name = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (first !== (name === "IHDR") || end > bytes.length) return false;
    data ||= name === "IDAT";
    if (name === "IEND") return data && end === bytes.length;
    first = false;
    at = end;
  }
  return false;
}

/** What is wrong with an image as stored; none: `undefined`. */
export function imageProblem(bytes: Uint8Array): string | undefined {
  if (bytes.length > IMAGE_MAX_BYTES) return `the image is ${bytes.length} bytes, over ${IMAGE_MAX_BYTES}`;
  const size = pngSize(bytes);
  if (!size) return "the image is not a PNG";
  if (Math.max(size.width, size.height) > EDGE_MAX) return `the image is ${size.width}x${size.height} px, over ${EDGE_MAX} px on its long edge`;
  return pngWhole(bytes) ? undefined : "the image is not a whole PNG";
}

/** What is wrong with `count` reference images on one note; none: `undefined`. */
export const referencesProblem = (count: number): string | undefined => (count > REFERENCES_MAX ? `${count} reference images, over ${REFERENCES_MAX} on a note` : undefined);

const mb = (b: number) => Math.floor(b / (1024 * 1024));

/**
 * The folder at `bytes` once a new image is in, and after the oldest images no note holds have gone to make room: `refused` past its
 * cap, `warning` near it.
 */
export function folderProblem(bytes: number): { refused?: string; warning?: string } {
  if (bytes > FOLDER_MAX_BYTES) return { refused: `Widget QA's images would take ${mb(bytes)} MB, over ${mb(FOLDER_MAX_BYTES)} MB, and every image kept is held by a note or a waiting proposal: delete notes you are done with, or reject proposals, and try again` };
  if (bytes > FOLDER_WARN_BYTES) return { warning: `Widget QA's images take ${mb(bytes)} MB of ${mb(FOLDER_MAX_BYTES)} MB: at ${mb(FOLDER_MAX_BYTES)} MB the oldest images no note holds are removed to make room` };
  return {};
}

/** Every image name (64 lowercase hex digits) in `text`: how a note or a proposal holds an image, whatever field it is in (qa_images.rs `hashes_in`). */
export const hashesIn = (text: string): Set<string> => new Set(text.match(/(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/g) ?? []);

/** An image's name: its SHA-256, 64 lowercase hex digits. */
export const isImageHash = (s: string): boolean => /^[0-9a-f]{64}$/.test(s);

/** Bytes as base64, and back (an export carries images so; `qa_shot` and the relay too). */
export function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export function fromBase64(text: string): Uint8Array {
  const raw = atob(text);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

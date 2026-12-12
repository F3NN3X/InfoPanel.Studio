import { NOTES_HEADER } from "@/qa/engine/notes-file";
import { DEV_IMAGES_ENDPOINT, fromBase64, imageProblem, IMAGES_ENDPOINT, isImageHash, toBase64, type StoredImage } from "./caps";

/**
 * The page's image store: a frame as captured (a proposal's after image) and, from the notes, before and reference images, each kept
 * once by its content hash. In the app it is the server's (`/api/qa/images`, the data folder); under `npm run dev` the Vite writer's
 * (images-dev.ts, the repo's git-ignored src/qa/data/images). Every request carries the notes' header, as the channel's do.
 */

export interface ImageStoreOptions {
  /** `import.meta.env.DEV`: the Vite writer is there. */
  dev?: boolean;
  fetch?: typeof fetch;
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

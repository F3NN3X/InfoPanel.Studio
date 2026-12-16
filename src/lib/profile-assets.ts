/**
 * The images a profile file carries (pinned layer P5, decision 9): a screen's images (rail icons and logos, backgrounds,
 * a Status Bar logo) live in the asset store and the profile names them by id. On export the images it names are written
 * into the file as base64, smallest first, while the file stays within the import's 5 MB; on import each goes through the
 * server's upload (which sniffs it and sanitises an SVG), and the profile is pointed at the id it got. Videos and fonts
 * stay out: they are too big for a file the import reads whole.
 */
import { uploadBytes } from "./assets";

/** An image in a profile file: its asset id where it was exported, its type, and its bytes as base64. */
export interface BundledAsset {
  id: string;
  type: string;
  data: string;
}

/** The image types a profile file carries, by the extension of an asset id. */
const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  svg: "image/svg+xml",
};

/** An image asset's id: 64 lowercase hex digits and an image extension, not part of a longer run. */
const IMAGE_ID = /(?<![0-9a-f])[0-9a-f]{64}\.(png|jpg|gif|webp|avif|bmp|ico|svg)(?![a-z0-9])/g;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** The image assets a profile names (in a URL, an icon or a setting), each once, in order. */
export function profileAssetIds(profile: unknown): string[] {
  return [...new Set(JSON.stringify(profile).match(IMAGE_ID) ?? [])];
}

const toBase64 = (bytes: Uint8Array): string => {
  let s = "";
  for (let k = 0; k < bytes.length; k += 0x8000) s += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
  return btoa(s);
};
const fromBase64 = (data: string): Uint8Array => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));

/** What reading an image gave: its bytes, "large" when it has more than the most that can fit, "gone" when the server has it no more, undefined when it couldn't be read. */
type ImageRead = Uint8Array | "large" | "gone" | undefined;

/** How long the server may take to answer for an image; the first time it takes longer ends the reading. */
const ANSWER_TIMEOUT_MS = 15_000;

/** An asset's bytes from the server. One of more than `most` bytes is not downloaded, and one with none is no image. */
async function readAsset(id: string, most: number, signal: AbortSignal): Promise<ImageRead> {
  // Only the wait for an answer is limited: a slow download goes on, until `signal` stops it.
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(new DOMException("No answer", "TimeoutError")), ANSWER_TIMEOUT_MS);
  const res = await fetch(`/api/assets/${encodeURIComponent(id)}`, { signal: AbortSignal.any([signal, late.signal]) }).finally(() => clearTimeout(timer));
  if (res.status === 404) return "gone";
  if (!res.ok) return undefined;
  if (Number(res.headers.get("Content-Length")) > most) {
    await res.body?.cancel();
    return "large";
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  return bytes.length ? bytes : undefined;
}

/** What an image costs in the file's text besides its base64: its id, type and the JSON around them, as the file prints it (two spaces a level, the entry two levels in, a comma and a line break after it). */
const entryCost = (id: string): number => {
  const lines = JSON.stringify({ id, type: IMAGE_TYPES[id.slice(65)], data: "" }, null, 2).split("\n");
  return lines.reduce((sum, line) => sum + 4 + line.length + 1, 1);
};

/** What the list costs besides its entries: its key and brackets, less the comma the last entry doesn't have. */
const LIST_COST = JSON.stringify({ a: 0, assets: [0] }, null, 2).length - JSON.stringify({ a: 0 }, null, 2).length - "\n    0,".length;

/** Images read at once. */
const READS = 4;

/** How many of a screen's images its file doesn't carry, by why. */
export interface LeftOut {
  /** Too large for the room in the file. */
  left: number;
  /** The read failed: another try may get them. */
  unread: number;
  /** No longer on the server. */
  gone: number;
}

/**
 * The images `ids` names, as a file carries them, within `budget` characters of the file's text: those that take the
 * least of it first (the first named of two the same), so the most icons fit. A few are read at a time, and only the
 * ones that fit so far are held: the largest gives way to a smaller one. Once `signal` aborts or a read fails
 * with a TimeoutError (the server doesn't answer), the rest count as unread.
 */
export async function bundleAssets(
  ids: readonly string[],
  budget: number,
  read: (id: string, most: number, signal: AbortSignal) => Promise<ImageRead> = readAsset,
  signal?: AbortSignal,
): Promise<{ assets: BundledAsset[] } & LeftOut> {
  const late = new AbortController();
  const stop = signal ? AbortSignal.any([signal, late.signal]) : late.signal;
  const most = Math.floor(budget / 4) * 3;
  const kept: { id: string; at: number; cost: number; bytes: Uint8Array }[] = [];
  let room = budget - LIST_COST;
  let unread = 0;
  let gone = 0;
  const next = ids.entries();
  const reader = async () => {
    for (const [at, id] of next) {
      if (stop.aborted) {
        unread++;
        continue;
      }
      const bytes = await read(id, most, stop).catch((e: Error | undefined) => {
        if (e?.name === "TimeoutError") late.abort();
        return undefined;
      });
      if (bytes === undefined) unread++;
      else if (bytes === "gone") gone++;
      else if (bytes !== "large") {
        const cost = Math.ceil(bytes.length / 3) * 4 + entryCost(id);
        kept.push({ id, at, cost, bytes });
        kept.sort((a, b) => a.cost - b.cost || a.at - b.at);
        room -= cost;
        while (room < 0 && kept.length) room += kept.pop()!.cost;
      }
    }
  };
  await Promise.all(Array.from({ length: READS }, reader));
  const assets = kept.sort((a, b) => a.at - b.at).map(({ id, bytes }) => ({ id, type: IMAGE_TYPES[id.slice(65)], data: toBase64(bytes) }));
  return { assets, left: ids.length - assets.length - unread - gone, unread, gone };
}

/** A file's `assets`, guarded: an entry with an image id, the type its extension names and base64 data; anything else is dropped. */
export function readBundled(raw: unknown): BundledAsset[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((a): BundledAsset[] => {
    if (typeof a !== "object" || a === null) return [];
    const { id, type, data } = a as Record<string, unknown>;
    if (typeof id !== "string" || typeof data !== "string" || !new RegExp(`^${IMAGE_ID.source}$`).test(id) || type !== IMAGE_TYPES[id.slice(65)] || !BASE64.test(data)) return [];
    return [{ id, type, data }];
  });
}

/**
 * The file's images stored on this server and `profile` pointed at the ids they got (the same, unless the server's copy
 * differs: an SVG it sanitised). Only images the profile names are stored. `failed` counts the ones the server refused;
 * the profile keeps their old ids, which draw nothing here.
 */
export async function restoreAssets<T>(profile: T, assets: readonly BundledAsset[], upload: typeof uploadBytes = uploadBytes): Promise<{ profile: T; failed: number }> {
  const named = new Set(profileAssetIds(profile));
  let text = JSON.stringify(profile);
  let failed = 0;
  for (const a of assets.filter((x) => named.has(x.id))) {
    try {
      const stored = await upload(fromBase64(a.data), a.type);
      if (stored.id !== a.id) text = text.split(a.id).join(stored.id);
    } catch {
      failed++;
    }
  }
  return { profile: JSON.parse(text) as T, failed };
}

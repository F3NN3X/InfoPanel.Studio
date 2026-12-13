import { captureFrame, capturePathHere, type Capture } from "@/qa/capture";
import { putFitted } from "@/qa/capture/images";
import { noteExtras, noteText, writtenNote, type Note, type NoteTweak, type SeenOn, type TweakChange } from "@/qa/engine";
import { NOTE_MAX, TWEAK_CHANGES_MAX } from "@/qa/engine/notes-file";

/** The one-line diff: `num: font-size 14 → 18 px; card: gap 4 → 2 px`. */
export function tweakDiff(changes: readonly TweakChange[]): string {
  return changes
    .map((c) => {
      if (c.property === "hidden") return `${c.part}: ${c.to}`;
      const unit = c.to.endsWith(" px") && c.from.endsWith(" px") ? " px" : "";
      const strip = (v: string) => (unit ? v.slice(0, -3) : v);
      return `${c.part}: ${c.property} ${strip(c.from)} → ${strip(c.to)}${unit}`;
    })
    .join("; ");
}

/** What a tweak note says in words: the diff, and that it is the result wanted, not CSS to paste (4.3). */
export const tweakText = (changes: readonly TweakChange[], pictures: string): string =>
  `Tweak, the result I want drawn on the frame, not CSS to paste: build it in the widget's own tokens and settings. ${tweakDiff(changes)}.${pictures ? ` ${pictures}` : ""}`;

/** A note as `tweakNote` writes it: always the object form, with its tweak. */
export type TweakNote = { text: string; status?: "open" | "fixed"; at?: string; tweak: NoteTweak };

/**
 * The note a saved tweak makes on a frame's span: its text (added after what a note there already says: one note per span), open again,
 * with `tweak` (the changes and the pictures). Where the span has a note, its `at` stays unless the frame says where it was seen.
 */
export function tweakNote(was: Note | undefined, changes: readonly TweakChange[], images: Pick<NoteTweak, "before" | "after">, pictures: string, seen?: SeenOn): TweakNote {
  const said = was ? noteText(was).trim() : "";
  const text = (said ? `${said}\n\n${tweakText(changes, pictures)}` : tweakText(changes, pictures)).slice(0, NOTE_MAX);
  const tweak: NoteTweak = { changes: changes.slice(0, TWEAK_CHANGES_MAX), ...(images.before ? { before: images.before } : {}), ...(images.after ? { after: images.after } : {}) };
  return writtenNote(text, "open", was, seen, { ...(was ? noteExtras(was) : {}), tweak }) as TweakNote;
}

/** What the pictures of a saved tweak are: kept (`before`, `after`) or why one is not. */
export interface TweakPictures {
  before?: string;
  after?: string;
  /** In words, for the note: which pictures it holds, or why not. */
  said: string;
}

interface PictureDeps {
  capture: (frameKey: string) => Promise<Capture>;
  put: (png: Uint8Array) => Promise<{ hash: string }>;
  /** The path a capture takes here (`capturePathHere`). */
  path: () => string | undefined;
}

/**
 * The before and after pictures of a frame the tweaks are on, through `captureFrame`: the after is taken first, with the tweaks drawn,
 * then `release` puts them back (it always runs) and the before is taken. Only the desktop app's QA window draws the tweaks in a picture:
 * the dev server's capture draws a second copy of the page from its address, so there the after is left out, and the note says so.
 */
export async function tweakPictures(frameKey: string, release: () => Promise<void> | void, deps: PictureDeps): Promise<TweakPictures> {
  const keep = async (shot: Capture): Promise<string | undefined> => (shot.ok ? (await deps.put(shot.png).catch(() => undefined))?.hash : undefined);
  const drawsTweaks = deps.path() === "native";
  let after: string | undefined;
  try {
    if (drawsTweaks) after = await keep(await deps.capture(frameKey));
  } finally {
    await release();
  }
  const shot = await deps.capture(frameKey);
  const before = await keep(shot);
  const said = before && after ? "Pictures: the frame before, and with the tweak drawn." : before ? "Picture: the frame before; this page cannot draw the tweak in a picture." : `No pictures: ${shot.ok ? "the frame could not be kept" : shot.why}.`;
  return { ...(before ? { before } : {}), ...(after ? { after } : {}), said };
}

/** `tweakPictures` with the page's own capture and image store. */
export const takeTweakPictures = (frameKey: string, release: () => Promise<void> | void): Promise<TweakPictures> =>
  tweakPictures(frameKey, release, { capture: (key) => captureFrame(key), put: (png) => putFitted(png), path: () => capturePathHere() });

import { toBase64 } from "./caps";
import { CAPTURE_MS } from "./host";
import type { Capture } from "./index";

/**
 * `qa_shot`'s images (4.6): the frames asked for, or the flagged ones of what the page shows, each captured (`captureFrame`) and sent to
 * the server as base64, which scales them down to fit the MCP result together and returns them as image content (sidegrid-server qa_mcp.rs
 * `shot_result`). A frame with no image says why. A call has a time budget (its command's `expiresAt`): the frames taken by then are
 * returned, and each left over says so, rather than the call timing out with none.
 */

export interface Shot {
  frameKey: string;
  width?: number;
  height?: number;
  dpr?: number;
  path?: string;
  /** The PNG, base64: the server takes it out of the JSON. */
  png?: string;
  none?: string;
}

/** The least time a capture is started with, and what the page keeps back from a command's deadline to post its answer. */
export const CAPTURE_MIN_MS = 1_000;
export const ANSWER_MARGIN_MS = 4_000;
export const TIME_UP = "left out: the call's time ran out before this frame; ask for it on its own";

/** The deadline a command gives its captures (`until`, ms on `Date.now`): its `expiresAt` less the margin to answer; none given: none. */
export const deadlineOf = (expiresAt: number | undefined): number | undefined => (expiresAt === undefined ? undefined : expiresAt - ANSWER_MARGIN_MS);

/** How long the next capture may take: `CAPTURE_MS`, or what is left before `until`; under `CAPTURE_MIN_MS` left: `undefined` (leave it out). */
export function captureBudget(until: number | undefined, now: () => number = Date.now): number | undefined {
  const left = until === undefined ? CAPTURE_MS : Math.min(CAPTURE_MS, until - now());
  return left >= CAPTURE_MIN_MS ? left : undefined;
}

/** The frames shot when none are asked for. */
export const SHOT_DEFAULT = 4;
/** The most base64 one result carries, well under what the relay takes (sidegrid-server qa_channel.rs `RESULT_MAX_BYTES`). */
export const SHOTS_MAX_BYTES = 900 * 1024;

/** The frames to shoot: those asked for (`frames`, as drawn), else the flagged ones shown, else the first shown; at most `SHOT_DEFAULT` unasked. */
export function shotKeys(asked: unknown, flagged: readonly { frameKey: string }[], shown: readonly { key: string }[]): string[] {
  if (Array.isArray(asked)) return asked.filter((k): k is string => typeof k === "string");
  const keys = new Set(shown.map((f) => f.key));
  const hit = [...new Set(flagged.map((f) => f.frameKey))].filter((k) => keys.has(k));
  return (hit.length ? hit : [...keys]).slice(0, SHOT_DEFAULT);
}

/**
 * Each frame of `keys` captured; past `SHOTS_MAX_BYTES` together, a frame's image is left out and says so, and so is each frame the
 * deadline `until` leaves no time for.
 */
export async function shotsOf(keys: readonly string[], capture: (frameKey: string, timeoutMs?: number) => Promise<Capture>, until?: number, now: () => number = Date.now): Promise<Shot[]> {
  const shots: Shot[] = [];
  let bytes = 0;
  for (const frameKey of keys) {
    const budget = captureBudget(until, now);
    if (budget === undefined) {
      shots.push({ frameKey, none: TIME_UP });
      continue;
    }
    const shot = await capture(frameKey, budget);
    if (!shot.ok) {
      shots.push({ frameKey, none: shot.why });
      continue;
    }
    const png = toBase64(shot.png);
    const base = { frameKey, width: shot.width, height: shot.height, dpr: shot.dpr, path: shot.path };
    if (bytes + png.length > SHOTS_MAX_BYTES) {
      shots.push({ ...base, none: "left out: the frames before it fill the page's answer; ask for it on its own" });
      continue;
    }
    bytes += png.length;
    shots.push({ ...base, png });
  }
  return shots;
}

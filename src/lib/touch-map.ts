/**
 * The touch types and their guards, split from pinned.ts so keys.ts and pinned.ts no longer import each other: a touch
 * action, a gesture's map, a slot or key icon, and the page moves a copied profile needs. pinned.ts re-exports them.
 */

/**
 * What a touch does (decision 10): a page, the profile picker, the page lock, an existing guarded route, or a command (P7's
 * runner). `confirm` on a command asks for a hold before it runs, unless the gesture was a hold; OBS's go live always does.
 */
export type TouchAction =
  | { op: "page"; to: string }
  | { op: "profile-picker" }
  | { op: "lock" }
  | { op: "audio"; body: Record<string, unknown> }
  | { op: "obs"; body: Record<string, unknown> }
  | { op: "media"; key: MediaKey }
  | { op: "run"; command: string; confirm?: boolean };
export type MediaKey = "play-pause" | "next" | "previous";
const MEDIA_KEYS: readonly MediaKey[] = ["play-pause", "next", "previous"];

export type TouchGesture = "tap" | "hold" | "doubleTap";
const GESTURES: readonly TouchGesture[] = ["tap", "hold", "doubleTap"];
export type TouchMap = Partial<Record<TouchGesture, TouchAction>>;

/** A slot's icon: from the icon set, an image in the asset store (`/api/assets` id), an app's icon, or text. */
export type RailIcon =
  | { from: "set"; name: string }
  | { from: "image"; asset: string }
  | { from: "app"; exe: string; asset?: string }
  | { from: "text"; text: string };

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const text = (v: unknown): v is string => typeof v === "string" && v !== "";

/** A stored touch action, or undefined for an unknown one (or a page that is gone, when `pages` is given). */
export function normalizeTouchAction(raw: unknown, pages?: ReadonlySet<string>): TouchAction | undefined {
  if (!isRecord(raw)) return undefined;
  switch (raw.op) {
    case "page":
      return text(raw.to) && (raw.to === "next" || raw.to === "prev" || !pages || pages.has(raw.to)) ? { op: "page", to: raw.to } : undefined;
    case "profile-picker":
    case "lock":
      return { op: raw.op };
    case "audio":
    case "obs":
      return isRecord(raw.body) && text(raw.body.op) ? { op: raw.op, body: raw.body } : undefined;
    case "media":
      return MEDIA_KEYS.includes(raw.key as MediaKey) ? { op: "media", key: raw.key as MediaKey } : undefined;
    case "run":
      return text(raw.command) && raw.command.trim() ? { op: "run", command: raw.command, ...(raw.confirm === true ? { confirm: true } : {}) } : undefined;
    default:
      return undefined;
  }
}

/** A stored touch map: its known gestures with a known action; none left = undefined. */
export function normalizeTouchMap(raw: unknown, pages?: ReadonlySet<string>): TouchMap | undefined {
  if (!isRecord(raw)) return undefined;
  const kept = GESTURES.flatMap((g) => {
    const action = normalizeTouchAction(raw[g], pages);
    return action ? [[g, action] as const] : [];
  });
  return kept.length ? Object.fromEntries(kept) : undefined;
}

/** A stored slot or key icon, or undefined for one that isn't (an unknown source, no name). */
export function normalizeRailIcon(raw: unknown): RailIcon | undefined {
  if (!isRecord(raw)) return undefined;
  if (raw.from === "set" && text(raw.name)) return { from: "set", name: raw.name };
  if (raw.from === "image" && text(raw.asset)) return { from: "image", asset: raw.asset };
  if (raw.from === "app" && text(raw.exe)) return { from: "app", exe: raw.exe, ...(text(raw.asset) ? { asset: raw.asset } : {}) };
  if (raw.from === "text" && text(raw.text)) return { from: "text", text: raw.text };
  return undefined;
}

export const movedAction = (a: TouchAction, ids: ReadonlyMap<string, string>): TouchAction => (a.op === "page" && ids.has(a.to) ? { ...a, to: ids.get(a.to)! } : a);

/** A touch map with its page actions moved to new page ids (a profile copied with fresh ids). */
export function remapTouchPages(touch: TouchMap | undefined, ids: ReadonlyMap<string, string>): TouchMap | undefined {
  if (!touch) return touch;
  return Object.fromEntries(Object.entries(touch).map(([g, a]) => [g, movedAction(a, ids)])) as TouchMap;
}

import type { DashboardConfig } from "@/lib/layout";

// localStorage is scoped to the server origin. Never share a key between
// windows, even duplicated tabs (which start with cloned sessionStorage).
const prefix = "infopanel-dashboard:draft:v1:";

export interface Draft {
  key: string;
  /** The hash of the server copy the draft was built on. */
  base: string | null;
  config: DashboardConfig;
  time: number;
  /**
   * The Settings revision the draft holds: every Settings change up to it is in the draft, those applied on top of `base`
   * included. With `base`, the server can tell at a save whether the changes since are all the draft lacks. Absent in a
   * draft an older Studio wrote, or one written before the window had a revision.
   */
  rev?: number | null;
  /** The Settings revision the copy `base` names was at. Other than `rev`, the draft took changes past it, or lacks some. */
  baseRev?: number | null;
  /** Found when the drafts are read, never stored: the server still keeps every Settings change since `rev` (`lineageOf`). */
  lineage?: boolean;
}

export function newDraftKey() {
  return prefix + crypto.getRandomValues(new Uint32Array(4)).join("-");
}

/** This window's unsaved copies by draft key, also when storage refused the draft: what they name is in use. */
const unsaved = new Map<string, DashboardConfig>();

export function writeDraft(key: string, base: string | null, config: DashboardConfig, rev: number | null = null, baseRev: number | null = null): boolean {
  unsaved.set(key, config);
  try {
    localStorage.setItem(key, JSON.stringify({ base, config, time: Date.now(), rev, baseRev }));
    return true;
  } catch {
    return false;
  }
}

export function drafts(): Draft[] {
  const found: Draft[] = [];
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(prefix)) continue;
    try {
      const record = JSON.parse(localStorage.getItem(key) ?? "null");
      if (Array.isArray(record?.config?.profiles) && typeof record.time === "number") found.push({ ...record, key, lineage: false });
    } catch {
      // Leave damaged entries intact without hiding other recoverable drafts.
    }
  }
  return found.sort((a, b) => b.time - a.time);
}

/** The text of this window's unsaved copies alone. */
export const ownDraftTexts = (): string => [...unsaved.values()].map((config) => JSON.stringify(config)).join("\n");

/**
 * The text of every unsaved copy this browser has: this window's, and every stored draft, damaged ones included. What it
 * names (an uploaded file) is in use. Throws when the drafts can't be read: what they name is unknown then.
 */
export function draftTexts(): string {
  const stored = typeof localStorage === "undefined" ? [] : Object.keys(localStorage).filter((key) => key.startsWith(prefix));
  return [ownDraftTexts(), ...stored.map((key) => localStorage.getItem(key))].join("\n");
}

// Only the editor that owns a key can unconditionally clear it. When
// recovering another window's draft, leave subsequent edits untouched.
export function clearDraft(key: string, snapshot?: Draft): boolean {
  if (!snapshot) unsaved.delete(key);
  try {
    if (snapshot) {
      const current = JSON.parse(localStorage.getItem(key) ?? "null");
      if (current?.time !== snapshot.time || JSON.stringify(current.config) !== JSON.stringify(snapshot.config)) return true;
    }
    localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/** A config's content as text with its keys sorted, so two copies compare equal whatever their key order. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v
  );
}

/**
 * The drafts still holding something `server` (the copy just read) lacks. A draft whose content the server copy already
 * holds (its save landed, but the window closed before the answer) is removed instead of being offered: there is
 * nothing in it to restore or export.
 */
export function settleDrafts(found: Draft[], server: DashboardConfig): Draft[] {
  const saved = canonical(server);
  return found.filter((draft) => !(canonical(draft.config) === saved && clearDraft(draft.key, draft)));
}

/**
 * Whether the draft holds exactly the Settings its own base does, so that a server copy with that hash has nothing the
 * draft lacks, whatever its revisions are now (a restart renumbers them). The hash alone does not say so: a save can be
 * stored with Settings changes the editor did not have, and a setting changed and changed back gives the same bytes over
 * a draft that took only the first change. A draft that names no revisions is only known to when it was built on an empty
 * server.
 */
export function holdsItsBase(draft: Pick<Draft, "base" | "rev" | "baseRev">): boolean {
  if (draft.base === "empty") return true;
  return typeof draft.rev === "number" && draft.rev === draft.baseRev;
}

/** Whether `draft` can be restored over the server copy whose hash is `base`: as it is, or through its lineage. */
export function restorable(draft: Draft, base: string | undefined): boolean {
  return !!base && !!draft.base && ((draft.base === base && holdsItsBase(draft)) || draft.lineage === true);
}

/**
 * Whether `draft`, which the server copy whose hash is `base` may hold Settings changes beyond, may be offered for restore
 * through the changes made since it: it names its base and revision, and the server still keeps every change after that
 * revision (`settingsSince`: the server's feed, whose `complete` says so; after a restart or past what it keeps, it does
 * not). The save itself is still the server's to accept: it applies those changes again, or refuses the draft (412) when
 * its base is not where they started, as after another editor's save.
 */
export async function lineageOf(draft: Draft, base: string, settingsSince: (rev: number) => Promise<{ complete: boolean }>): Promise<boolean> {
  if (!draft.base || (draft.base === base && holdsItsBase(draft)) || typeof draft.rev !== "number" || !Number.isFinite(draft.rev)) return false;
  return settingsSince(draft.rev).then(
    (feed) => feed.complete,
    () => false
  );
}

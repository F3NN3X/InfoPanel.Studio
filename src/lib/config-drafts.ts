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
  /** Found when the drafts are read, never stored: the server still keeps every Settings change since `rev` (`lineageOf`). */
  lineage?: boolean;
}

export function newDraftKey() {
  return prefix + crypto.getRandomValues(new Uint32Array(4)).join("-");
}

export function writeDraft(key: string, base: string | null, config: DashboardConfig, rev: number | null = null): boolean {
  try {
    localStorage.setItem(key, JSON.stringify({ base, config, time: Date.now(), rev }));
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

// Only the editor that owns a key can unconditionally clear it. When
// recovering another window's draft, leave subsequent edits untouched.
export function clearDraft(key: string, snapshot?: Draft): boolean {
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
 * Whether `draft`, built on another server copy than the one whose hash is `base`, may be offered for restore through the
 * Settings changes made since it: it names its base and revision, and the server still keeps every change after that
 * revision (`settingsSince`: the server's feed, whose `complete` says so; after a restart or past what it keeps, it does
 * not). The save itself is still the server's to accept: it applies those changes again, or refuses the draft (412) when
 * its base is not where they started, as after another editor's save.
 */
export async function lineageOf(draft: Draft, base: string, settingsSince: (rev: number) => Promise<{ complete: boolean }>): Promise<boolean> {
  if (!draft.base || draft.base === base || typeof draft.rev !== "number" || !Number.isFinite(draft.rev)) return false;
  return settingsSince(draft.rev).then(
    (feed) => feed.complete,
    () => false
  );
}

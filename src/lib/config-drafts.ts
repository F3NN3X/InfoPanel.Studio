import type { DashboardConfig } from "@/lib/layout";

// localStorage is scoped to the server origin. Never share a key between
// windows, even duplicated tabs (which start with cloned sessionStorage).
const prefix = "infopanel-dashboard:draft:v1:";

export interface Draft {
  key: string;
  base: string | null;
  config: DashboardConfig;
  time: number;
}

export function newDraftKey() {
  return prefix + crypto.getRandomValues(new Uint32Array(4)).join("-");
}

export function writeDraft(key: string, base: string | null, config: DashboardConfig): boolean {
  try {
    localStorage.setItem(key, JSON.stringify({ base, config, time: Date.now() }));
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
      if (Array.isArray(record?.config?.profiles) && typeof record.time === "number") found.push({ ...record, key });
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

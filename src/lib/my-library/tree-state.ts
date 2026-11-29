/**
 * What the Library's tree remembers between visits: the node last opened and the groups folded shut. Best effort:
 * storage that throws or holds something unknown counts as nothing stored.
 */
import { COLLECTIONS, GROUPS, type CollectionGroup, type CollectionId } from "./model";

export const NODE_KEY = "library.node";
export const GROUPS_KEY = "library.groupsClosed";

type Store = Pick<Storage, "getItem" | "setItem">;

/** Where the Library opens on the first visit. */
export const FIRST_NODE: CollectionId = "yours";

/** The node last opened, or All yours the first time. */
export function readNode(storage?: Store): CollectionId {
  try {
    const id = (storage ?? localStorage).getItem(NODE_KEY);
    return COLLECTIONS.find((c) => c.id === id)?.id ?? FIRST_NODE;
  } catch {
    return FIRST_NODE;
  }
}

export function writeNode(id: CollectionId, storage?: Store): void {
  try {
    (storage ?? localStorage).setItem(NODE_KEY, id);
  } catch {
    // Storage blocked: the Library opens on All yours next time.
  }
}

/** The groups folded shut. */
export function readClosed(storage?: Store): CollectionGroup[] {
  try {
    const raw: unknown = JSON.parse((storage ?? localStorage).getItem(GROUPS_KEY) ?? "[]");
    return Array.isArray(raw) ? GROUPS.filter((g) => raw.includes(g)) : [];
  } catch {
    return [];
  }
}

export function writeClosed(closed: readonly CollectionGroup[], storage?: Store): void {
  try {
    (storage ?? localStorage).setItem(GROUPS_KEY, JSON.stringify(closed));
  } catch {
    // Storage blocked: the groups open again next time.
  }
}

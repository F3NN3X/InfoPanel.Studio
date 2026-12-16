// The Looks a page names that the server can't give right now: their pack or package couldn't be read, or wasn't answered for yet. Not the
// ones it says aren't there: those are gone, and what names them draws Classic. Its own small file: the theme code reads it, and Node tools load that.
const sets: ReadonlySet<string>[] = [];

/** A store's set of them, which it keeps (package-themes.ts, user-packs.ts). */
export function unreadLooks(): Set<string> {
  const ids = new Set<string>();
  sets.push(ids);
  return ids;
}

/** Whether the server can't give the Look `id` right now. */
export const isUnreadLook = (id: unknown): boolean => typeof id === "string" && sets.some((ids) => ids.has(id));

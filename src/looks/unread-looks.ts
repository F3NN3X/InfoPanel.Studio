// The Looks a page names that the server can't give right now: their pack or package couldn't be read, or wasn't answered for yet, or its
// copies wait for the user. Not the ones it says aren't there: those are gone, and what names them draws Classic. Its own small file: the theme
// code reads it, and Node tools load that.
const sets: { ids: ReadonlySet<string>; pending: () => readonly string[] }[] = [];

/** A store's set of them, which it keeps (package-themes.ts, user-packs.ts); `pending` gives the ids whose copies wait, as its list last said. */
export function unreadLooks(pending: () => readonly string[] = () => []): Set<string> {
  const ids = new Set<string>();
  sets.push({ ids, pending });
  return ids;
}

/** Whether the server can't give the Look `id` right now. */
export const isUnreadLook = (id: unknown): boolean => typeof id === "string" && (sets.some(({ ids }) => ids.has(id)) || isWaitingLook(id));

/** Whether that is because its copies wait for the user (a change to it was cut short), which doesn't pass by itself. */
export const isWaitingLook = (id: unknown): boolean => typeof id === "string" && sets.some(({ pending }) => pending().includes(id));

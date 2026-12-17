import { useRef, useState, useSyncExternalStore } from "react";
import { changeCopy, keepCopy, sessionCopy, watchSession } from "@/lib/gauge-studio/session";

/**
 * The working copy of editor `id`, made on first use. The session holds it, not the page: a write that lands while the
 * page is away (the rail) changes it all the same, and the editor that comes back goes on from there. `now` reads it
 * past the last render.
 */
export function useSessionCopy<T>(id: number, make: () => T): { copy: T; now: () => T; change: (change: (copy: T) => T) => void } {
  const [first] = useState(() => {
    const copy = sessionCopy<T>(id) ?? make();
    if (copy) keepCopy(id, copy);
    return copy;
  });
  // A closed editor is still drawn once more, with the copy it had.
  const last = useRef(first);
  const now = () => (last.current = sessionCopy<T>(id) ?? last.current);
  return { copy: useSyncExternalStore(watchSession, now), now, change: (change) => changeCopy(id, change) };
}

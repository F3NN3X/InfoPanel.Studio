// User packs and theme packages can be registered after the page that wears them was drawn: from its cached config, or while the server
// couldn't give their files (user-packs.ts, package-themes.ts). `usePack` hears of each new pack by itself; what is worked out from the
// Looks' tables (sample-cards.ts), which don't say when they change, is worked out again by this. In the kiosk entry, so it holds nothing else.
import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
let version = 0;

/** Calls `heard` whenever user Looks have been registered; returns the unsubscribe. */
export function onLateLooks(heard: () => void): () => void {
  listeners.add(heard);
  return () => void listeners.delete(heard);
}

/** User Looks are registered now, their tables with them. */
export function tellLateLooks(): void {
  version++;
  for (const heard of [...listeners]) heard();
}

/** A number that changes whenever user Looks are registered: read it to draw again, and where a value kept from before would be old. */
export const useLateLooks = (): number => useSyncExternalStore(onLateLooks, () => version, () => version);

import { useEffect, useSyncExternalStore } from "react";
import { ADD_TIP_KEY, BLOCK_TIP_KEY, BUILDER_TIP_KEY, CANVAS_TIP_KEY, DOTS_TIP_KEY, FRAMES_TIP_KEY, GAUGE_EDIT_TIP_KEY, GAUGE_PART_TIP_KEY, GAUGES_TIP_KEY, LIBRARY_TIP_KEY, PAGE_TIP_KEY, SCREEN_ADVANCED_TIP_KEY, SCREEN_PERF_TIP_KEY, SCREEN_SIZE_TIP_KEY, THEME_TIP_KEY, TIPS_KEY } from "./quick-tips";

/**
 * Which tip is shown when several are waiting: one at a time, the one for where the user is first. The Add picker's and the
 * inspector's tips only mount while that panel shows, so they lead; then the canvas's first-edit tip, then the page's and
 * Layers', and Theme's preview tip and the Library's drag tip, which are always there and wait their turn. Dismissing one lets the next show.
 */
export const TIP_ORDER: readonly string[] = [ADD_TIP_KEY, DOTS_TIP_KEY, CANVAS_TIP_KEY, PAGE_TIP_KEY, THEME_TIP_KEY, LIBRARY_TIP_KEY, GAUGES_TIP_KEY, SCREEN_SIZE_TIP_KEY, SCREEN_PERF_TIP_KEY, SCREEN_ADVANCED_TIP_KEY, BUILDER_TIP_KEY, BLOCK_TIP_KEY, GAUGE_EDIT_TIP_KEY, GAUGE_PART_TIP_KEY, FRAMES_TIP_KEY, TIPS_KEY];

const waiting = new Set<string>();
const subs = new Set<() => void>();
const notify = () => {
  for (const f of subs) f();
};
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};

/** The tip whose turn it is among `keys` (in `TIP_ORDER`; a key not in it goes last). */
export function tipInTurn(keys: Iterable<string>): string | undefined {
  const rank = (k: string) => {
    const i = TIP_ORDER.indexOf(k);
    return i < 0 ? TIP_ORDER.length : i;
  };
  return [...keys].sort((a, b) => rank(a) - rank(b))[0];
}

/** Whether the tip under `key`, open (not dismissed), is the one to show now. */
export function useTipTurn(key: string, open: boolean): boolean {
  useEffect(() => {
    if (!open) return;
    waiting.add(key);
    notify();
    return () => {
      waiting.delete(key);
      notify();
    };
  }, [key, open]);
  const current = useSyncExternalStore(subscribe, () => tipInTurn(waiting));
  return open && current === key;
}

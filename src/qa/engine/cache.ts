/**
 * What a frame's checks found, kept by everything that changes it: the frame (widget, span or zone, or free size), the Panel's cell px,
 * the Look and its variant, the data and the build. In memory, least recently used first out.
 */
import type { Frame } from "./frames";
import { formatPanel } from "./panel";

/** The axes besides the frame a result depends on. `build` is the caller's (a version, a commit): a new build draws anew. */
export interface CacheScope {
  look: string;
  variant: string;
  data: string;
  build: string;
  /** A widget's own revision (a package's content on the server); unset or "": the build's. Read when a key is made, so it may change. */
  revision?: (widget: string) => string;
}

const px = (n: number) => Math.round(n * 10) / 10;

/**
 * A frame's key in a scope: its key, cell and px (the same cell with another gap is another px). A zone's also carries its layout (two
 * templates' placement ids can be the same) and its whole Panel (the page's size and grid set its span and what is off the page).
 */
export function cacheKey(frame: Pick<Frame, "key" | "cell" | "px" | "panel" | "layout"> & { widget?: string }, scope: CacheScope): string {
  const where = frame.layout === undefined ? frame.key : `${frame.layout}/${formatPanel(frame.panel)}/${frame.key}`;
  const revision = frame.widget === undefined ? "" : (scope.revision?.(frame.widget) ?? "");
  return [where, `${px(frame.cell.w)}x${px(frame.cell.h)}`, `${px(frame.px.w)}x${px(frame.px.h)}`, `${scope.look}/${scope.variant}`, scope.data, revision ? `${scope.build}+${revision}` : scope.build].join("|");
}

export interface Cache<T> {
  get(key: string): T | undefined;
  set(key: string, value: T): void;
  has(key: string): boolean;
  clear(): void;
  readonly size: number;
}

/** The most results a cache keeps by default: every frame of a few dozen widgets at their sizes. */
export const CACHE_MAX = 500;

/** A bounded LRU: a read or a write makes an entry the newest; past `max`, the oldest goes. */
export function createCache<T>(max = CACHE_MAX): Cache<T> {
  const entries = new Map<string, T>();
  return {
    get(key) {
      if (!entries.has(key)) return undefined;
      const value = entries.get(key)!;
      entries.delete(key);
      entries.set(key, value);
      return value;
    },
    set(key, value) {
      entries.delete(key);
      entries.set(key, value);
      while (entries.size > max) entries.delete(entries.keys().next().value!);
    },
    has: (key) => entries.has(key),
    clear: () => entries.clear(),
    get size() {
      return entries.size;
    },
  };
}

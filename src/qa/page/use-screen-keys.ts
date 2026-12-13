import { useEffect, useRef, type RefObject } from "react";
import type { KeyAction } from "./keys";

/**
 * A rail screen's own keys: the page's key handler (`useQaPage`) hands the screen shown the actions its footer names (`keyAction`), and
 * `take` answers whether it did something with one (the page then stops the key's default). The latest `take` is always the one called.
 */
export function useScreenKeys(into: RefObject<((a: KeyAction) => boolean) | undefined>, take: (a: KeyAction) => boolean): void {
  const latest = useRef(take);
  latest.current = take;
  useEffect(() => {
    into.current = (a) => latest.current(a);
    return () => {
      into.current = undefined;
    };
  }, [into]);
}

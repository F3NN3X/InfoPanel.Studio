import { useLayoutEffect, useState, type RefObject } from "react";

/**
 * Whether the page a card sits on is light (the nearest `data-mode` above it: the kiosk's root, the studio canvas's theme scope),
 * read only while `on`, so a card that does not ask costs nothing. The theme's card takes its status colours from this (L56).
 */
export function usePageLight(card: RefObject<HTMLElement | null>, on: boolean, of: "card" | "page" = "card"): boolean {
  const [light, setLight] = useState(false);
  useLayoutEffect(() => {
    if (!on) return setLight(false);
    // looked up again on every change anywhere: the mode may be set after this card mounts, or on an element nearer than the one first found
    // `page`: the page's own background (`data-page-mode`), what a see-through card shows; a scope that sets none answers with its card's
    const read = () => {
      const scope = card.current?.parentElement?.closest("[data-mode]");
      setLight((of === "page" ? (scope?.getAttribute("data-page-mode") ?? scope?.getAttribute("data-mode")) : scope?.getAttribute("data-mode")) === "light");
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-mode", "data-page-mode"], subtree: true });
    return () => watch.disconnect();
  }, [card, on, of]);
  return light;
}

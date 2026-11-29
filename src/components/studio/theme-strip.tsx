import { useEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { onRovingKeyDown } from "@/lib/roving";
import { cn } from "@/lib/utils";
import { COMPACT_W, FOCUS, ThemeCard } from "./look-card";
import type { StripItem } from "./theme-strip-model";

/** Fade the strip's edges over this many px where more themes are scrolled out of view. */
const FADE = 24;

interface ThemeStripProps {
  /** The themes in the strip's order (`stripItems`). */
  items: readonly StripItem[];
  /** The theme the level wears (its card is Applied). */
  appliedId: string;
  /** The theme the live preview shows (its card is the one Enter applies). */
  previewId?: string;
  favourites: readonly string[];
  onFavourite: (id: string) => void;
  /** A click: the live preview shows it; the preview bar applies it. */
  onPreview: (item: StripItem) => void;
  /** A double click, or Enter on the card being previewed. */
  onApply: (item: StripItem) => void;
  /** The pointer is on a theme, or left it (`undefined`): Preview on hover. */
  onHover: (item: StripItem | undefined) => void;
  /** The cards in order: the preview's Next and Previous step through them. */
  onVisible: (ids: readonly string[]) => void;
  /** Browse all N. */
  allCount: number;
  onAll: () => void;
}

/**
 * Under the preview: the themes in one row to scroll along, to try one and switch fast. Favourites first, then the applied
 * theme, the packs, the plain themes and the saved ones. Each card draws only once it is scrolled into view (`LookThumb`).
 * A click previews a theme; Enter on it, or Apply in the preview bar, applies it.
 */
export function ThemeStrip({ items, appliedId, previewId, favourites, onFavourite, onPreview, onApply, onHover, onVisible, allCount, onAll }: ThemeStripProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  const measure = () => {
    const el = scroller.current;
    if (el) setEdges({ start: el.scrollLeft > 1, end: el.scrollLeft + el.clientWidth < el.scrollWidth - 1 });
  };
  const key = items.map((i) => i.id).join("\n");
  useEffect(() => {
    onVisible(key ? key.split("\n") : []);
    measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const stop = items.find((i) => i.id === previewId)?.id ?? items.find((i) => i.id === appliedId)?.id ?? items[0]?.id;
  const fade = `linear-gradient(to right, ${edges.start ? "transparent" : "black"}, black ${FADE}px, black calc(100% - ${FADE}px), ${edges.end ? "transparent" : "black"})`;
  return (
    <div role="group" aria-label="Themes" className="w-full min-w-0 pt-1">
      {/* While previewing, the arrows step the preview: the card they move to is shown. */}
      <div
        ref={scroller}
        onScroll={measure}
        onKeyDown={(e) => onRovingKeyDown(e, "[data-look-card]", previewId !== undefined)}
        className="flex items-stretch gap-3 overflow-x-auto pb-2"
        style={edges.start || edges.end ? { maskImage: fade, WebkitMaskImage: fade } : undefined}
      >
        {items.map((i) => (
          <ThemeCard
            key={i.id}
            compact
            id={i.id}
            name={i.name}
            description=""
            preset={i.preset}
            pack={i.pack}
            applied={i.id === appliedId}
            selected={i.id === previewId}
            previewing={i.id === previewId}
            tabStop={i.id === stop}
            favourite={favourites.includes(i.id)}
            onFavourite={() => onFavourite(i.id)}
            onSelect={() => onPreview(i)}
            onApply={() => onApply(i)}
            onHover={(on) => onHover(on ? i : undefined)}
          />
        ))}
        <button
          type="button"
          onClick={onAll}
          style={{ width: COMPACT_W }}
          className={cn("flex shrink-0 flex-col items-center justify-center gap-1 rounded-ui-lg border border-dashed border-ui-subtle text-caption text-ui-2 hover:border-ui-hover-edge hover:text-ui-1", FOCUS)}
        >
          Browse all {allCount}
          <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>
    </div>
  );
}

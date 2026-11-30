import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowRight } from "lucide-react";
import { onRovingKeyDown } from "@/lib/roving";
import { cn } from "@/lib/utils";
import { COMPACT_W, FOCUS, ThemeCard } from "./look-card";
import type { StripItem } from "./theme-strip-model";

/** The gap between cards in px (`gap-3`). */
const GAP = 12;

/** As many columns of at least the compact card's width as fit in `width`, and the card width that fills the row with them. */
export function gridColumns(width: number): { cols: number; card: number } {
  const cols = Math.max(1, Math.floor((width + GAP) / (COMPACT_W + GAP)));
  return { cols, card: Math.max(COMPACT_W, Math.floor((width - GAP * (cols - 1)) / cols)) };
}

/** The arrows in the grid: Left and Right walk the cards in order (`onRovingKeyDown`), Up and Down go to the card in the row
 * above or below nearest the one in focus (rows by their top, so the Favourites section and the rest are one grid to them). */
function gridKey(e: KeyboardEvent<HTMLElement>, select: boolean): void {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key !== "ArrowUp" && e.key !== "ArrowDown") {
    onRovingKeyDown(e, "[data-look-card]", select);
    return;
  }
  const cards = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-look-card]")];
  const from = e.target as HTMLElement;
  if (!cards.includes(from)) return;
  const at = from.getBoundingClientRect();
  const down = e.key === "ArrowDown";
  const others = cards.map((c) => ({ c, r: c.getBoundingClientRect() })).filter(({ r }) => (down ? r.top > at.top + 1 : r.top < at.top - 1));
  if (!others.length) return;
  const row = down ? Math.min(...others.map(({ r }) => r.top)) : Math.max(...others.map(({ r }) => r.top));
  const mid = at.left + at.width / 2;
  const off = ({ r }: { r: DOMRect }) => Math.abs(r.left + r.width / 2 - mid);
  const to = others.filter(({ r }) => Math.abs(r.top - row) < 1).sort((x, y) => off(x) - off(y))[0]?.c;
  if (!to) return;
  e.preventDefault();
  to.focus();
  if (select) to.click();
}

interface ThemeStripProps {
  /** The themes in the grid's order (`stripItems`). */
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
 * Under the preview: the themes as a grid, to try one and switch fast. The favourites come first, in a section of their own,
 * then the applied theme, the packs, the plain themes and the saved ones; the cards grow to fill each row. Each card draws only
 * once it is scrolled into view (`LookThumb`). A click previews a theme; Enter on it, or Apply in the preview bar, applies it.
 */
export function ThemeStrip({ items, appliedId, previewId, favourites, onFavourite, onPreview, onApply, onHover, onVisible, allCount, onAll }: ThemeStripProps) {
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const key = items.map((i) => i.id).join("\n");
  useEffect(() => {
    onVisible(key ? key.split("\n") : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const { cols, card: cardWidth } = gridColumns(width);
  const grid = { gridTemplateColumns: `repeat(${cols}, ${cardWidth}px)` };
  const stop = items.find((i) => i.id === previewId)?.id ?? items.find((i) => i.id === appliedId)?.id ?? items[0]?.id;
  const starred = items.filter((i) => favourites.includes(i.id));
  const rest = items.filter((i) => !favourites.includes(i.id));
  const card = (i: StripItem) => (
    <ThemeCard
      key={i.id}
      compact
      cardWidth={width ? cardWidth : undefined}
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
  );
  const heading = (text: string) => <h3 className="mb-2 text-caption font-medium uppercase tracking-wide text-ui-3">{text}</h3>;
  return (
    <div ref={root} role="group" aria-label="Themes" className="flex w-full min-w-0 flex-col gap-4 pt-1" onKeyDown={(e) => gridKey(e, previewId !== undefined)}>
      {starred.length > 0 && (
        <section aria-label="Favourites">
          {heading("Favourites")}
          <div className="grid gap-3" style={grid}>
            {starred.map(card)}
          </div>
        </section>
      )}
      <section aria-label={starred.length ? "More themes" : undefined}>
        {starred.length > 0 && heading("More themes")}
        <div className="grid gap-3" style={grid}>
          {rest.map(card)}
          <button
            type="button"
            onClick={onAll}
            className={cn("flex min-h-24 flex-col items-center justify-center gap-1 rounded-ui-lg border border-dashed border-ui-subtle text-caption text-ui-2 hover:border-ui-hover-edge hover:text-ui-1", FOCUS)}
          >
            Browse all {allCount}
            <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      </section>
    </div>
  );
}

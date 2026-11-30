import { Check, Star, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { FOCUS_RING } from "@/components/ui/button";
import type { AppearancePreset } from "@/lib/appearance-presets";
import { type PackTrust, trustBadge } from "@/looks/pack-trust";
import { LookThumb } from "./look-thumb";
import { PackTrustBadge } from "./pack-trust-badge";

export const FOCUS = FOCUS_RING;
/** A card's thumbnail width: four a row in Browse's column. */
export const CARD_W = 220;
/** The compact card's width (the strip on the main Theme page): about six in view. */
export const COMPACT_W = 148;

interface CardProps {
  id: string;
  name: string;
  description: string;
  preset: AppearancePreset;
  /** Whether it is a theme pack (the "Pack" badge). */
  pack: boolean;
  /** The theme the level wears (the "Applied" badge). */
  applied: boolean;
  /** The one the detail pane shows. */
  selected: boolean;
  /** Validation warnings of an imported pack. */
  warnings?: number;
  /** An imported pack's trust (its signatures, the server's word): the badge under its name. */
  trust?: PackTrust;
  /** The roving tab stop. */
  tabStop: boolean;
  /** The theme the canvas previews: Enter on its card applies it. */
  previewing?: boolean;
  onSelect: () => void;
  onApply: () => void;
  /** The pointer came onto the card (`true`) or left it (Preview on hover). */
  onHover?: (on: boolean) => void;
  /** The smaller card of the strip: no description, the Applied mark under the thumbnail's corner. */
  compact?: boolean;
  /** Its width in px instead of the fixed one (the Theme page's grid sizes its cells to fill the row). */
  cardWidth?: number;
  /** Whether it is a favourite, and the star that toggles it (the star is not drawn without `onFavourite`). */
  favourite?: boolean;
  onFavourite?: () => void;
}

/**
 * One theme card: the real-render thumbnail with its badges, the name and one line; a click shows its detail and
 * previews it, a double click, or Enter on the card being previewed, applies it.
 */
export function ThemeCard({ id, name, description, preset, pack, applied, selected, warnings = 0, trust, tabStop, previewing, onSelect, onApply, onHover, compact, cardWidth, favourite, onFavourite }: CardProps) {
  const width = cardWidth ?? (compact ? COMPACT_W : CARD_W);
  const appliedMark = (
    <span className="flex items-center gap-1 rounded-ui-sm bg-ui-app/80 px-1.5 py-0.5 text-caption text-ui-1">
      <Check className="h-3 w-3" aria-hidden />
      Applied
    </span>
  );
  return (
    <div className="group/card relative shrink-0" style={{ width }}>
      <button
        type="button"
        onClick={onSelect}
        onDoubleClick={onApply}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !previewing) return;
          e.preventDefault();
          onApply();
        }}
        onPointerEnter={onHover && (() => onHover(true))}
        onPointerLeave={onHover && (() => onHover(false))}
        data-previewing={previewing || undefined}
        aria-pressed={selected}
        aria-label={`${name}${pack ? ", theme pack" : ""}${applied ? ", applied" : ""}${warnings > 0 ? `, ${warnings} ${warnings === 1 ? "warning" : "warnings"}` : ""}${trust ? `, ${trustBadge(trust).label}` : ""}`}
        tabIndex={tabStop ? 0 : -1}
        data-look-card={id}
        className={cn(
          "flex w-full flex-col overflow-hidden rounded-ui-lg border bg-ui-panel text-left transition-colors duration-(--ui-dur-fast) ease-ui hover:border-ui-hover-edge",
          FOCUS_RING,
          selected ? "border-ui-accent" : "border-ui-subtle"
        )}
      >
        <span className="relative block">
          <LookThumb preset={preset} width={width - 2} className="w-full" />
          <span className="absolute inset-x-2 top-2 flex items-start justify-between gap-1 pr-7">
            {pack ? <span className="rounded-ui-sm bg-ui-app/80 px-1.5 py-0.5 text-caption text-ui-1">Pack</span> : <span />}
            {applied ? (
              !compact && appliedMark
            ) : (
              warnings > 0 && (
                <span className="flex items-center gap-1 rounded-ui-sm bg-ui-app/80 px-1.5 py-0.5 text-caption text-ui-warn">
                  <TriangleAlert className="h-3 w-3" aria-hidden />
                  {warnings} {warnings === 1 ? "warning" : "warnings"}
                </span>
              )
            )}
          </span>
          {compact && applied && <span className="absolute bottom-1.5 left-1.5">{appliedMark}</span>}
        </span>
        {compact ? (
          <span className="truncate px-2.5 pb-2 pt-1.5 text-caption font-medium text-ui-1">{name}</span>
        ) : (
          <span className="flex flex-col gap-0.5 px-3 pb-3 pt-2.5">
            <span className="truncate text-body font-medium text-ui-1">{name}</span>
            <span className="truncate text-caption text-ui-3">{description}</span>
            {trust && <PackTrustBadge trust={trust} className="mt-1 self-start" />}
          </span>
        )}
      </button>
      {onFavourite && (
        <button
          type="button"
          aria-pressed={favourite ?? false}
          aria-label={`Favourite ${name}`}
          title={favourite ? "Remove from favourites" : "Add to favourites"}
          tabIndex={tabStop ? 0 : -1}
          onClick={onFavourite}
          className={cn(
            "absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-ui-sm bg-ui-app/80 hover:text-ui-1",
            FOCUS_RING,
            favourite ? "text-ui-accent-text" : "text-ui-2 opacity-0 transition-opacity group-focus-within/card:opacity-100 group-hover/card:opacity-100 focus-visible:opacity-100"
          )}
        >
          <Star className={cn("h-3.5 w-3.5", favourite && "fill-current")} aria-hidden />
        </button>
      )}
    </div>
  );
}

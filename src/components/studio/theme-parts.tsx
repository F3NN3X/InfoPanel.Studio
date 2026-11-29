import { useState, type ComponentType } from "react";
import { ChevronDown, Frame, LayoutTemplate, Mountain, Shapes, Sparkles, Type } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { PartText } from "./theme-pack-model";

const ICON: Readonly<Record<PartText["id"], ComponentType<{ className?: string; strokeWidth?: number }>>> = {
  scenery: Mountain,
  effects: Sparkles,
  details: Frame,
  icons: Shapes,
  layouts: LayoutTemplate,
  font: Type,
};

/**
 * What this theme brings, in the theme card's expander: each part a pack ships (Scenery, Effects, Card details, Icons,
 * Layouts, its Font) as a read-only row. A plain theme brings none, so there is nothing to open.
 */
export function ThemeBrings({ parts }: { parts: readonly PartText[] }) {
  const [open, setOpen] = useState(false);
  if (parts.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 self-start rounded-sm text-caption text-ui-3 hover:text-ui-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent"
      >
        What this theme brings
        <span className="text-ui-hint">{parts.length}</span>
        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform duration-150", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <ul aria-label="What this theme brings" className="flex flex-col">
          {parts.map((part) => {
            const Icon = ICON[part.id];
            return (
              <li key={part.id} className="flex min-h-10 items-center gap-3">
                <span aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-ui-sm bg-ui-raised text-ui-3">
                  <Icon className="h-4 w-4" strokeWidth={1.5} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-body text-ui-1">{part.label}</span>
                  <span className="truncate text-caption text-ui-3" title={part.hint}>
                    {part.hint}
                  </span>
                </span>
                <span className="max-w-40 shrink-0 truncate text-right font-ui-mono text-caption text-ui-2" title={part.value}>
                  {part.value}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export interface BurnInRowProps {
  /** The pack's burn-in need ("Safe when static", "Needs pixel shift"): the row's subtitle. */
  burnIn: string;
  needsCare: boolean;
  /** What the screen does about it ("Pixel shift off · idle dim off"). */
  protection: string;
  onChangeProtection: () => void;
}

/** The Advanced row Burn-in care: the pack's need as its subtitle, and the screen's own protection with a Change (Screens › performance). */
export function BurnInRow({ burnIn, needsCare, protection, onChangeProtection }: BurnInRowProps) {
  const [open, setOpen] = useState(false);
  return (
    <section data-nav-section="burnin" className="border-t border-ui-raised">
      <header className="flex items-center gap-2 px-5 py-2.5">
        {/* the width of the other rows' chip, so the names line up */}
        <span aria-hidden className="block h-5 w-5 shrink-0" />
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 flex-col items-start rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent"
        >
          <span className="text-body font-medium text-ui-1">Burn-in care</span>
          <span className={cn("w-full truncate text-caption", needsCare ? "text-ui-warn" : "text-ui-3")}>{burnIn}</span>
        </button>
        <button type="button" tabIndex={-1} aria-hidden onClick={() => setOpen(!open)} className="flex h-5.5 w-5.5 shrink-0 items-center justify-center rounded-md text-ui-hint hover:bg-ui-hover">
          <ChevronDown className={cn("h-4 w-4 transition-transform duration-150", open && "rotate-180")} />
        </button>
      </header>
      {open && (
        <div className="flex items-center justify-between gap-3 px-5 pb-3">
          <p className="min-w-0 text-caption leading-snug text-ui-3">{protection}</p>
          <Button variant="ghost" small onClick={onChangeProtection} aria-label="Change burn-in care">
            Change
          </Button>
        </div>
      )}
    </section>
  );
}

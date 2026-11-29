import { useRef, useState } from "react";
import { PopoverParts } from "@/components/ui/popover";
import { Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AppearancePreset } from "@/lib/appearance-presets";
import { LookThumb } from "./look-thumb";
import ScreensList from "./theme-screens-list";
import { ChangedDot } from "./changed-dot";
import type { PartText } from "./theme-pack-model";
import { ThemeBrings } from "./theme-parts";

interface ThemeLookCardProps {
  /** The level's theme as a preset, for the thumbnail. */
  preview: AppearancePreset;
  name: string;
  /** "Theme pack", "Saved · used on 2 screens", "Theme · not saved". */
  kindLine: string;
  /** What changed from the theme: how many, and which ("Colors · Corners"). */
  changes: { count: number; what: string };
  /** Change opens Browse themes. */
  onChange: () => void;
  /** A page: what it follows ("Main follows it"), in place of the kind line. */
  note?: string;
  /** Reset to the theme (none without a theme to go back to). */
  reset?: { name: string; onReset: () => void };
  /** Update ‹name›: a saved theme with changes. */
  update?: { name: string; text: string; onUpdate: () => void };
  /** What the theme brings (a pack's parts), read-only in the expander; none for a plain theme. */
  brings: readonly PartText[];
}

/**
 * The theme card (panel top): the real-render thumbnail, the name, what it is and how many changes it has, Change (opens
 * Browse), Reset and Update ‹name› while it has changes, and What this theme brings.
 */
export function ThemeLookCard({ preview, name, kindLine, changes, onChange, note, reset, update, brings }: ThemeLookCardProps) {
  const title = useRef<HTMLHeadingElement>(null);
  const changed = changes.count > 0;
  return (
    <section data-nav-section="theme" className="flex flex-col gap-3 px-5 pb-3 pt-5">
      <div className="flex items-center gap-3">
        <LookThumb preset={preview} width={64} className="rounded-ui-sm border border-ui-subtle" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 ref={title} tabIndex={-1} className="truncate text-head font-medium text-ui-1 outline-none">
            {name}
          </h2>
          <p className="flex min-w-0 items-center gap-2 text-caption text-ui-3">
            <span className="truncate" title={note ?? kindLine}>
              {note ?? kindLine}
            </span>
            {changed && !note && (
              <span className="flex shrink-0 items-center gap-1.5 text-ui-2" title={changes.what}>
                <ChangedDot changed label={name} />
                {changes.count} {changes.count === 1 ? "change" : "changes"}
              </span>
            )}
          </p>
        </div>
        <Button onClick={onChange}>Change</Button>
      </div>
      {changed && (reset || update) && (
        <div className="flex flex-wrap items-center gap-2">
          {reset && (
            <Button
              title={`Reset to ${reset.name}`}
              onClick={() => {
                reset.onReset();
                // Reset goes away with the change: focus goes to the name.
                requestAnimationFrame(() => title.current?.focus());
              }}
            >
              Reset
            </Button>
          )}
          {update && (
            <Button className="max-w-50 truncate" title={update.text} onClick={update.onUpdate}>
              Update {update.name}
            </Button>
          )}
        </div>
      )}
      <ThemeBrings parts={brings} />
    </section>
  );
}

export interface ThemeApplyScreensProps {
  /** The screen's theme. */
  name: string;
  /** The other screens, each with its size. */
  screens: readonly { id: string; name: string; size: string }[];
  /** Apply the theme to this screen and the ticked ones (one undo step). */
  onApply: (ids: string[]) => void;
  /** Open at once (the ⋯ menu's item asked for it), and told when it closes. */
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/**
 * Apply to other screens…, from the header's ⋯ menu (L47): a popover with a checkbox per screen and Apply, so saving a
 * look and wearing it on another screen is Theme, ⋯, Save as new theme (Enter), Apply to other screens, a tick and Apply.
 */
export function ThemeApplyScreens({ name, screens, onApply, defaultOpen = false, onOpenChange }: ThemeApplyScreensProps) {
  const [open, setOpenNow] = useState(defaultOpen);
  const setOpen = (o: boolean) => {
    setOpenNow(o);
    onOpenChange?.(o);
  };
  return (
    <PopoverParts.Root open={open} onOpenChange={setOpen}>
      <PopoverParts.Trigger render={<Button title={`Apply ${name} to other screens`} icon={<Copy aria-hidden />} />}>
        <span className="max-xl:sr-only">Apply to other screens…</span>
      </PopoverParts.Trigger>
      <PopoverParts.Content sideOffset={4} align="end" className="w-72 space-y-2 text-caption">
        <PopoverParts.Title className="font-medium text-ui-1">Apply {name} to</PopoverParts.Title>
        <ScreensList
          screens={screens}
          onApply={(ids) => {
            setOpen(false);
            onApply(ids);
          }}
        />
      </PopoverParts.Content>
    </PopoverParts.Root>
  );
}

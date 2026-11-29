import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ensureAllFonts, fontById } from "@/lib/fonts";
import { cn } from "@/lib/utils";
import { SELECT } from "./setting-rows";

/** A Basics row: the label on the left, its control on the right, in the knobs' 36 px rows. */
function BasicRow({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} title={hint} className="flex min-h-9 items-center justify-between gap-3">
      <span className="flex shrink-0 items-center gap-2 text-body text-ui-2">
        <span aria-hidden className="h-1.75 w-1.75 shrink-0" />
        {label}
      </span>
      <div className="ml-auto flex min-w-0 items-center justify-end">{children}</div>
    </div>
  );
}

export interface ThemeBasicsRowsProps {
  /** A screen holds its own font and background; a page shows its screen's. */
  own: boolean;
  /** The screen's name, for what a page shows ("from Desk"). */
  screen: string;
  font: string;
  fontLabel: string;
  fonts: readonly { value: string; label: string }[];
  onFont: (font: string) => void;
  /** The background in words, and the picker Change opens. */
  background: string;
  onChangeBackground: () => void;
}

/** Basics' last two rows: Font (a list, each name in its own font) and Background (its summary and a Change to the picker, which also holds Keep my background). */
export function ThemeBasicsRows({ own, screen, font, fontLabel, fonts, onFont, background, onChangeBackground }: ThemeBasicsRowsProps) {
  return (
    <>
      <div data-nav-section="font">
        <BasicRow label="Font" hint="Every widget whose Font is Theme uses it; a Font set on the widget or in the widget theme still wins">
          {own ? (
            <select
              value={font}
              onChange={(e) => onFont(e.target.value)}
              onFocus={() => ensureAllFonts()}
              aria-label="Font"
              title={fontLabel}
              // pr-3: the arrow's strip beside the inner button stays a 24 px target (axe target-size).
              className={cn(SELECT, "min-w-0 shrink pr-3")}
            >
              {fonts.map((f) => (
                <option key={f.value} value={f.value} style={{ fontFamily: fontById(f.value)?.stack }}>
                  {f.label}
                </option>
              ))}
            </select>
          ) : (
            <span className="truncate text-caption text-ui-3">
              <span className="text-ui-1">{fontLabel}</span>, from {screen}
            </span>
          )}
        </BasicRow>
      </div>
      <BasicRow label="Background">
        <span className="min-w-0 truncate pr-2 text-caption text-ui-3" title={background}>
          {background}
        </span>
        <Button variant="ghost" small disabled={!own} title={own ? undefined : `A page's background is ${screen}'s`} onClick={onChangeBackground} aria-label="Change background">
          Change
        </Button>
      </BasicRow>
    </>
  );
}

import { RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";

/** The mark: a filled accent dot. "Changed" means differs from the theme; an unchanged row, section or tab shows no mark. */
export const DOT_MARK = "block h-1.75 w-1.75 shrink-0 rounded-full bg-ui-accent";

interface ChangedDotProps {
  /** Whether the thing differs from the theme; false renders nothing, or a blank slot of the dot's width with `reserve`. */
  changed: boolean;
  /** What changed ("Accent", "Background"), for the names. */
  label: string;
  /** Put it back to the theme. With it the dot is a button that turns into a reset icon on hover and focus; without, a mark. */
  onReset?: () => void;
  /** What it differs from (the Reset button's name: "Reset Accent to the theme"). */
  from?: string;
  /** Keep the dot's width when unchanged, so the labels after it stay aligned. */
  reserve?: boolean;
  className?: string;
}

/**
 * The one "changed" mark of the editor (rows, sections, tabs; the Theme page reuses it): a filled dot where a value differs
 * from the theme, whose Reset shows on hover. Where a chip's menu (parent value, Reset, Edit ‹level› ↗) goes with the dot,
 * `InheritChip` draws `DOT_MARK` as its own trigger.
 */
export function ChangedDot({ changed, label, onReset, from = "the theme", reserve = false, className }: ChangedDotProps) {
  if (!changed) return reserve ? <span aria-hidden className={cn("block h-1.75 w-1.75 shrink-0", className)} /> : null;
  if (!onReset) return <span role="img" aria-label={`${label}: changed`} title={`${label}: differs from ${from}`} className={cn(DOT_MARK, className)} />;
  return (
    <button
      type="button"
      onClick={onReset}
      title={`Reset ${label} to ${from}`}
      aria-label={`Reset ${label} to ${from}`}
      className={cn(
        "group/dot relative grid h-1.75 w-1.75 shrink-0 cursor-pointer place-items-center rounded-full before:absolute before:-inset-2 before:content-[''] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ui-accent",
        className
      )}
    >
      <span aria-hidden className={cn(DOT_MARK, "group-hover/dot:hidden group-focus-visible/dot:hidden")} />
      <RotateCcw aria-hidden className="hidden h-3 w-3 shrink-0 text-ui-1 group-hover/dot:block group-focus-visible/dot:block" strokeWidth={2} />
    </button>
  );
}

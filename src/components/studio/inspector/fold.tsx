import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { setMoreOpen, useMoreOpen } from "./more-rows";

/**
 * A titled group that starts closed and stays as the user left it for the session (the store behind "More" rows). A closed
 * fold keeps its rows out of the page, so a `summary` says what is inside. `storeKey` names it; `forceOpen` shows it open
 * without changing what is remembered (a search that lands inside it).
 */
export function Fold({
  storeKey,
  title,
  summary,
  heading = "body",
  forceOpen = false,
  className,
  children,
}: {
  storeKey: string;
  title: string;
  summary?: string;
  /** "body": a section title in the inspector; "caption": a rail section's small heading. */
  heading?: "body" | "caption";
  forceOpen?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const stored = useMoreOpen(storeKey);
  const open = stored || forceOpen;
  return (
    <section aria-label={title} data-fold={title} className={className}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setMoreOpen(storeKey, !stored)}
        className={cn(
          "flex w-full items-center gap-2 rounded-ui-sm text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent",
          heading === "caption" ? "px-2 text-caption text-ui-3 hover:text-ui-1" : "py-1 text-body font-medium text-ui-1"
        )}
      >
        <ChevronDown className={cn("h-3.5 w-3.5 shrink-0 text-ui-hint transition-transform duration-150", !open && "-rotate-90")} aria-hidden />
        <span className="shrink-0">{title}</span>
        {!open && summary && <span className="min-w-0 flex-1 truncate text-caption font-normal text-ui-3">{summary}</span>}
      </button>
      {open && <div className="space-y-1 pt-1">{children}</div>}
    </section>
  );
}

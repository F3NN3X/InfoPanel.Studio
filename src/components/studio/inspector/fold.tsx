import type { ReactNode } from "react";
import { ChevronDown, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { SettingSection } from "../setting-card";
import { setMoreOpen, useMoreOpen } from "./more-rows";

interface FoldBase {
  storeKey: string;
  title: string;
  summary?: string;
  forceOpen?: boolean;
  className?: string;
  children: ReactNode;
}

type FoldProps = FoldBase &
  (
    | {
        look?: "inline";
        /** "body": a section title in the inspector; "caption": a rail section's small heading. */
        heading?: "body" | "caption";
      }
    | {
        look: "card";
        icon: LucideIcon;
        /** The settings card's id (defaults to `storeKey`). */
        cardId?: string;
      }
  );

/**
 * A titled group that starts closed and stays as the user left it for the session (the store behind "More" rows). A closed
 * fold keeps its rows out of the page, so a `summary` says what is inside. `storeKey` names it; `forceOpen` shows it open
 * without changing what is remembered (a search that lands inside it). `look="card"` draws it as a settings card with an
 * icon (the accordion Theme's Advanced cards use), for pages built of cards such as the alert rule editor; `cardId` is then
 * that card's id.
 */
export function Fold(props: FoldProps) {
  const { storeKey, title, summary, forceOpen = false, className, children } = props;
  const stored = useMoreOpen(storeKey);
  const open = stored || forceOpen;
  if (props.look === "card") {
    return (
      <SettingSection
        id={props.cardId ?? storeKey}
        title={title}
        icon={props.icon}
        changed={0}
        pill={open || !summary ? undefined : <span className="min-w-0 truncate text-caption font-normal text-ui-3">{summary}</span>}
        open={open}
        onToggle={() => setMoreOpen(storeKey, !stored)}
      >
        {children}
      </SettingSection>
    );
  }
  return (
    <section aria-label={title} data-fold={title} className={className}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setMoreOpen(storeKey, !stored)}
        className={cn(
          "flex w-full items-center gap-2 rounded-ui-sm text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent",
          props.heading === "caption" ? "px-2 text-caption text-ui-3 hover:text-ui-1" : "py-1 text-body font-medium text-ui-1"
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

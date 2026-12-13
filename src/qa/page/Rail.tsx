import { Columns2, LayoutGrid, ListChecks, Settings, Sparkles, StickyNote, type LucideIcon } from "lucide-react";
import { FOCUS_RING } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { VIEWS, type QaView } from "./url-state";

const ITEMS: Readonly<Record<QaView, { label: string; icon: LucideIcon }>> = { widgets: { label: "Widgets", icon: LayoutGrid }, runs: { label: "Runs", icon: ListChecks }, compare: { label: "Compare", icon: Columns2 }, notes: { label: "Notes", icon: StickyNote }, claude: { label: "Claude", icon: Sparkles }, settings: { label: "Settings", icon: Settings } };

interface RailProps {
  view: QaView;
  onView: (view: QaView) => void;
  /** A small count on a view's button (open notes, proposals waiting); none for 0. */
  counts?: Readonly<Partial<Record<QaView, number>>>;
}

/** The icon rail: one button per view the page has (`view=`); the open one has a muted full border, no accent bar. */
export function Rail({ view, onView, counts = {} }: RailProps) {
  return (
    <nav aria-label="Views" data-qa2-rail="" className="flex w-12 shrink-0 flex-col items-center gap-1 rounded-xl border border-ui-subtle bg-ui-chrome py-2">
      {VIEWS.map((v) => {
        const { label, icon: Icon } = ITEMS[v];
        const on = v === view;
        const n = counts[v] ?? 0;
        return (
          <button key={v} type="button" aria-label={n ? `${label}, ${n}` : label} title={label} data-qa2-rail-item={v} aria-current={on ? "page" : undefined} onClick={() => onView(v)} className={cn(v === "settings" && "mt-auto", "relative inline-flex h-8 w-8 items-center justify-center rounded-ui-md border text-ui-3", FOCUS_RING, on ? "border-ui-edge bg-ui-raised text-ui-1" : "border-transparent hover:bg-ui-hover hover:text-ui-1")}>
            <Icon aria-hidden className="h-4 w-4" strokeWidth={1.5} />
            {n > 0 && (
              <span data-qa2-rail-count={n} aria-hidden className="absolute -right-1.5 -top-1.5 min-w-4 rounded-full border border-ui-strong bg-ui-raised px-1 text-center font-ui-mono text-nano leading-[14px] text-ui-1">
                {n > 99 ? "99+" : n}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}

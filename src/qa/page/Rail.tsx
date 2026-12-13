import { LayoutGrid, type LucideIcon } from "lucide-react";
import { FOCUS_RING } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { VIEWS, type QaView } from "./url-state";

const ITEMS: Readonly<Record<QaView, { label: string; icon: LucideIcon }>> = { widgets: { label: "Widgets", icon: LayoutGrid } };

/** The icon rail: one button per view the page has (`view=`); the open one has a muted full border, no accent bar. */
export function Rail({ view, onView }: { view: QaView; onView: (view: QaView) => void }) {
  return (
    <nav aria-label="Views" data-qa2-rail="" className="flex w-12 shrink-0 flex-col items-center gap-1 rounded-xl border border-ui-subtle bg-ui-chrome py-2">
      {VIEWS.map((v) => {
        const { label, icon: Icon } = ITEMS[v];
        const on = v === view;
        return (
          <button key={v} type="button" aria-label={label} title={label} aria-current={on ? "page" : undefined} onClick={() => onView(v)} className={cn("inline-flex h-8 w-8 items-center justify-center rounded-ui-md border text-ui-3", FOCUS_RING, on ? "border-ui-edge bg-ui-raised text-ui-1" : "border-transparent hover:bg-ui-hover hover:text-ui-1")}>
            <Icon aria-hidden className="h-4 w-4" strokeWidth={1.5} />
          </button>
        );
      })}
    </nav>
  );
}

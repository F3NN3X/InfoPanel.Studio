import type { RefObject } from "react";
import { Search } from "lucide-react";
import { FIELD_BOX } from "@/components/ui/field";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import type { Section } from "@/qa/data/catalog";
import type { ListStatus } from "./filters";
import { STATUS_DOT } from "./tone";

const STATUS_NAME: Readonly<Record<ListStatus, string>> = { error: "has issues", warn: "has flags", note: "has open notes", unsettled: "read before it settled", ok: "checked clean", unchecked: "not checked yet" };

interface WidgetListProps {
  sections: readonly Section[];
  query: string;
  onQuery: (q: string) => void;
  search: RefObject<HTMLInputElement | null>;
  current: string;
  status: (id: string) => ListStatus;
  onPick: (id: string) => void;
}

/** The widgets by category, searchable (`/`), each with a dot for what its checked frames found; j/k step through what is listed. */
export function WidgetList({ sections, query, onQuery, search, current, status, onPick }: WidgetListProps) {
  return (
    <nav aria-label="Widgets" className="flex min-h-0 flex-col border-r border-ui-subtle bg-ui-chrome">
      <div className="relative p-2">
        <Search aria-hidden className="pointer-events-none absolute left-4.5 top-4.5 h-3.5 w-3.5 text-ui-3" strokeWidth={1.75} />
        <input ref={search} type="search" spellCheck={false} aria-label="Search widgets" placeholder="Search" value={query} onChange={(e) => onQuery(e.target.value)} onKeyDown={(e) => {
            // Esc leaves the field and keeps the search (a search field's own Esc would clear it)
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.currentTarget.blur();
          }} className={cn(FIELD_BOX, "h-7 w-full pl-7 pr-8 text-caption")} />
        <Kbd className="pointer-events-none absolute right-4 top-3.75">/</Kbd>
      </div>
      <div data-qa2-list="" className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {sections.map((s) => (
          <div key={s.id}>
            <p className="px-2 pb-1 pt-3 text-micro font-medium uppercase tracking-wider text-ui-3">{s.category}</p>
            {s.mods.map((m) => {
              const st = status(m.id);
              return (
                <button
                  key={m.id}
                  type="button"
                  data-qa2-widget={m.id}
                  data-qa2-status={st}
                  aria-current={m.id === current ? "true" : undefined}
                  onClick={() => onPick(m.id)}
                  className={cn("flex h-7 w-full items-center justify-between gap-2 rounded-ui-sm px-2 text-left text-caption", m.id === current ? "bg-ui-active font-medium text-ui-1" : "text-ui-2 hover:bg-ui-hover hover:text-ui-1")}
                >
                  <span className="min-w-0 truncate">{m.title}</span>
                  <span role="img" aria-label={STATUS_NAME[st]} title={STATUS_NAME[st]} className={cn("h-2 w-2 shrink-0 rounded-full", STATUS_DOT[st])} />
                </button>
              );
            })}
          </div>
        ))}
        {!sections.length && <p className="px-2 pt-3 text-caption text-ui-3">No widget matches.</p>}
      </div>
    </nav>
  );
}

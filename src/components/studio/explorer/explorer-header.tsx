import { useRef, useState, type ComponentProps } from "react";
import { Copy, Download, ExternalLink, Link2, MoreHorizontal, Search, Trash2, Waypoints, X } from "lucide-react";
import { CONTROL_MOTION, FOCUS_RING } from "@/components/ui/button";
import { FIELD_BOX } from "@/components/ui/field";
import { Menu } from "@/components/ui/menu";
import { PopoverParts } from "@/components/ui/popover";
import { useToast } from "@/components/ui/toast";
import { refreshCatalog } from "@/lib/catalog";
import type { DashboardConfig } from "@/lib/layout";
import { cn } from "@/lib/utils";
import { BarFill, BarTitle, PageBar } from "../page-bar";
import { useEndpoints } from "./explorer-endpoints";
import { FiltersPopover } from "./filters-popover";
import { buildReport, saveReport } from "./report";
import { useCopy } from "./use-copy";

interface ExplorerHeaderProps {
  pointCount: number;
  sourceCount: number;
  /** Points a screen or an alert rule uses. */
  inUseCount: number;
  /** Points the search, a tag, a switch or the source list leaves; null while none narrows the table. */
  shownCount: number | null;
  query: string;
  onQuery: (query: string) => void;
  apiBase: string;
  config: DashboardConfig;
  /** The Filters popover's state. */
  filters: ComponentProps<typeof FiltersPopover>;
}

const ICON = cn(
  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-ui-md text-ui-2 hover:bg-ui-raised hover:text-ui-1 data-popup-open:bg-ui-raised data-popup-open:text-ui-1 [&_svg]:h-4 [&_svg]:w-4",
  FOCUS_RING,
  CONTROL_MOTION
);

const REPORT_NOTE =
  "A troubleshooting report to attach to a bug report: versions, the Data API's state and the hardware readings. It leaves out names, addresses, folders, plugin entries and text values.";

const ROW = "justify-start gap-2 [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0 [&_svg]:text-ui-hint";

/** The Data sources page's bar: the title and count line, search, Filters and the ⋯ Data API menu. Nothing here adds a source, so there is no primary. */
export function ExplorerHeader({ pointCount, sourceCount, inUseCount, shownCount, query, onQuery, apiBase, config, filters }: ExplorerHeaderProps) {
  const copy = useCopy();
  const toast = useToast();
  const endpoints = useEndpoints();
  const [endpointsOpen, setEndpointsOpen] = useState(false);
  const actionsRef = useRef<HTMLDivElement>(null);

  const clearPushed = () => {
    fetch(`${apiBase}/api/clear`, { method: "POST" })
      .then((res) => {
        if (!res.ok) throw new Error("clear failed");
        toast("Cleared pushed values");
        return refreshCatalog();
      })
      .catch(() => toast("Could not clear pushed values"));
  };

  const report = (then: (text: string) => Promise<unknown>) => {
    buildReport(config, apiBase)
      .then(then)
      .catch(() => toast("Could not make the report"));
  };
  const copyReport = () => report((text) => navigator.clipboard.writeText(text).then(() => toast("Report copied")));
  const saveIt = () => report((text) => saveReport(text).then((saved) => saved && toast("Report saved")));

  return (
    <PageBar>
      <BarTitle
        title="Data sources"
        note={`${shownCount === null ? pointCount : `${shownCount} of ${pointCount}`} points · ${sourceCount} ${sourceCount === 1 ? "source" : "sources"} · ${inUseCount} in use`}
      />
      <BarFill />

      <div ref={actionsRef} className="flex min-w-0 items-center gap-2 max-sm:w-full">
        <label className="relative w-75 min-w-30 shrink max-sm:w-full">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ui-hint" strokeWidth={1.5} aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="Search key, name or value"
            aria-label="Search key, name or value"
            className={cn(FIELD_BOX, "w-full pl-8 pr-8 [&::-webkit-search-cancel-button]:hidden")}
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => onQuery("")}
              className={cn("absolute right-1.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-ui-sm text-ui-3 hover:text-ui-1", FOCUS_RING)}
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          )}
        </label>

        <FiltersPopover {...filters} />

        <Menu.Root>
          <Menu.Trigger title="Data API" aria-label="Data API" className={ICON}>
            <MoreHorizontal strokeWidth={1.5} />
          </Menu.Trigger>
          <Menu.Content align="end" className="w-70">
            <Menu.Item className={ROW} onClick={() => copy(`${apiBase}/api/push`)}>
              <Link2 strokeWidth={1.5} />
              Copy the push URL (POST /api/push)
            </Menu.Item>
            <Menu.Item className={ROW} title={REPORT_NOTE} onClick={copyReport}>
              <Copy strokeWidth={1.5} />
              Copy troubleshooting report
            </Menu.Item>
            <Menu.Separator />
            <Menu.Item className={ROW} title={REPORT_NOTE} onClick={saveIt}>
              <Download strokeWidth={1.5} />
              Save troubleshooting report…
            </Menu.Item>
            <Menu.Separator />
            <Menu.Item className={ROW} onClick={() => setEndpointsOpen(true)}>
              <Waypoints strokeWidth={1.5} />
              Endpoints…
            </Menu.Item>
            <Menu.Item className={ROW} render={<a href={`${apiBase}/`} target="_blank" rel="noreferrer" />}>
              <ExternalLink strokeWidth={1.5} />
              Open the Data API index
            </Menu.Item>
            <Menu.Separator />
            <Menu.Item className={ROW} onClick={clearPushed}>
              <Trash2 strokeWidth={1.5} />
              Clear pushed values
            </Menu.Item>
          </Menu.Content>
        </Menu.Root>

        <PopoverParts.Root open={endpointsOpen} onOpenChange={setEndpointsOpen}>
          <PopoverParts.Content align="end" anchor={actionsRef} className="w-[min(520px,calc(100vw-32px))] p-2 text-body">
            <div className="max-h-[70vh] overflow-y-auto">
              <div className="px-2.5 pb-1.5 pt-2 text-caption text-ui-3">All data is served by the local Data API. Click a path to copy it</div>
              {endpoints.map((e) => (
                <button
                  key={`${e.method} ${e.path}`}
                  type="button"
                  onClick={() => copy(`${apiBase}${e.path}`)}
                  className={cn("grid w-full grid-cols-[44px_minmax(0,1fr)] gap-2.5 rounded-ui-sm px-2.5 py-2 text-left hover:bg-ui-hover", FOCUS_RING)}
                >
                  <span className={cn("pt-px font-ui-mono text-caption font-medium", e.method === "GET" ? "text-ui-ok" : "text-ui-warn")}>{e.method}</span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="block break-all font-ui-mono text-caption text-ui-1">{e.path}</span>
                    <span className="block text-caption text-ui-3">{e.description}</span>
                  </span>
                </button>
              ))}
            </div>
          </PopoverParts.Content>
        </PopoverParts.Root>
      </div>
    </PageBar>
  );
}

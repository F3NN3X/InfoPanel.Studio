import type { KeyboardEvent, RefObject } from "react";
import { House, Rocket, Settings } from "lucide-react";
import { SearchBox, useSearchShortcut } from "@/app-window/search-box";
import { desktopSetupClient } from "@/lib/desktop";
import { browserSetupClient, setupStatusText } from "@/lib/setup-request";
import { useSetupRequest } from "@/lib/use-setup-request";
import { cn } from "@/lib/utils";
import { useEnv } from "../env";
import { iconFor } from "../icons";
import type { HelpContent } from "../types";
import { SoonChip } from "./article-view";

interface SidebarProps {
  content: HelpContent;
  inputRef: RefObject<HTMLInputElement | null>;
  /** The open article, or null for Help home. */
  current: string | null;
  query: string;
  version: string | null;
  onQuery: (query: string) => void;
  onSubmit: () => void;
  onHome: () => void;
  onOpen: (article: string) => void;
}

const ITEM = "flex w-full flex-none cursor-pointer items-center gap-2.5 whitespace-normal rounded-lg border-0 px-2.5 text-left rail:justify-center rail:px-0 text-body font-medium";

/** The 248px sidebar: search, Help home, the nav groups, and the footer with Run setup again, Open Settings and the version. */
export function Sidebar({ content, inputRef, current, query, version, onQuery, onSubmit, onHome, onOpen }: SidebarProps) {
  const env = useEnv();
  const { request: setupRequest, start: startSetup } = useSetupRequest(env.desktop ? desktopSetupClient : browserSetupClient);
  const setupStatus = setupStatusText(setupRequest, { openStudio: !env.desktop });
  // Help in a browser tab cannot open Studio for the app, so its retry opens the tab itself: the new request waits for it.
  const retrySetup = () => {
    if (!env.desktop) window.open("/?studio=1", "_blank", "noopener");
    startSetup();
  };
  useSearchShortcut(inputRef);
  const searching = query.trim() !== "";
  const home = current === null && !searching;

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") onQuery("");
    else if (e.key === "Enter") onSubmit();
    else return;
    e.preventDefault();
  };

  return (
    <aside data-narrow className="flex min-h-0 w-62 shrink-0 rail:w-14 flex-col border-r border-s-side-line bg-s-side">
      <div role="search" className="px-3 pb-1.5 pt-3.5 rail:overflow-hidden rail:px-2">
        <SearchBox inputRef={inputRef} value={query} label="Search help" onChange={onQuery} onKeyDown={onKeyDown} />
      </div>
      <nav aria-label="Help topics" className="flex min-h-0 flex-1 flex-col gap-px overflow-auto px-2 pb-3 pt-1">
        <button type="button" aria-current={home ? "page" : undefined} onClick={onHome} title="Help home" className={cn(ITEM, "h-(--ui-h-field)", home ? "bg-s-nav-on text-s-t1 forced-colors:forced-color-adjust-none forced-colors:bg-[color:Highlight] forced-colors:text-[color:HighlightText]" : "bg-transparent text-s-soft hover:bg-s-nav-hover")}>
          <House className={cn("h-4.5 w-4.5", home ? "text-s-accent-text" : "text-s-dim")} />
          <span className="flex-1 rail:sr-only">Help home</span>
        </button>
        {content.groups.map((group) => (
          <div key={group.label} className="contents">
            <div className="px-2.5 pb-1.25 pt-3.5 rail:hidden text-caption font-medium text-s-dim">{group.label}</div>
            {group.articles.map((a) => {
              const on = current === a.id && !searching;
              const Icon = iconFor(a.icon);
              return (
                <button key={a.id} type="button" aria-current={on ? "page" : undefined} onClick={() => onOpen(a.id)} title={a.title} className={cn(ITEM, "min-h-8", on ? "bg-s-nav-on text-s-t1 forced-colors:forced-color-adjust-none forced-colors:bg-[color:Highlight] forced-colors:text-[color:HighlightText]" : "bg-transparent text-s-soft hover:bg-s-nav-hover")}>
                  <Icon className={cn("h-4.25 w-4.25 flex-none", on ? "text-s-accent-text" : "text-s-dim")} />
                  <span className="flex-1 rail:sr-only">{a.title}</span>
                  {a.status === "coming-soon" && <span className="contents rail:hidden"><SoonChip /></span>}
                </button>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="flex flex-col gap-2 border-t border-s-side-line px-3.5 py-3 rail:items-center rail:px-0">
        <button
          type="button"
          onClick={startSetup}
          title="Run setup again" className="flex cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left text-body text-s-t2 hover:text-s-t1"
        >
          <Rocket className="h-4.25 w-4.25 text-s-dim" />
          <span className="rail:sr-only">Run setup again</span>
        </button>
        {setupStatus && (
          <span role="status" className="text-micro text-s-dim rail:sr-only">
            {setupStatus.text}
            {setupStatus.retry && (
              <>
                {" "}
                <button type="button" onClick={retrySetup} className="cursor-pointer border-0 bg-transparent p-0 text-micro text-s-accent-text underline">{setupStatus.label}</button>
              </>
            )}
          </span>
        )}
        {env.desktop && (
          <div className="flex items-center gap-2.5">
            <button type="button" onClick={() => env.openSettings("general")} title={version ? `Open Settings (v${version})` : "Open Settings"} className="flex flex-1 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left text-body text-s-t2 hover:text-s-t1">
              <Settings className="h-4.25 w-4.25 text-s-dim" />
              <span className="rail:sr-only">Open Settings</span>
            </button>
            {version && <span className="text-micro text-s-dim rail:hidden">v{version}</span>}
          </div>
        )}
      </div>
    </aside>
  );
}

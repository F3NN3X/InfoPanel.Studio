import { useEffect, useRef, useState } from "react";
import { CircleHelp, RotateCcw, TriangleAlert } from "lucide-react";
import { SearchBox, useSearchShortcut } from "@/app-window/search-box";
import { TitleBar as WindowTitleBar } from "@/app-window/title-bar";
import { cn } from "@/lib/utils";
import { settingsHelpTarget } from "@/help/context";
import { errorText, ipc } from "./ipc";
import { displayAddress, serverCard } from "./model/cards";
import { restartText } from "./model/restart";
import { PAGE_NAMES, searchSettings, type PageId, type SearchEntry } from "./model/search";
import { NavGroupLabel, NavGroupToggle, NavItem, PAGE_ICONS, type NavGroup } from "./nav";
import { useStore } from "./store";
import type { SettingsRecovery } from "./types";
import { tone } from "./ui";

/** The rescue window's groups (app/settings.html): the App sections only. */
const NAV_GROUPS: NavGroup[] = [
  { label: "App", items: ["general", "server", "agents", "updates"] },
  { label: "Troubleshoot", items: ["diagnostics", "logs"] },
  { label: "InfoPanel Studio", items: ["about", "changelog"] },
  { label: "Advanced", items: ["actions", "touch", "publishers"], collapsed: true },
];

export function TitleBar() {
  return <WindowTitleBar title="InfoPanel Studio — Settings" />;
}

interface SidebarProps {
  groups?: NavGroup[];
  /** What search finds (the App sections' rows by default). */
  index?: SearchEntry<PageId>[];
}

/** The nav: groups with indicators, or the search results. */
export function Sidebar({ groups = NAV_GROUPS, index }: SidebarProps) {
  const { section, go, status, settings, update, lanIp, toast } = useStore();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [opened, setOpened] = useState<readonly string[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const results = searchSettings<PageId>(query, index);

  useSearchShortcut(input);

  const open = (i: number) => {
    const hit = results[i];
    if (!hit) return;
    setQuery("");
    go(hit.section, hit.row);
  };
  const card = serverCard(status, lanIp);
  const t = tone(card.tone);
  const updateBadge = update.state === "available" || update.state === "ready";

  return (
    <aside data-narrow className="flex w-59 shrink-0 rail:w-14 flex-col border-r border-s-side-line bg-s-side">
      <div className="px-3 pb-2.5 pt-3.5 rail:overflow-hidden rail:px-2">
        <SearchBox
          inputRef={input}
          value={query}
          label="Search settings"
          list={{ id: "settings-results", activeId: results.length ? `settings-result-${Math.min(active, results.length - 1)}` : undefined }}
          onChange={(value) => {
            setQuery(value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") setQuery("");
            else if (e.key === "ArrowDown" && results.length) setActive((a) => Math.min(results.length - 1, a + 1));
            else if (e.key === "ArrowUp" && results.length) setActive((a) => Math.max(0, a - 1));
            else if (e.key === "Enter") open(active);
            else return;
            e.preventDefault();
          }}
        />
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-auto px-2 pb-3 pt-1">
        {query ? (
          <>
            <div role="status" className="px-2.5 pb-1.5 pt-2 text-micro text-s-dim">{results.length === 0 ? "No matches" : `${results.length} result${results.length === 1 ? "" : "s"}`}</div>
            <div id="settings-results" role="listbox" aria-label="Settings search results" className="contents">
            {results.map((r, i) => {
              const Icon = PAGE_ICONS[r.section];
              return (
                <button
                  key={`${r.row}-${r.label}`}
                  id={`settings-result-${i}`}
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  tabIndex={-1}
                  onClick={() => open(i)}
                  className={cn("flex w-full cursor-pointer flex-col gap-0.5 rounded-lg border-0 px-2.5 py-2 text-left text-s-t1 hover:bg-s-nav-hover", i === active ? "bg-s-nav-hover outline outline-2 -outline-offset-2 outline-s-accent" : "bg-transparent")}
                >
                  <span className="text-body">{r.label}</span>
                  <span className="flex items-center gap-1 text-caption text-s-dim">
                    <Icon className="h-3.25 w-3.25" />
                    {PAGE_NAMES[r.section]}
                  </span>
                </button>
              );
            })}
            </div>
          </>
        ) : (
          <nav aria-label="Settings sections" className="contents">
            {groups.map((group) => {
              // A closed group opens from its label, and by itself while one of its pages is on show.
              const open = !group.collapsed || opened.includes(group.label) || group.items.includes(section);
              return (
                <div key={group.label} className="contents">
                  {group.collapsed ? (
                    <NavGroupToggle open={open} onToggle={() => setOpened((o) => (o.includes(group.label) ? o.filter((l) => l !== group.label) : [...o, group.label]))}>
                      {group.label}
                    </NavGroupToggle>
                  ) : (
                    <NavGroupLabel>{group.label}</NavGroupLabel>
                  )}
                  {/* The narrow rail has no labels to open a group from, so it shows every page. */}
                  <div className={cn("contents", !open && "hidden rail:contents")}>
                    {group.items.map((id) => (
                      <NavItem
                        key={id}
                        id={id}
                        on={section === id}
                        onClick={() => go(id)}
                        status={id === "server" ? card.title : id === "diagnostics" && settings.debug ? "Debug is on" : id === "updates" && updateBadge ? "Update available" : undefined}
                      >
                        {id === "server" && <span aria-hidden="true" className={cn("h-1.75 w-1.75 rounded-full", t.dot)} />}
                        {id === "diagnostics" && settings.debug && <span aria-hidden="true" className="h-1.75 w-1.75 rounded-full bg-s-amber" />}
                        {id === "updates" && updateBadge && (
                          <span aria-hidden="true" className="rounded-full bg-s-accent/18 px-1.5 py-px text-micro font-medium text-s-accent-text">
                            1
                          </span>
                        )}
                      </NavItem>
                    ))}
                  </div>
                </div>
              );
            })}
          </nav>
        )}
      </div>

      <div className="flex items-center gap-2.5 border-t border-s-side-line px-3.5 py-3 rail:flex-col rail:px-0">
        <span role="img" aria-label={card.title.replace("…", "")} title={`${card.title.replace("…", "")}: ${status.state === "running" ? displayAddress(status.host, status.port, lanIp) : stateWord(status.state)}`} className={cn("h-2 w-2 shrink-0 rounded-full", t.dot, t.halo)} />
        <div className="flex min-w-0 flex-1 flex-col rail:hidden">
          <span className="text-caption font-medium text-s-t2">{card.title.replace("…", "")}</span>
          <span className="truncate font-mono text-micro text-s-dim">{status.state === "running" ? displayAddress(status.host, status.port, lanIp) : stateWord(status.state)}</span>
        </div>
        <button
          type="button"
          title="Help (F1)"
          onClick={() => void ipc.openHelp(settingsHelpTarget(section)).catch((e) => toast(errorText(e), true))}
          className="flex h-6 cursor-pointer items-center gap-1 rounded-md border-0 bg-transparent px-1.5 text-caption text-s-muted hover:bg-s-nav-hover hover:text-s-t1"
        >
          <CircleHelp className="h-3.5 w-3.5" />
          <span className="rail:sr-only">Help</span>
        </button>
        <span className="text-micro text-s-dim rail:hidden">v{status.appVersion}</span>
      </div>
    </aside>
  );
}

function stateWord(state: string): string {
  return { stopped: "stopped", starting: "starting", restarting: "restarting" }[state] ?? "error";
}

/** The sticky amber bar: saved settings the running server hasn't picked up (SPEC 2.2). */
export function RestartBar() {
  const { barVisible, pending, undoRestart, restartServer } = useStore();
  if (!barVisible) return null;
  return (
    <div role="status" className="sticky top-0 z-[4] flex min-h-11 items-center gap-3 py-1.5 border-b border-s-bar-line bg-s-bar-bg px-7 max-sm:px-4">
      <RotateCcw className="h-4.5 w-4.5 shrink-0 text-s-bar-button" />
      <span className="flex-1 text-body text-s-bar-text">{restartText(pending)}</span>
      <button type="button" onClick={() => void undoRestart()} className="h-7.5 cursor-pointer rounded-ui-md border border-s-bar-button-line bg-transparent px-3 text-caption text-s-bar-text">
        Undo
      </button>
      <button type="button" aria-label="Restart server" onClick={() => void restartServer()} className="h-7.5 cursor-pointer rounded-ui-md border-0 bg-s-bar-button px-3 text-caption font-medium text-s-bar-button-text">
        {/* Complementary ranges, so one label shows at any fractional width. */}
        <span className="[@media(width<=800px)]:hidden">Restart server</span>
        <span className="[@media(width>800px)]:hidden">Restart</span>
      </button>
    </div>
  );
}

/** The text the recovery bar shows for `r`. */
export function recoveryText(r: SettingsRecovery): string {
  const what = r.kind === "unreadable" ? "couldn't be read" : "couldn't be used";
  const reset = r.backup
    ? "Reset it to the defaults (a copy is kept and start at login still stays as it is), or fix the file and restart InfoPanel Studio."
    : "No copy of it could be made, so it can't be reset here: fix or remove the file, then restart InfoPanel Studio.";
  return `settings.json ${what} (${r.detail}). The app is running on its defaults and won't change the file; the server stays stopped and start at login is left as it was. ${reset}`;
}

/** The red bar while settings.json could not be used at launch (F-012): why, the file, its backup and the reset. */
export function RecoveryBar() {
  const { refreshSettings, toast } = useStore();
  const [recovery, setRecovery] = useState<SettingsRecovery | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    // Outside the desktop app (or an older shell) there is no such command: no bar.
    Promise.resolve()
      .then(() => ipc.settingsRecovery())
      .then((r) => alive && setRecovery(r ?? null))
      .catch(() => alive && setRecovery(null));
    return () => {
      alive = false;
    };
  }, []);
  if (!recovery) return null;
  const reveal = (path: string) => void ipc.revealPath(path).catch((e) => toast(errorText(e), true));
  const reset = async () => {
    setBusy(true);
    try {
      await ipc.resetSettings();
      setRecovery(null);
      await refreshSettings();
      toast("Settings reset to the defaults");
    } catch (e) {
      toast(errorText(e), true);
    } finally {
      setBusy(false);
    }
  };
  const button = "h-7.5 cursor-pointer rounded-ui-md border border-s-red/40 bg-transparent px-3 text-caption text-s-red-text disabled:cursor-default disabled:opacity-50";
  return (
    <div role="alert" className="sticky top-0 z-[4] flex flex-wrap items-center gap-2.5 border-b border-s-red/30 bg-s-red/10 px-7 py-2.5 max-sm:px-4">
      <TriangleAlert className="h-4.5 w-4.5 shrink-0 text-s-red-text" />
      <span className="min-w-60 flex-1 text-body text-s-red-text">{recoveryText(recovery)}</span>
      <button type="button" className={button} onClick={() => reveal(recovery.file)}>
        Show file
      </button>
      {recovery.backup && (
        <button type="button" className={button} onClick={() => reveal(recovery.backup as string)}>
          Show backup
        </button>
      )}
      <button type="button" className={button} disabled={!recovery.backup || busy} onClick={() => void reset()}>
        Reset to defaults
      </button>
    </div>
  );
}

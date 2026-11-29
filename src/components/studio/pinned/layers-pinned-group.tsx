import { Eye, EyeOff, Pin, Plus } from "lucide-react";
import { FOCUS_RING } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Menu } from "@/components/ui/menu";
import type { MonitorProfile, ProfilePage } from "@/lib/layout";
import { PIN_KINDS, type PinKind } from "@/lib/pinned-edit";
import { cn } from "@/lib/utils";
import { zoneName } from "../inspector/zone-meta";
import { moduleIcon } from "../zone-icons";
import { lineOf } from "./pinned-line";

/** What Layers needs to list the screen's pinned layer above the page's widgets (a screen's page; not an imported profile's). */
export interface PinnedGroupHost {
  profile: MonitorProfile;
  page: ProfilePage;
  /** Open Pinned mode with the item selected. */
  onOpen: (id: string) => void;
  /** Hide the pinned layer on this page, or show it again (`page.hidePinned`). */
  onHide: (hide: boolean) => void;
  /** Pin a new item and open it in Pinned mode. */
  onAdd: (kind: PinKind) => void;
}

/**
 * Layers › Pinned · every page: the screen's pinned items, then the Island's agent prompt (display-only; it is set in Alerts
 * & Island and the eye does not touch it). A row opens Pinned mode with the item selected; the eye hides the whole layer on
 * this page. It sits above the page's widgets, which Layers lists as before.
 */
export function PinnedGroup({ host }: { host: PinnedGroupHost }) {
  const { profile, page } = host;
  const items = profile.pinned?.items ?? [];
  const agentPrompt = profile.island?.enabled === true && profile.island.notices.agents;
  const hidden = page.hidePinned === true;
  return (
    <section aria-label="Pinned layer" data-testid="layers-pinned" className="mb-1 flex shrink-0 flex-col border-b border-ui-subtle pb-1">
      <div className="flex h-8 items-center gap-1.5 pl-1.5 pr-0.5">
        <Pin aria-hidden className="h-3.5 w-3.5 shrink-0 text-ui-4" />
        <span className="text-caption font-medium text-ui-2">Pinned · every page</span>
        <span className="text-micro text-ui-4">{items.length}</span>
        <span className="flex-1" />
        <IconButton label={hidden ? `Show the pinned layer on ${page.name}` : `Hide the pinned layer on ${page.name}`} className="h-6 w-6 rounded-ui-sm text-ui-4 hover:bg-ui-hover hover:text-ui-2" onClick={() => host.onHide(!hidden)}>
          {hidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </IconButton>
        <Menu.Root>
          <Menu.Trigger aria-label="Pin a widget" title="Pin a widget" className={cn("inline-flex h-6 w-6 items-center justify-center rounded-ui-sm text-ui-4 hover:bg-ui-hover hover:text-ui-2", FOCUS_RING)}>
            <Plus aria-hidden className="h-3.5 w-3.5" />
          </Menu.Trigger>
          <Menu.Content side="bottom" align="end" sideOffset={4}>
            {PIN_KINDS.map((k) => (
              <Menu.Item key={k.id} onClick={() => host.onAdd(k)}>
                {k.name}
              </Menu.Item>
            ))}
          </Menu.Content>
        </Menu.Root>
      </div>
      {items.length === 0 && !agentPrompt && <p className="px-2 pb-1 text-caption text-ui-4">Nothing is pinned. Pin a page rail or a widget with +; it stays put on every page.</p>}
      <ul className={cn("flex flex-col gap-px px-2", hidden && "opacity-50")}>
        {items.map((it) => {
          const Icon = moduleIcon(it.placement.module);
          const name = it.name ?? zoneName({ ...it.placement, colStart: 1, rowStart: 1, colSpan: 1, rowSpan: 1, visible: true });
          return (
            <li key={it.id}>
              <button
                type="button"
                data-testid="layers-pinned-row"
                title={lineOf(it, profile)}
                onClick={() => host.onOpen(it.id)}
                className={cn("flex h-(--ui-h-control) w-full items-center gap-1.5 rounded-ui-sm px-1.5 text-left hover:bg-ui-hover", FOCUS_RING, !it.visible && "text-ui-4")}
              >
                <Icon aria-hidden className="h-3.5 w-3.5 shrink-0 text-ui-4" />
                <span className="min-w-0 flex-1 truncate text-caption text-ui-2">{name}</span>
                <span className="shrink-0 text-micro text-ui-4">{lineOf(it, profile).split(" · ")[0]}</span>
              </button>
            </li>
          );
        })}
        {agentPrompt && (
          <li data-testid="layers-pinned-agent" className="flex h-(--ui-h-control) items-center gap-1.5 px-1.5 text-ui-4" title="The Island shows it; set it in Alerts & Island">
            <Pin aria-hidden className="h-3.5 w-3.5 shrink-0 opacity-0" />
            <span className="min-w-0 flex-1 truncate text-caption">Agent prompt</span>
            <span className="shrink-0 text-micro">Set in Alerts & Island</span>
          </li>
        )}
      </ul>
    </section>
  );
}

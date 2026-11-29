import { useState, type ReactNode } from "react";
import { Cast, Copy, Trash2 } from "lucide-react";
import type { DashboardConfig, MonitorProfile, ProfilePage } from "@/lib/layout";
import { profileGap } from "@/lib/profile-grid";
import { ContextTip } from "./context-tip";
import { PAGE_TIP_KEY, TIPS } from "./quick-tips";
import { resolveTheme } from "@/lib/theme";
import { themeState } from "@/lib/theme-state";
import { SECTION_IDS, type SectionId } from "@/lib/theme-model";
import { cn } from "@/lib/utils";
import { ColsRows, NumberInput, PageHeader, PageRow, SnapSection } from "./page-settings-parts";
import { pageIcon } from "./page-icons";
import { cycleLabel } from "./page-tabs";
import { resetInheritance } from "./inheritance-actions";
import { themeLabel } from "./theme-view-model";
import type { InheritanceContext } from "./use-inheritance";

interface PageInspectorProps {
  profile: MonitorProfile;
  page: ProfilePage;
  inherit: InheritanceContext;
  onRename: (id: string, name: string) => void;
  /** Open the page's icon picker. */
  onIcon: (id: string) => void;
  onDuplicate: (id: string) => void;
  /** Ask to delete (the page tabs confirm it). */
  onDelete: (id: string) => void;
  /** LIVE: send the kiosks to this page now (runtime, never saved). */
  onShowOnKiosks: () => void;
  /** Snap items to grid (Edit v3 SPEC §10.1), one undo step. */
  onSnapItems: (on: boolean) => void;
  /** Columns × rows (refused when a widget wouldn't fit, decision Q5) and gap. */
  onGrid: (cols: number, rows: number) => void;
  onGap: (gap: number) => void;
}

const SECTION_LABEL = "text-caption font-medium text-ui-3";
const ACTION =
  "flex h-8 items-center justify-center gap-1.5 rounded-8 border border-ui-strong bg-ui-raised px-3 text-body font-medium text-ui-2 transition-colors hover:bg-ui-hover hover:text-ui-1 disabled:pointer-events-none disabled:opacity-40";

/** The rotation LinkRow's value: "Included · every 20 s", "Not included", "Rotation off". */
function rotationText(profile: MonitorProfile, page: ProfilePage): string {
  const rotate = profile.rotate;
  if (!rotate?.enabled) return "Rotation off";
  const included = !rotate.pages || rotate.pages.length === 0 || rotate.pages.includes(page.id);
  return included ? `Included · every ${cycleLabel(rotate.seconds)}` : "Not included";
}

/**
 * The screen's theme by name, from the snapshot of the theme it last applied, and a swatch. A screen with a look but
 * no snapshot is a custom look.
 */
function themeOf(inherit: InheritanceContext, profile: MonitorProfile): { name: string; swatch: string } {
  const state = themeState(inherit.config, { kind: "profile", profileId: profile.id });
  return { name: themeLabel(state), swatch: `hsl(${resolveTheme(profile).tokens.background})` };
}

/** The page's Name: committed on Enter or blur, so a rename is one undo step. */
function NameRow({ page, onRename }: { page: ProfilePage; onRename: (name: string) => void }) {
  const [draft, setDraft] = useState(page.name);
  const commit = () => {
    const name = draft.trim();
    if (name && name !== page.name) onRename(name);
    else setDraft(page.name);
  };
  return (
    <label className="flex min-h-7 items-center justify-between gap-2.5 text-caption text-ui-4">
      <span className="shrink-0">Name</span>
      <input
        value={draft}
        aria-label="Page name"
        spellCheck={false}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setDraft(page.name);
            e.currentTarget.blur();
          }
        }}
        className="h-7 min-w-0 max-w-42.5 flex-1 rounded-md border border-transparent bg-transparent px-1.5 text-right text-caption text-ui-1 outline-none hover:border-ui-default focus:border-ui-accent"
      />
    </label>
  );
}

function Block({ label, children, labelClassName }: { label: string; children: ReactNode; labelClassName?: string }) {
  return (
    <section className="space-y-2 border-b border-s-divider px-4 py-3">
      <h3 className={cn(SECTION_LABEL, labelClassName)}>{label}</h3>
      {children}
    </section>
  );
}

/** Reset page: every section the page customises follows its screen again (its values stay stored), as one config change, so one undo step. */
export function resetPageLook(config: DashboardConfig, profileId: string, pageId: string, sections: readonly SectionId[]): DashboardConfig {
  const scope = { level: "page", profileId, pageId } as const;
  return sections.reduce((cfg, sec) => resetInheritance(cfg, sec, scope), config);
}

/** The sections a page customises over its screen's theme (`follow[sec] === false`). */
export const customSections = (page: ProfilePage): SectionId[] => SECTION_IDS.filter((sec) => page.widgetTheme?.follow?.[sec] === false);

/**
 * The inspector with nothing selected (Edit v3 SPEC §10.1; the declutter D3 layout): the page being edited. Snap items to grid
 * with the Alt hint; Name, Icon, Grid (columns × rows, gap), Size (read-only: it is the screen's, set in Screen settings) and
 * Rotation; one Look card (the screen's theme, how many sections this page sets itself, Edit in Theme, Reset page); LIVE "Show
 * on kiosks now". Duplicate and Delete page are in the header's ⋯.
 */
export function PageInspector({ profile, page, inherit, onRename, onIcon, onDuplicate, onDelete, onShowOnKiosks, onSnapItems, onGrid, onGap }: PageInspectorProps) {
  const Icon = pageIcon(page.icon);
  const custom = customSections(page);
  const pageScope = { kind: "page", pageId: page.id } as const;
  const theme = themeOf(inherit, profile);
  const only = profile.pages.length <= 1;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        name={page.name}
        entries={[
          { id: "duplicate", label: "Duplicate page", icon: <Copy />, onSelect: () => onDuplicate(page.id) },
          { id: "delete", label: "Delete page", icon: <Trash2 />, danger: true, disabled: only, title: only ? "A screen keeps at least one page" : undefined, onSelect: () => onDelete(page.id) },
        ]}
      />
      <div className="min-h-0 flex-1 overflow-y-auto pb-3">
        <ContextTip text={TIPS.move} storageKey={PAGE_TIP_KEY} />
        <SnapSection snapItems={page.snapItems !== false} onSnapItems={onSnapItems} />
        <section className="flex flex-col gap-1.5 border-b border-s-divider px-3.5 py-3">
          <NameRow key={`${page.id}:${page.name}`} page={page} onRename={(name) => onRename(page.id, name)} />
          <div className="flex min-h-7 items-center justify-between gap-2.5 text-caption text-ui-4">
            <span className="shrink-0">Icon</span>
            <button
              type="button"
              onClick={() => onIcon(page.id)}
              className="flex h-7 items-center gap-1.5 rounded-md border border-ui-default bg-ui-app px-2 text-caption text-ui-1 hover:bg-ui-hover"
            >
              {Icon ? <Icon className="h-4 w-4" /> : null}
              {page.icon ?? "None"}
            </button>
          </div>
          <ColsRows cols={profile.cols} rows={profile.rows} onGrid={onGrid} />
          <PageRow label="Gap">
            <NumberInput label="Gap" value={profile.gap ?? profileGap(profile)} min={0} max={64} onCommit={onGap} />
            <span className="text-ui-4">px</span>
          </PageRow>
          <PageRow label="Size">
            <span data-testid="page-size">{`${profile.width} × ${profile.height}`}</span>
            <button
              type="button"
              title="The size belongs to the screen: change it in Screen settings"
              onClick={() => inherit.navigateTo({ view: "screens", profileId: profile.id })}
              className="rounded-sm text-ui-accent-text hover:underline"
            >
              Screen settings ↗
            </button>
          </PageRow>
          <PageRow label="Rotation">
            <button
              type="button"
              title="Page order and rotation live in Screens"
              onClick={() => inherit.navigateTo({ view: "screens", profileId: profile.id, section: "rotation" })}
              className="truncate rounded-sm hover:underline"
            >
              {rotationText(profile, page)}
            </button>
          </PageRow>
        </section>

        <Block label="Look">
          <div data-testid="page-look" className="flex items-center gap-2.5 rounded-lg border border-ui-default bg-ui-raised px-2.5 py-2">
            <span className="h-4 w-4 shrink-0 rounded-4 border border-white/15" style={{ background: theme.swatch }} />
            <span className="flex min-w-0 flex-1 flex-col gap-px">
              <span className="truncate text-body font-medium text-ui-1">{theme.name}</span>
              <span data-testid="page-look-count" className="truncate text-micro text-ui-3">
                {custom.length > 0 ? `${custom.length} ${custom.length === 1 ? "section" : "sections"} set on this page` : `Follows ${profile.name} completely`}
              </span>
            </span>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => inherit.navigateTo({ view: "theme", themeScope: pageScope, profileId: profile.id })}
              className={cn(ACTION, "flex-1")}
            >
              Edit in Theme ↗
            </button>
            <button
              type="button"
              disabled={custom.length === 0}
              title={custom.length === 0 ? "This page already follows the screen" : `Make this page follow ${profile.name} again. Its values stay stored.`}
              onClick={() => inherit.setConfig((c) => resetPageLook(c, profile.id, page.id, custom))}
              className={cn(ACTION, "flex-1")}
            >
              Reset page
            </button>
          </div>
        </Block>

        <Block label="Live" labelClassName="text-ui-ok-text">
          <button
            type="button"
            onClick={onShowOnKiosks}
            className="flex h-8 w-full items-center justify-center gap-1.5 rounded-8 border border-ui-live/45 bg-ui-live/12 text-body font-medium text-ui-ok-text transition-colors hover:bg-ui-live/20"
          >
            <Cast className="h-4 w-4" strokeWidth={1.75} /> Show on kiosks now
          </button>
          <p className="mt-1.5 text-pretty text-micro leading-[1.4] text-ui-4">
            Switches the kiosks to this page right away. Not part of your design, so saving doesn't change it.
          </p>
        </Block>
      </div>
    </div>
  );
}

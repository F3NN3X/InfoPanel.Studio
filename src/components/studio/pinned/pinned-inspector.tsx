import { useState } from "react";
import { Copy, Grid3x3, Hand, LayoutPanelLeft, MoreHorizontal, Pin, TriangleAlert, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ContextMenu } from "@/components/ui/context-menu";
import { IconButton } from "@/components/ui/icon-button";
import { Tabs } from "@/components/ui/tabs";
import { SettingRow as UiSettingRow } from "@/components/ui/setting-row";
import { Toggle } from "@/components/ui/toggle";
import type { DashboardConfig, MonitorProfile, ProfilePage } from "@/lib/layout";
import { cellsText, islandClash, PIN_MIN_THICKNESS, pinnedThicknessMax, railOverflow, sameSizeProfiles, showChoice, withShow, withShownPage, type ShowChoice, unpinBlocked } from "@/lib/pinned-edit";
import { clampCells, isEdgePin, PINNED_EDGES, type PinnedEdge, type PinnedEdgeItem, type PinnedItem } from "@/lib/pinned";
import { RAIL_MODULE } from "@/lib/rail";
import { modules } from "@/modules";
import type { ModuleSetting, ModuleSettingValue } from "@/modules/types";
import { PanelSection } from "../panel-section";
import { SettingRow } from "../setting-control";
import { SegmentedRow, SliderRow, TextRow } from "../setting-rows";
import { KeysEditor } from "../keys-editor";
import { TouchRows } from "../touch-rows";

/** A change to the item; `key` coalesces the steps of one field (a slider's drag is one undo step). */
export type ItemUpdate = (fn: (it: PinnedItem) => PinnedItem, key?: string) => void;

interface PinnedInspectorProps {
  config: DashboardConfig;
  profile: MonitorProfile;
  page: ProfilePage;
  item: PinnedItem;
  update: ItemUpdate;
  onHidePinned: (hide: boolean) => void;
  onCopy: () => void;
  onRemove: () => void;
  onEditRail: () => void;
  /** A grid pin's conflicts: the page widgets under its cells, each with its Move fix. */
  conflicts: readonly PinConflictRow[];
  onFix: (c: PinConflictRow) => void;
  /** Move every covered widget out from under the pin: one undo step. */
  onFixAll: (conflicts: readonly PinConflictRow[]) => void;
  /** A grid pin back to the page as a widget, at its cells when they are free. */
  onMoveToPage: () => void;
}

/** A conflict as the inspector lists it. */
export interface PinConflictRow {
  pageId: string;
  placementId: string;
  pageName: string;
  name: string;
}

const EDGE_LABELS: Record<PinnedEdge, string> = { left: "Left", right: "Right", top: "Top", bottom: "Bottom" };

/** The widget's own settings the inspector lists here: the simple kinds a pinned widget's look needs, shown while they apply. */
const listed = (def: ModuleSetting, values: Record<string, ModuleSettingValue>) =>
  !def.hidden && !def.section && !def.optionsFrom && ["boolean", "select", "number", "text"].includes(def.type) && (def.visibleIf?.(values) ?? true);

/**
 * The inspector for a pinned item (mockup 08, the `editor` fixture; Pin / Widget tabs since declutter D3). Pin: the name, the
 * pages it shows on, its edge, make room or float, its size and inset, the page's own "hide", and the covered widgets with
 * Move and Move all; its ⋯ holds Unpin, Use on every profile of this size and Delete. Widget: the widget's settings, and for a
 * rail its items and what a touch does. Every change is one undo step and saves into the profile's `pinned`.
 */
export function PinnedInspector({ config, profile, page, item, update, onHidePinned, onCopy, onRemove, onEditRail, conflicts, onFix, onFixAll, onMoveToPage }: PinnedInspectorProps) {
  const mod = modules.find((m) => m.id === item.placement.module);
  const values: Record<string, ModuleSettingValue> = Object.fromEntries((mod?.settings ?? []).map((d) => [d.key, item.placement.settings?.[d.key] ?? d.default]));
  const rail = item.placement.module === RAIL_MODULE && isEdgePin(item);
  const choice = showChoice(item, page.id);
  const order = profile.pages.map((p) => p.id);
  const overflow = rail && isEdgePin(item) ? railOverflow(item, profile) : null;
  const others = sameSizeProfiles(config, profile).length;
  const setSetting = (key: string, value: ModuleSettingValue) =>
    update((it) => ({ ...it, placement: { ...it.placement, settings: { ...it.placement.settings, [key]: value } } }), `pinned:${item.id}:${key}`);
  const [tab, setTab] = useState<"pin" | "widget">("pin");
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const hasWidget = mod !== undefined;
  const shown = tab === "widget" && hasWidget ? "widget" : "pin";
  const noCopy = others === 0 ? `No other profile is ${profile.width} × ${profile.height}` : undefined;
  return (
    <div className="flex flex-col">
      <div className="flex items-start gap-2 px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-title font-semibold text-ui-1">{item.name ?? mod?.title ?? item.placement.module}</h2>
          <p className="text-caption text-ui-3">
            {mod?.title ?? item.placement.module} · {isEdgePin(item) ? `${item.thickness} px ${item.edge === "left" || item.edge === "right" ? "wide" : "high"}` : `in place · ${cellsText(clampCells(item.at, profile.cols, profile.rows))}`}
          </p>
        </div>
        <IconButton
          label="More"
          aria-haspopup="menu"
          aria-expanded={menu !== null}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.right - 220, y: r.bottom + 4 });
          }}
        >
          <MoreHorizontal className="h-4 w-4" />
        </IconButton>
        {menu && (
          <ContextMenu
            x={menu.x}
            y={menu.y}
            testId="pinned-inspector-menu"
            // Unpin puts the widget back on the page; only Delete removes it (the owner: an unpinned widget must not vanish).
            entries={[
              { id: "unpin", label: "Unpin", icon: <Undo2 />, disabled: unpinBlocked(item) !== null, title: unpinBlocked(item) ?? "Back on this page, where it fits", onSelect: onMoveToPage },
              { id: "copy", label: "Use on every profile of this size", icon: <Copy />, disabled: others === 0, title: noCopy, onSelect: onCopy },
              "separator",
              { id: "delete", label: "Delete", icon: <Trash2 />, danger: true, onSelect: onRemove },
            ]}
            onClose={() => setMenu(null)}
          />
        )}
      </div>
      <Tabs
        label="Pinned widget"
        value={shown}
        onChange={setTab}
        className="mx-4 gap-3.5"
        tabClassName="h-8 text-caption"
        tabs={[
          { value: "pin", label: "Pin" },
          { value: "widget", label: "Widget", disabled: !hasWidget, title: hasWidget ? undefined : "This widget has no settings of its own" },
        ]}
      />
      {shown === "pin" && <PanelSection id="pinned-pin" title="Pin" icon={Pin}>
        <TextRow label="Name" value={item.name ?? ""} placeholder={mod?.title} onChange={(name) => update((it) => (name ? { ...it, name } : withoutName(it)), `pinned:${item.id}:name`)} />
        <SegmentedRow
          label="Show on"
          value={choice}
          onChange={(v) => update((it) => withShow(it, v as ShowChoice, page.id))}
          options={[
            { value: "this", label: "This page" },
            { value: "some", label: "Some pages" },
            { value: "all", label: "All pages" },
          ]}
        />
        {choice === "some" && (
          <fieldset className="space-y-1">
            <legend className="sr-only">Pages it shows on</legend>
            {profile.pages.map((p) => (
              <UiSettingRow key={p.id} label={p.name}>
                <Toggle checked={item.show === "all" || item.show.pages.includes(p.id)} onChange={(on) => update((it) => withShownPage(it, p.id, on, order))} label={`Show on ${p.name}`} />
              </UiSettingRow>
            ))}
          </fieldset>
        )}
        {isEdgePin(item) ? (
          <EdgeRows item={item} profile={profile} update={(fn, key) => update((it) => (isEdgePin(it) ? fn(it) : it), key)} />
        ) : (
          <>
            <UiSettingRow label="Cells">
              <span className="text-body text-ui-1">{cellsText(clampCells(item.at, profile.cols, profile.rows))}</span>
            </UiSettingRow>
            <p className="text-caption text-ui-3">It keeps these cells on every page it shows on; widgets on those pages go around it. Move or size it on the canvas.</p>
            {conflicts.length > 0 && (
              <div role="note" aria-label="Conflicts" className="space-y-1">
                <p className="flex gap-1.5 text-caption text-ui-warn">
                  <TriangleAlert aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {`It covers ${conflicts.length === 1 ? "a widget" : `${conflicts.length} widgets`} on ${conflicts.length === 1 ? "a page" : "its pages"}, drawn under it until moved.`}
                </p>
                {conflicts.length > 1 && (
                  <Button small onClick={() => onFixAll(conflicts)}>
                    Move all
                  </Button>
                )}
                <ul className="space-y-1">
                  {conflicts.map((c) => (
                    <li key={`${c.pageId}:${c.placementId}`} className="flex items-center justify-between gap-2 text-body">
                      <span className="min-w-0 truncate text-ui-2">{`${c.name} · ${c.pageName}`}</span>
                      <Button small aria-label={`Move ${c.name} on ${c.pageName}`} onClick={() => onFix(c)}>
                        Move
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
        <UiSettingRow label={`Hide the pinned layer on ${page.name}`}>
          <Toggle checked={page.hidePinned === true} onChange={onHidePinned} label={`Hide the pinned layer on ${page.name}`} />
        </UiSettingRow>
      </PanelSection>}
      {shown === "widget" && mod && (
        <PanelSection id="pinned-widget" title={rail ? "Rail" : mod.title} icon={LayoutPanelLeft}>
          {(mod.settings ?? []).filter((d) => listed(d, values)).map((def) => (
            <SettingRow key={def.key} def={def} value={values[def.key]} onChange={(v) => setSetting(def.key, v)} sources={null} />
          ))}
          {rail && (
            <>
              {overflow && (
                <p role="note" className="flex gap-1.5 text-caption text-ui-warn">
                  <TriangleAlert aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {`Its items need ${overflow.need} px and the rail is ${overflow.have} px high: the last ones scroll. Remove some, or turn off the clock or the chip.`}
                </p>
              )}
              <Button small className="mt-1" onClick={onEditRail}>
                Edit rail items
              </Button>
            </>
          )}
        </PanelSection>
      )}
      {shown === "widget" && rail && (
        <PanelSection id="pinned-touch" title="Touch" icon={Hand}>
          <TouchLine gesture="Tap a page icon" action="Open the page" />
          <TouchLine gesture="Tap Auto or Locked" action="Rotate pages, or stay" />
          <TouchLine gesture="Swipe on the page" action="Next or previous page" />
          <p className="text-caption text-ui-3">An item's own tap, hold and double tap are set in Edit rail items.</p>
        </PanelSection>
      )}
      {shown === "widget" && item.placement.module === "Keys" && (
        <PanelSection id="pinned-keys" title="Keys" icon={Grid3x3}>
          <KeysEditor
            keys={item.placement.keys}
            pages={profile.pages}
            onChange={(keys, key) =>
              update((it) => {
                const { keys: _old, ...placement } = it.placement;
                return { ...it, placement: keys ? { ...placement, keys } : placement };
              }, key && `pinned:${item.id}:${key}`)
            }
          />
        </PanelSection>
      )}
      {shown === "widget" && mod && !rail && (
        <PanelSection id="pinned-touch" title="Touch" icon={Hand}>
          <TouchRows
            touch={item.placement.touch}
            pages={profile.pages}
            onChange={(touch, g) =>
              update((it) => {
                const { touch: _old, ...placement } = it.placement;
                return { ...it, placement: touch ? { ...placement, touch } : placement };
              }, `pinned:${item.id}:touch:${g}`)
            }
          />
        </PanelSection>
      )}
    </div>
  );
}

/** An edge item's rows: its edge (and the Island on it), make room or float, its size and its distance off the edge. */
function EdgeRows({ item, profile, update }: { item: PinnedEdgeItem; profile: MonitorProfile; update: (fn: (it: PinnedEdgeItem) => PinnedEdgeItem, key?: string) => void }) {
  const clash = islandClash(profile.island, item);
  const side = item.edge === "left" || item.edge === "right";
  return (
    <>
      <SegmentedRow label="Edge" value={item.edge} onChange={(v) => update((it) => ({ ...it, edge: v as PinnedEdge }))} options={PINNED_EDGES.map((e) => ({ value: e, label: EDGE_LABELS[e] }))} />
      {clash && (
        <p role="note" className="flex gap-1.5 text-caption text-ui-warn">
          <TriangleAlert aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          The Island is on this edge too and draws over this widget. Move one of them, or turn off Reserve space so the page starts under the Island alone.
        </p>
      )}
      <SegmentedRow
        label="Page content"
        value={item.mode}
        onChange={(v) => update((it) => ({ ...it, mode: v === "float" ? "float" : "room" }))}
        options={[
          { value: "room", label: "Make room" },
          { value: "float", label: "Float on top" },
        ]}
      />
      <p className="text-caption text-ui-3">{item.mode === "room" ? "Pages lay out in the space it leaves." : "It lies over the page, which keeps its whole space."}</p>
      <SliderRow label="Size" value={item.thickness} min={PIN_MIN_THICKNESS} max={pinnedThicknessMax(item.edge, profile)} unit="px" fallback={item.thickness} onChange={(n) => update((it) => ({ ...it, thickness: Math.max(1, Math.round(n)) }), `pinned:${item.id}:size`)} />
      <SliderRow
        label="Off the edge"
        hint={side ? "Its distance from the screen's edge, and from the top and bottom." : "Its distance from the screen's edge."}
        value={item.inset ?? 0}
        min={0}
        max={48}
        unit="px"
        fallback={0}
        onChange={(n) => update((it) => (n > 0 ? { ...it, inset: Math.round(n) } : withoutInset(it)), `pinned:${item.id}:inset`)}
      />
    </>
  );
}

function withoutName(it: PinnedItem): PinnedItem {
  const { name: _gone, ...rest } = it;
  return rest;
}

function withoutInset(it: PinnedEdgeItem): PinnedEdgeItem {
  const { inset: _gone, ...rest } = it;
  return rest;
}

function TouchLine({ gesture, action }: { gesture: string; action: string }) {
  return (
    <div className="flex min-h-7.5 items-center justify-between gap-3 text-body">
      <span className="text-ui-3">{gesture}</span>
      <span className="text-ui-1">{action}</span>
    </div>
  );
}

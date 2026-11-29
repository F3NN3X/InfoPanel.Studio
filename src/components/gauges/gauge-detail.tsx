/**
 * The Gauges tab's right pane (spec §5), shown when a gauge is selected: a large live preview (the sweep with play and a scrubber,
 * or the sensor picked in "Preview with"), name, "kind · where", times placed, and the actions: Edit (Customize a copy for a preset),
 * Add to canvas and a ⋯ menu for Duplicate, Export, Rename and Delete. A sensor here is only for looking: it is not saved with the gauge.
 */
import { useState } from "react";
import { MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Menu } from "@/components/ui/menu";
import { SensorField } from "@/components/studio/widget-editor/sensor-field";
import { cn } from "@/lib/utils";
import { KIND_LABEL, type GaugeEntry } from "@/lib/gauge-studio/model";
import type { GaugeActions } from "./gauge-actions";
import { GaugeView } from "./gauge-view";
import { PlayControls } from "./play-controls";
import { useGaugeView, useLiveReading } from "./use-gauge-view";
import { usePlayback } from "./use-playback";

export interface GaugeDetailProps {
  entry: GaugeEntry;
  /** Shown in a bottom sheet (a narrow viewport): fills it instead of a 320 px side column. */
  sheet?: boolean;
  /** Copies placed, for a library gauge (undefined for the others): "Placed N times". */
  copies?: number;
  /** Its older versions (the copies kept before an update), and the link that lists them. */
  older?: { count: number; onOpen: () => void };
  scope: Record<string, string>;
  /** What the pane's buttons do: the same actions as the card's menu. */
  actions: GaugeActions;
  /** Given for a library gauge only: a preset or a profile's gauge has no name or file of its own to change. */
  onRename?: () => void;
  onDelete?: () => void;
  /** The preview sensor picker's "Open data explorer". */
  onOpenSources: () => void;
}

export function GaugeDetail({ entry, sheet, copies, older, scope, actions, onRename, onDelete, onOpenSources }: GaugeDetailProps) {
  const playback = usePlayback();
  const [view, setView] = useGaugeView();
  const live = useLiveReading(view, entry.min, entry.max);
  const [picking, setPicking] = useState(false);
  const { edit, secondary } = actions;
  const choices = secondary.find((a) => a.choices)?.choices ?? [];
  const [add, ...rest] = secondary;
  return (
    <aside
      aria-label="Gauge details"
      className={cn(
        "flex flex-col gap-4 overflow-y-auto bg-ui-panel p-4 font-ui",
        sheet ? "min-w-0 flex-1" : "w-80 shrink-0 border-l border-ui-subtle",
      )}
    >
      <div className={cn("flex aspect-square w-full items-center justify-center rounded-ui-lg border border-ui-subtle bg-ui-app", sheet && "max-w-62 self-center")}>
        <GaugeView gauge={entry.gauge} frames={entry.frames} p={live.p ?? playback.p} size={248} scope={scope} />
      </div>
      {live.p === null && <PlayControls playback={playback} />}
      <div>
        <div className="truncate text-title font-medium text-ui-1">{entry.name}</div>
        <div className="font-ui-mono text-micro text-ui-3">
          {KIND_LABEL[entry.kind]} · {entry.where}
        </div>
        {copies !== undefined && <div className="mt-1 text-caption text-ui-3">{copies === 0 ? "Not placed yet" : `Placed ${copies} time${copies === 1 ? "" : "s"}`}</div>}
        {older && older.count > 0 && (
          <button type="button" onClick={older.onOpen} className="mt-1 rounded-ui-sm text-caption text-ui-accent-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent">
            {older.count} older version{older.count === 1 ? "" : "s"}
          </button>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Button variant="primary" onClick={edit.run} icon={<Pencil strokeWidth={1.5} />} className="min-w-0 flex-1">
            {entry.source.kind === "preset" ? "Customize a copy" : "Edit"}
          </Button>
          {add && (
            <Button
              onClick={add.choices ? () => setPicking((p) => !p) : add.run}
              disabled={add.disabled}
              title={add.title}
              aria-expanded={add.choices ? picking : undefined}
              icon={<Plus strokeWidth={1.5} />}
              className="min-w-0 flex-1"
            >
              {add.label}
            </Button>
          )}
          <Menu.Root>
            <Menu.Trigger
              aria-label="More gauge actions"
              title="More"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-ui-md border border-ui-strong bg-ui-raised text-ui-2 hover:border-ui-hover-edge hover:text-ui-1 data-popup-open:text-ui-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent"
            >
              <MoreHorizontal className="h-4 w-4" />
            </Menu.Trigger>
            <Menu.Content className="min-w-48" align="end">
              {rest.map((a) => (
                <Menu.Item key={a.label} className="justify-start gap-2" disabled={a.disabled} title={a.title} onClick={a.run}>
                  <a.icon className="h-3.5 w-3.5" strokeWidth={1.5} /> {a.label}
                </Menu.Item>
              ))}
              {onRename && onDelete && (
                <>
                  <Menu.Separator />
                  <Menu.Item className="justify-start gap-2" onClick={onRename}>
                    <Pencil className="h-3.5 w-3.5" strokeWidth={1.5} /> Rename
                  </Menu.Item>
                  <Menu.Item danger className="justify-start gap-2" onClick={onDelete}>
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} /> Delete from library…
                  </Menu.Item>
                </>
              )}
            </Menu.Content>
          </Menu.Root>
        </div>
        {picking && choices.length > 0 && (
          <div role="group" aria-label="Canvas zones" className="flex flex-col gap-1 rounded-ui-md border border-ui-subtle p-1">
            {choices.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setPicking(false);
                  c.run();
                }}
                className="h-8 truncate rounded-ui-sm px-2 text-left text-body text-ui-1 hover:bg-ui-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent"
              >
                {c.label}
              </button>
            ))}
          </div>
        )}
      </div>
      <SensorField label="Preview with" hint="Only for looking: not saved with the gauge" value={view.sensor ?? undefined} onChange={(sensor) => setView({ sensor: sensor ?? null })} onOpenExplorer={onOpenSources} />
      {entry.source.kind === "preset" && <p className="text-caption leading-snug text-ui-3">Customizing saves a draft copy in your library as soon as you change something, so leaving the editor never loses work</p>}
    </aside>
  );
}

import { useState, type ReactNode } from "react";
import { Check, Copy, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FIELD_BOX } from "@/components/ui/field";
import { Segmented } from "@/components/ui/segmented";
import { SHAPE_CLASSES } from "@/lib/infopanel/templates/layout";
import { cn } from "@/lib/utils";
import { CLASSIC_LOOK } from "@/looks/ids";
import type { ResolvedVariant } from "@/looks/look";
import { cellPx, formatPanel, PANEL_PRESETS, parsePanel, QA_DATA, type Panel, type QaData } from "@/qa/engine";
import type { UserScreens } from "./user-screens";

const SELECT = cn(FIELD_BOX, "h-7 max-w-56 cursor-pointer px-2 text-caption");
const DATA_NAME: Readonly<Record<QaData, string>> = { fixtures: "Fixtures", stress: "Stress", live: "Live" };
const DATA_TIP: Readonly<Record<QaData, string>> = { fixtures: "The snapshot and demo streams", stress: "The same pushed to long text and top values", live: "The server's own data" };

/** A Panel as the bar says it: `1920×550 · 12×12 → 156×42`. */
export function panelText(panel: Panel): string {
  const cell = cellPx(panel);
  return `${panel.width}×${panel.height} · ${panel.cols}×${panel.rows} → ${Math.round(cell.w)}×${Math.round(cell.h)}`;
}

/** The Panel picker: the user's screens, then the app's sizes by shape with their hints; a Panel from the URL that is neither stays listed. */
function PanelPicker({ panel, screens, onPanel }: { panel: Panel; screens?: UserScreens; onPanel: (p: Panel) => void }) {
  const value = formatPanel(panel);
  const listed = [...(screens?.screens ?? []).map((s) => s.panel), ...PANEL_PRESETS.map((p) => p.panel)].some((p) => formatPanel(p) === value);
  return (
    <label className="flex items-center gap-2">
      <span className="text-caption text-ui-3">Panel</span>
      <select aria-label="Panel" data-qa2-panel={value} className={SELECT} value={value} onChange={(e) => onPanel(parsePanel(e.target.value) ?? panel)}>
        {!listed && <option value={value}>{`Custom ${panel.width}×${panel.height}`}</option>}
        {!!screens?.screens.length && (
          <optgroup label="Your screens">
            {screens.screens.map((s) => (
              <option key={s.id} value={formatPanel(s.panel)}>{`${s.name} · ${s.panel.width}×${s.panel.height}`}</option>
            ))}
          </optgroup>
        )}
        {SHAPE_CLASSES.map((shape) => (
          <optgroup key={shape} label={shape[0].toUpperCase() + shape.slice(1)}>
            {PANEL_PRESETS.filter((p) => p.shape === shape).map((p) => (
              <option key={p.id} value={formatPanel(p.panel)}>{`${p.panel.width}×${p.panel.height}${p.hint ? ` · ${p.hint}` : ""}`}</option>
            ))}
          </optgroup>
        ))}
      </select>
      <span className="whitespace-nowrap font-ui-mono text-micro text-ui-2">{panelText(panel)}</span>
    </label>
  );
}

interface ContextBarProps {
  panel: Panel;
  screens?: UserScreens;
  onPanel: (panel: Panel) => void;
  look: string;
  variant: string;
  looks: readonly string[];
  variants: readonly ResolvedVariant[];
  /** What no Look means here: "None" on a widget's frames, "Own" on a screen (its applied theme). */
  noLook: string;
  onLook: (look: string, variant: string) => void;
  /** The Look asked for, when it is not there (`QaTheme.missing`); "": none. */
  lookMissing: string;
  data: QaData;
  onData: (data: QaData) => void;
  /** The Check all job: its progress while it runs; null: not running. */
  job: { done: number; total: number } | null;
  /** The Panel is read and the Look loaded: until then Check all waits. */
  ready: boolean;
  /** How many widgets a search lists, which Check all checks; unset: no search, every widget. */
  listed?: number;
  onCheckAll: () => void;
  /** Everything the page holds now (`__qa2.findings()`). */
  total: number;
  onCopy: () => Promise<boolean>;
  /** Copies everything the page holds, by widget; unset while it holds no more than what is shown. */
  onCopyAll?: () => Promise<boolean>;
  /** Opens Send to Claude. */
  onSend: () => void;
  /** The page's ⋯ menu (`NotesMenu`). */
  menu: ReactNode;
}

interface CopyButtonProps {
  label: string;
  title: string;
  onCopy: () => Promise<boolean>;
  "data-qa2-copy-all"?: string;
}

/** A copy button that says Copied or Copy failed for a moment after. */
function CopyButton({ label, onCopy, ...rest }: CopyButtonProps) {
  const [copied, setCopied] = useState<boolean>();
  return (
    <Button
      small
      icon={copied ? <Check /> : <Copy />}
      {...rest}
      onClick={() =>
        void onCopy().then((ok) => {
          setCopied(ok);
          setTimeout(() => setCopied(undefined), 1500);
        })
      }
    >
      {copied === undefined ? label : copied ? "Copied" : "Copy failed"}
    </Button>
  );
}

/** The context bar: the Panel, Look and data every canvas draws with, Check all, Copy for Claude, Copy all, Send to Claude and the page's menu. */
export function ContextBar(p: ContextBarProps) {
  const pct = p.job?.total ? Math.round((p.job.done / p.job.total) * 100) : 0;
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-ui-subtle bg-ui-chrome px-4 py-2">
      <h1 className="text-body font-semibold text-ui-1">Widget QA</h1>
      <PanelPicker panel={p.panel} screens={p.screens} onPanel={p.onPanel} />
      <label className="flex items-center gap-2">
        <span className="text-caption text-ui-3">Look</span>
        <select aria-label="Look" className={SELECT} value={p.look} onChange={(e) => p.onLook(e.target.value, "")}>
          <option value="">{p.noLook}</option>
          {p.looks.map((id) => (
            <option key={id} value={id}>
              {id === CLASSIC_LOOK ? "Classic" : id}
            </option>
          ))}
        </select>
        {p.variants.length > 0 && (
          <select aria-label="Variant" className={SELECT} value={p.variant} onChange={(e) => p.onLook(p.look, e.target.value)}>
            <option value="">The Look's own</option>
            {p.variants.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        )}
        {p.lookMissing && (
          <span data-qa2-look-missing={p.lookMissing} className="text-micro text-ui-warn-text">
            Look not found: {p.lookMissing}, drawn as Classic
          </span>
        )}
      </label>
      <Segmented label="Data" options={QA_DATA.map((d) => ({ value: d, label: DATA_NAME[d], title: DATA_TIP[d] }))} value={p.data} onChange={p.onData} />
      <span className="flex-1" />
      <Button
        small
        disabled={!p.ready && !p.job}
        data-qa2-check-all={p.job ? "running" : "idle"}
        data-qa2-total={p.total}
        title={p.job ? "Cancel the check (c)" : p.listed === undefined ? "Check every widget at its sizes, in the background (c)" : `Check the ${p.listed} widgets the search lists at their sizes, in the background (c)`}
        onClick={p.onCheckAll}
      >
        {p.job ? (
          <>
            Cancel
            <span aria-hidden className="inline-block h-1 w-14 overflow-hidden rounded-full bg-ui-active">
              <span className="block h-full bg-ui-ok" style={{ width: `${pct}%` }} />
            </span>
            <span className="font-ui-mono text-micro text-ui-2">{pct}%</span>
          </>
        ) : p.listed === undefined ? (
          "Check all"
        ) : (
          `Check ${p.listed} listed`
        )}
      </Button>
      <CopyButton label="Copy for Claude" title="Copy what this page shows as text for Claude" onCopy={p.onCopy} />
      {p.onCopyAll && <CopyButton label="Copy all" title="Copy every finding the page holds (Check all's results and the notes), by widget, as text for Claude" data-qa2-copy-all="" onCopy={p.onCopyAll} />}
      <Button small icon={<Send />} data-qa2-send-open="" title="Send what this page shows to Claude, with a message (Shift+C)" onClick={p.onSend}>
        Send to Claude
      </Button>
      {p.menu}
    </header>
  );
}

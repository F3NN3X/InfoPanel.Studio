import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { currentView, viewChange, viewKeyOf, viewsOf } from "@/components/studio/editor/view-presets";
import { Button, FOCUS_RING } from "@/components/ui/button";
import { Field, FIELD_BOX } from "@/components/ui/field";
import { Kbd } from "@/components/ui/kbd";
import { Segmented } from "@/components/ui/segmented";
import { Toggle } from "@/components/ui/toggle";
import { cn } from "@/lib/utils";
import { defaultOf, type ModuleSettings } from "@/modules/types";
import { cellPx, DEFAULT_SPANS, formatPanel, parsePanel, parseSpans, spanSize, SURFACES_ID, type Panel } from "@/qa/engine";
import { withDemo } from "@/qa/data/demo-settings";
import { PanelOptions } from "./ContextBar";
import { baseSettings, cellText, draftOf, editKind, fieldOk, listedSettings, PANEL_FIELDS, panelChanges, panelOfDraft, sameSpans, settingsParam, sortedSpans, toggleSpan, trimmed, withLevers, type PanelDraft, type PanelField } from "./configure-model";
import { LEVERS } from "./qa-env";
import { sizeRuleOf, framesFor } from "./subject";
import { applyPatch, hrefOf } from "./url-state";
import type { QaPage } from "./use-qa-page";

/** The picker's size: a span up to 8 columns by 4 rows, the sizes most widgets are checked at. */
const PICK = { cols: 8, rows: 4 } as const;
const SECTION = "flex flex-col gap-2.5 border-b border-ui-subtle px-4 py-4";
const LABEL = "text-micro font-medium uppercase tracking-wide text-ui-3";
const ROW = "flex min-h-9 items-center gap-3";
const spanName = ([c, r]: readonly [number, number]) => `${c}×${r}`;

/** The Configure button in the stage header: a sliders icon and its name, pressed while the popover is open. */
export function ConfigureButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <Button small data-qa2-configure="" aria-expanded={open} aria-haspopup="dialog" title="The Panel, the spans and the widget's view and settings" icon={<SlidersHorizontal strokeWidth={1.5} />} className={cn(open && "border-ui-accent bg-ui-active")} onClick={onToggle}>
      Configure
    </Button>
  );
}

/** A thin-lined diagram of the Panel's grid at its real proportions: the padding, the cells at their px and the span in accent. */
function GridDiagram({ panel, span }: { panel: Panel; span?: readonly [number, number] }) {
  const cell = cellPx(panel);
  const scale = Math.min(150 / panel.width, 96 / panel.height);
  const at = (i: number, size: number) => panel.padding + i * (size + panel.gap);
  const cells = [] as ReactNode[];
  for (let r = 0; r < panel.rows; r++) for (let c = 0; c < panel.cols; c++) cells.push(<rect key={`${c}-${r}`} x={at(c, cell.w)} y={at(r, cell.h)} width={cell.w} height={cell.h} />);
  const fit = span && span[0] <= panel.cols && span[1] <= panel.rows ? span : undefined;
  return (
    <svg aria-hidden data-qa2-configure-grid={`${panel.cols}x${panel.rows}`} width={panel.width * scale} height={panel.height * scale} viewBox={`0 0 ${panel.width} ${panel.height}`} className="shrink-0 overflow-visible">
      <rect width={panel.width} height={panel.height} className="fill-ui-app stroke-ui-hover-edge" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      <g className="fill-none stroke-ui-hover-edge" strokeWidth={1} vectorEffect="non-scaling-stroke">
        {cells.map((c) => c)}
      </g>
      {fit && <rect x={panel.padding} y={panel.padding} width={spanSize(fit[0], cell.w, panel.gap)} height={spanSize(fit[1], cell.h, panel.gap)} className="fill-ui-accent/20 stroke-ui-accent" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />}
    </svg>
  );
}

/** One simple setting as a control. */
function SettingRow({ label, kind, def, value, onChange }: { label: string; kind: "boolean" | "enum" | "number" | "text"; def: NonNullable<ReturnType<typeof listedSettings>[number]>; value: unknown; onChange: (v: string | number | boolean) => void }) {
  const changed = value !== defaultOf(def, def.key);
  const name = `Setting ${label}`;
  return (
    <div data-qa2-configure-setting={def.key} data-changed={changed ? "" : undefined} className={cn(ROW, "min-h-9")}>
      <span className="w-28 shrink-0 truncate text-caption text-ui-2" title={def.hint ?? label}>
        {label}
      </span>
      <span className="flex min-w-0 flex-1 items-center gap-2">
        {kind === "boolean" ? (
          <>
            <Toggle label={name} checked={value === true} onChange={onChange} />
            <span className="text-caption text-ui-3">{value === true ? "On" : "Off"}</span>
          </>
        ) : kind === "enum" && (def.options?.length ?? 0) <= 3 ? (
          <Segmented label={name} options={(def.options ?? []).map((o) => ({ value: o.value, label: o.label }))} value={String(value)} onChange={onChange} />
        ) : kind === "enum" ? (
          <select aria-label={name} className={cn(FIELD_BOX, "h-7 min-w-0 flex-1 cursor-pointer px-2 text-caption")} value={String(value)} onChange={(e) => onChange(e.target.value)}>
            {(def.options ?? []).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        ) : kind === "number" ? (
          <Field aria-label={name} type="number" mono min={def.min} max={def.max} step={def.step} className="h-7 min-w-0 flex-1 text-caption" value={String(value)} onChange={(e) => e.target.value !== "" && Number.isFinite(Number(e.target.value)) && onChange(Number(e.target.value))} />
        ) : (
          <Field aria-label={name} className="h-7 min-w-0 flex-1 text-caption" value={String(value)} onChange={(e) => onChange(e.target.value)} />
        )}
      </span>
      <span aria-hidden title={changed ? "Not the default" : undefined} className={cn("h-1.5 w-1.5 shrink-0 rounded-full", changed ? "bg-ui-accent" : "bg-transparent")} />
    </div>
  );
}

/**
 * The Configure popover (stage header, top right of the stage): the Panel (a preset, or its size, grid, gap and padding, with the cell px
 * live), the spans Sizes draws, and the widget's view and settings. Nothing is applied while it is edited; Apply (Ctrl+Enter) writes the
 * address (`panel=`, `spans=`, `below=`, `settings=`) and Copy as URL copies it, so a link reproduces the state. The levers are read as the
 * page loads, so a change of them loads the page again. Esc closes.
 */
export function ConfigurePopover(q: QaPage & { onClose: () => void }) {
  const { url, panel, screens, set, mod, onClose, live, selectedFrame } = q;
  const now = panel!;
  const widgetOn = !!mod && mod.id !== SURFACES_ID && url.canvas !== "screen";
  const [draft, setDraft] = useState<PanelDraft>(() => draftOf(now));
  const planned = useMemo(() => (mod ? sortedSpans(framesFor(mod, now, sizeRuleOf(url, screens, mod.id)).filter((f) => f.canvas === "sizes").map((f) => [f.span.cols, f.span.rows] as [number, number])) : []), []);
  const initialSpans = url.spans.length ? sortedSpans(url.spans) : url.classic ? sortedSpans(parseSpans(DEFAULT_SPANS)) : planned;
  const [spans, setSpans] = useState(initialSpans);
  const [below, setBelow] = useState(LEVERS.below);
  const asked = useMemo(() => settingsParam(window.location.search), []);
  const [asks, setAsks] = useState<ModuleSettings>(asked);
  const [hover, setHover] = useState<[number, number]>();
  const [copied, setCopied] = useState<boolean>();
  const demo = useMemo(() => (mod ? withDemo(mod.id, {}, live) : {}), [mod?.id, live]);
  const base = useMemo(() => (mod ? baseSettings(mod, demo) : {}), [mod, demo]);
  const values: ModuleSettings = { ...base, ...asks };
  const panelNext = panelOfDraft(draft);
  const cell = cellText(draft);
  const shown = panelNext ?? now;
  const spanChanged = !sameSpans(spans, initialSpans);
  const nextSettings = trimmed(asks, base);
  const settingsChanged = Object.keys({ ...nextSettings, ...asked }).filter((k) => nextSettings[k] !== asked[k]).length;
  const changes = panelChanges(draft, now) + (spanChanged ? 1 : 0) + (below !== LEVERS.below ? 1 : 0) + settingsChanged;
  const views = viewsOf(mod);
  const listed = mod && widgetOn ? listedSettings(mod, values).filter((d) => !views.length || d.key !== viewKeyOf(mod)) : [];
  const editable = listed.filter((d) => editKind(d));
  const fixed = listed.length - editable.length;
  const differ = editable.filter((d) => values[d.key] !== defaultOf(d, d.key)).length;

  // the address this would make
  const target = () => {
    const patch = { ...(panelNext ? { panel: panelNext } : {}), ...(spanChanged ? { spans, classic: false } : {}) };
    const search = withLevers(window.location.search, { below, settings: nextSettings });
    return { next: applyPatch(url, patch), search, reload: below !== LEVERS.below || settingsChanged > 0, patch };
  };
  const address = () => {
    const t = target();
    return hrefOf(t.next, { pathname: window.location.pathname, hash: window.location.hash, search: t.search });
  };
  const ok = cell.ok;
  const apply = () => {
    if (!ok) return;
    const t = target();
    if (t.reload) window.location.assign(address());
    else set(t.patch);
    onClose();
  };
  const copy = () =>
    void navigator.clipboard.writeText(`${window.location.origin}${address()}`).then(
      () => setCopied(true),
      () => setCopied(false)
    );
  useEffect(() => {
    if (copied === undefined) return;
    const t = setTimeout(() => setCopied(undefined), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  // Esc and Ctrl+Enter come before the page's own keys (Esc there clears the selection)
  const latest = { apply, onClose };
  const ref = useMemo(() => ({ current: latest }), []);
  ref.current = latest;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === "Escape") ref.current.onClose();
      else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) ref.current.apply();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, [ref]);

  const setField = (key: PanelField, text: string) => setDraft((d) => ({ ...d, [key]: text }));
  const setAsk = (key: string, v: string | number | boolean) => setAsks((a) => ({ ...a, [key]: v }));
  const was = cellPx(now);
  const moved = !!panelNext && formatPanel(panelNext) !== formatPanel(now);
  const gapMoved = !!panelNext && panelNext.gap !== now.gap;
  const sel = selectedFrame && selectedFrame.canvas === "sizes" ? ([selectedFrame.span.cols, selectedFrame.span.rows] as const) : undefined;
  const minimum = mod ? `${mod.minCols ?? 1}×${mod.minRows ?? 1}` : "";
  const readout = hover ?? sel ?? spans[spans.length - 1];
  const readoutPx = readout && panelNext ? cellPx(panelNext) : readout ? cellPx(now) : undefined;

  return (
    <div role="dialog" aria-label="Configure" data-qa2-configure-popover="" className="absolute bottom-3 right-3 top-3 z-30 flex w-[min(25rem,calc(100%-1.5rem))] flex-col overflow-hidden rounded-ui-lg border border-ui-strong bg-ui-chrome text-ui-1 shadow-ui-modal">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-ui-subtle px-4">
        <SlidersHorizontal aria-hidden className="h-3.5 w-3.5 text-ui-3" strokeWidth={1.5} />
        <h2 className="text-body font-medium">Configure</h2>
        <span className="text-caption text-ui-3">Panel, spans and widget</span>
        <button type="button" aria-label="Close" title="Close (Esc)" data-qa2-configure-close="" onClick={onClose} className={cn("ml-auto inline-flex h-7 w-7 items-center justify-center rounded-ui-sm text-ui-3 hover:bg-ui-hover hover:text-ui-1", FOCUS_RING)}>
          <X aria-hidden className="h-4 w-4" strokeWidth={1.5} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <section data-qa2-configure-section="panel" className={SECTION}>
          <h3 className={LABEL}>Panel</h3>
          <select aria-label="Panel preset" data-qa2-configure-preset="" className={cn(FIELD_BOX, "w-full cursor-pointer px-2.5 text-caption")} value={formatPanel(panelNext ?? now)} onChange={(e) => {
              const picked = parsePanel(e.target.value);
              if (picked) setDraft(draftOf(picked));
            }}>
            <PanelOptions panel={panelNext ?? now} screens={screens} />
          </select>
          <div className="grid grid-cols-3 gap-2">
            {PANEL_FIELDS.map((f) => (
              <label key={f.key} className="flex flex-col gap-1">
                <span className="flex items-baseline gap-1 text-micro text-ui-3">
                  {f.label}
                  {draft[f.key] !== draftOf(now)[f.key] && <span className="text-ui-accent-text">· was {draftOf(now)[f.key]}</span>}
                </span>
                <Field mono type="number" min={f.min} max={f.max} data-qa2-configure-field={f.key} aria-invalid={!fieldOk(f.key, draft[f.key])} className="min-w-0" value={draft[f.key]} onChange={(e) => setField(f.key, e.target.value)} />
              </label>
            ))}
          </div>
          <div className="flex items-center gap-2 rounded-ui-md border border-ui-subtle bg-ui-app px-2.5 py-1.5" data-qa2-configure-cell={cell.ok ? cell.text : ""}>
            <span className="text-caption text-ui-3">cell</span>
            <span className={cn("font-ui-mono text-body font-medium", !cell.ok && "text-ui-danger-text")}>{cell.text}</span>
            {cell.ok && <span className="font-ui-mono text-micro text-ui-3">px</span>}
          </div>
          <div className="flex items-center gap-3">
            <GridDiagram panel={shown} span={sel ?? spans[spans.length - 1]} />
            <div className="min-w-0 text-caption leading-normal text-ui-2">
              <div className="font-ui-mono text-micro text-ui-1">{`${shown.width}×${shown.height} · ${shown.cols}×${shown.rows}${cell.ok ? ` → ${cell.text}` : ""}`}</div>
              {moved ? (
                <div data-qa2-configure-was="">{`Was ${Math.round(was.w)}×${Math.round(was.h)}${gapMoved ? ` with gap ${now.gap}` : panelNext.padding !== now.padding ? ` with padding ${now.padding}` : ""}.`}</div>
              ) : (
                <div className="text-ui-3">Cells and gaps at their real proportions.</div>
              )}
            </div>
          </div>
        </section>

        <section data-qa2-configure-section="spans" className={SECTION}>
          <div className="flex items-baseline">
            <h3 className={LABEL}>Spans</h3>
            <span className="ml-auto text-micro text-ui-3">{url.classic && !spanChanged ? "Classic sizes are on" : "Click a square to add or remove a span"}</span>
          </div>
          <div className="flex gap-3.5">
            <div className="shrink-0">
              <div role="group" aria-label="Span picker" data-qa2-configure-picker="" onMouseLeave={() => setHover(undefined)} className="grid gap-1" style={{ gridTemplateColumns: `repeat(${PICK.cols}, 1.25rem)` }}>
                {Array.from({ length: PICK.cols * PICK.rows }, (_, i) => {
                  const c = (i % PICK.cols) + 1;
                  const r = Math.floor(i / PICK.cols) + 1;
                  const chosen = spans.some(([sc, sr]) => sc === c && sr === r);
                  const selected = !!sel && sel[0] === c && sel[1] === r;
                  const inside = !!hover && c <= hover[0] && r <= hover[1];
                  return (
                    <button
                      key={i}
                      type="button"
                      aria-pressed={chosen}
                      aria-label={`${c}×${r}`}
                      title={`${c}×${r}${chosen ? " · drawn" : ""}`}
                      data-qa2-configure-span={`${c}x${r}`}
                      onMouseEnter={() => setHover([c, r])}
                      onClick={() => setSpans((s) => toggleSpan(s, [c, r]))}
                      className={cn("h-5 w-5 rounded-[3px] border", FOCUS_RING, chosen ? "border-ui-strong-text bg-ui-strong-text" : inside ? "border-ui-hover-edge bg-ui-active" : "border-ui-strong bg-ui-app hover:border-ui-hover-edge", selected && "outline-2 outline-offset-1 outline-ui-accent")}
                      style={selected ? { outlineStyle: "solid" } : undefined}
                    />
                  );
                })}
              </div>
              {readout && readoutPx && (
                <div className="mt-1.5 font-ui-mono text-micro text-ui-3" data-qa2-configure-readout="">
                  <span className="text-ui-accent-text">{spanName(readout)}</span>
                  {` · ${Math.round(spanSize(readout[0], readoutPx.w, (panelNext ?? now).gap))}×${Math.round(spanSize(readout[1], readoutPx.h, (panelNext ?? now).gap))} px`}
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <ul aria-label="Chosen spans" data-qa2-configure-chips="" className="flex flex-wrap gap-1.5">
                {spans.map((s) => (
                  <li key={spanName(s)} data-qa2-configure-chip={`${s[0]}x${s[1]}`} className={cn("inline-flex h-6 items-center gap-1 rounded-ui-sm border pl-2 pr-1 font-ui-mono text-micro", sel && sel[0] === s[0] && sel[1] === s[1] ? "border-ui-accent text-ui-1" : "border-ui-strong text-ui-2")}>
                    {spanName(s)}
                    <button type="button" aria-label={`Remove ${spanName(s)}`} onClick={() => setSpans((all) => toggleSpan(all, s))} className={cn("inline-flex h-4 w-4 items-center justify-center rounded-[3px] text-ui-3 hover:bg-ui-hover hover:text-ui-1", FOCUS_RING)}>
                      <X aria-hidden className="h-3 w-3" strokeWidth={1.5} />
                    </button>
                  </li>
                ))}
                {!spans.length && <li className="text-caption text-ui-3">No spans: the sizes that suit the Panel.</li>}
              </ul>
              {widgetOn && (
                <label className="mt-3 flex items-start gap-2 text-caption text-ui-2">
                  <input type="checkbox" data-qa2-configure-below="" className="mt-0.5 h-3.5 w-3.5 accent-ui-accent" checked={below} onChange={(e) => setBelow(e.target.checked)} />
                  <span>
                    Draw spans under the minimum, dimmed <span className="text-micro text-ui-3">(min <span className="font-ui-mono">{minimum}</span>)</span>
                  </span>
                </label>
              )}
            </div>
          </div>
        </section>

        {widgetOn && mod && (
          <section data-qa2-configure-section="widget" className={cn(SECTION, "border-b-0")}>
            <div className="flex items-baseline">
              <h3 className={LABEL}>Widget</h3>
              <span className="ml-auto text-micro text-ui-3">{mod.title}</span>
            </div>
            {views.length > 0 && (
              <div className={ROW} data-qa2-configure-view="">
                <span className="w-28 shrink-0 text-caption text-ui-2">View</span>
                <Segmented label="View" options={views.map((v) => ({ value: v.id, label: v.name }))} value={currentView(mod, values) ?? null} onChange={(id) => setAsks((a) => ((c) => ({ ...Object.fromEntries(Object.entries(a).filter(([k]) => !c.clear.includes(k))), ...c.patch }))(viewChange(mod, id, values)))} />
              </div>
            )}
            <div className="mt-1 flex items-baseline">
              <span className="text-caption font-medium text-ui-1">Settings in effect</span>
              <span className="ml-auto text-micro text-ui-accent-text" data-qa2-configure-changed={differ}>
                {differ ? `${differ} changed` : "the defaults"}
              </span>
            </div>
            {editable.map((d) => (
              <SettingRow key={d.key} label={d.label} kind={editKind(d)!} def={d} value={values[d.key] ?? defaultOf(d, d.key)} onChange={(v) => setAsk(d.key, v)} />
            ))}
            {!editable.length && <p className="text-caption text-ui-3">None of this widget's settings can be set here.</p>}
            {fixed > 0 && <p className="text-micro text-ui-3">{`${fixed} more ${fixed === 1 ? "setting is" : "settings are"} edited in the studio, and ${fixed === 1 ? "is" : "are"} drawn as set there.`}</p>}
            <button type="button" data-qa2-configure-reset="" disabled={!Object.keys(asks).length} onClick={() => setAsks({})} className={cn("inline-flex items-center gap-1.5 self-start rounded-ui-sm text-caption text-ui-accent-text hover:underline disabled:opacity-40 disabled:no-underline", FOCUS_RING)}>
              <RotateCcw aria-hidden className="h-3.5 w-3.5" strokeWidth={1.5} />
              Reset to the widget's defaults
            </button>
          </section>
        )}
      </div>
      <div className="flex h-14 shrink-0 items-center gap-2 border-t border-ui-subtle bg-ui-app px-4">
        <span className="text-micro text-ui-3" data-qa2-configure-changes={changes}>
          <span className="font-ui-mono text-ui-1">{changes}</span> {changes === 1 ? "change" : "changes"}
        </span>
        <Button variant="ghost" data-qa2-configure-copy="" className="ml-auto" icon={<Link strokeWidth={1.5} />} title="Copies the address that opens this state" onClick={copy} disabled={!ok}>
          {copied === undefined ? "Copy as URL" : copied ? "Copied" : "Copy failed"}
        </Button>
        <Button variant="primary" data-qa2-configure-apply="" disabled={!ok} onClick={apply}>
          Apply
          <Kbd>Ctrl+Enter</Kbd>
        </Button>
      </div>
    </div>
  );
}

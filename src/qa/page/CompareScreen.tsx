import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useScreenKeys } from "./use-screen-keys";
import { ArrowLeft, Check, ClipboardCopy, Pencil, Plus, Send, X } from "lucide-react";
import { Button, FOCUS_RING } from "@/components/ui/button";
import { FIELD_BOX } from "@/components/ui/field";
import { Kbd } from "@/components/ui/kbd";
import { Segmented } from "@/components/ui/segmented";
import { Toggle } from "@/components/ui/toggle";
import { cn } from "@/lib/utils";
import { CLASSIC_LOOK } from "@/looks/ids";
import { defaultOf, type ModuleSettings } from "@/modules/types";
import { readParts } from "@/qa/capture/proof";
import { withDemo } from "@/qa/data/demo-settings";
import { acceptEdit, formatPanel, PANEL_PRESETS, parsePanel, planSizes, plainFinding, SURFACES_ID, QA_DATA, type Finding, type Frame } from "@/qa/engine";
import { qaLookIds, useQaTheme } from "@/qa/look/theme";
import {
  AXIS_NAME,
  columnState,
  compareText,
  COMPARE_AXES,
  diffRows,
  embedHref,
  lookOf,
  lookValue,
  MAX_COLS,
  measuredOf,
  MIN_COLS,
  openFindings,
  settingChoices,
  settingText,
  startColumns,
  statusOf,
  summaryOf,
  type CompareAxis,
  type CompareState,
  type DiffRow,
  type Measured,
} from "./compare-model";
import { baseSettings, editKind, listedSettings } from "./configure-model";
import { PanelOptions } from "./ContextBar";
import { EMBED_PAD } from "./EmbedView";
import { KIND_NAME } from "./Findings";
import { frameLabels } from "./labels";
import { frameTarget } from "./note-targets";
import { ACTION } from "./Notes";
import { LEVERS } from "./qa-env";
import { StatusShape } from "./StatusShape";
import { sizeRuleOf, framesFor } from "./subject";
import type { QaPage } from "./use-qa-page";

const CARD = "flex min-h-0 flex-col overflow-hidden rounded-xl border border-ui-subtle bg-ui-panel";
const LABEL = "text-micro font-medium uppercase tracking-wider text-ui-3";
/** A native select in the chrome's field look (one arrow: the browser's, as the top bar's chips). */
const SELECT = cn(FIELD_BOX, "h-7 min-w-0 cursor-pointer px-2 text-caption");
const DATA_NAME: Readonly<Record<string, string>> = { fixtures: "Fixtures", stress: "Stress", live: "Live" };
const NONE = "none";

/** What a column's embedded page read once it had settled. */
interface ColumnResult {
  phase: "loading" | "ready" | "failed";
  findings: Finding[];
  measured?: Measured;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The embedded page's own `__qa2`, once it has loaded; none after `ms`. */
async function embeddedQa(frame: HTMLIFrameElement, ms: number, live: () => boolean): Promise<NonNullable<Window["__qa2"]> | undefined> {
  const until = performance.now() + ms;
  while (live() && performance.now() < until) {
    const qa = frame.contentWindow?.__qa2;
    if (qa) return qa;
    await sleep(100);
  }
  return undefined;
}

/**
 * Reads a column's iframe: waits for its page to have its frame drawn and checked, lets the Look settle, then takes its open findings (the
 * looks reads too) and its parts' measures from the frame's own document. A second read a moment later keeps what a font or an effect moved.
 */
function useColumnRead(frame: React.RefObject<HTMLIFrameElement | null>, src: string, onResult: (src: string, r: ColumnResult) => void) {
  const tell = useRef(onResult);
  tell.current = onResult;
  useEffect(() => {
    let live = true;
    const el = frame.current;
    if (!el) return;
    tell.current(src, { phase: "loading", findings: [] });
    void (async () => {
      const qa = await embeddedQa(el, 30_000, () => live);
      if (!live) return;
      if (!qa || !(await qa.ready(30_000))) return void tell.current(src, { phase: "failed", findings: [] });
      for (const wait of [500, 1500]) {
        await sleep(wait);
        if (!live) return;
        const box = el.contentDocument?.querySelector<HTMLElement>("[data-qa2-box]");
        const findings = qa.findings({ detail: true, looks: true }).map(plainFinding);
        tell.current(src, { phase: "ready", findings, measured: box ? measuredOf(readParts(box)) : {} });
      }
    })();
    return () => {
      live = false;
    };
  }, [src]);
}

interface ColumnProps {
  index: number;
  /** The column the arrow keys are on. */
  focused: boolean;
  axis: CompareAxis;
  value: string;
  label: string;
  src: string;
  /** The frame's px in this column (its Panel's), and the width the column's preview has. */
  px: { w: number; h: number };
  result?: ColumnResult;
  onResult: (src: string, r: ColumnResult) => void;
  onValue: (value: string) => void;
  onRemove?: () => void;
  /** The parts that differ here, drawn over the frame with a tag. */
  outlines: { part: string; rect: [number, number, number, number]; tag: string }[];
  /** The control that sets this column's value. */
  control: React.ReactNode;
  /** Accepts a finding here ("known, fine"): unset where the notes are read-only. */
  onAccept?: (f: Finding) => void;
  /** The findings accepted from this screen, by id. */
  accepted: ReadonlySet<string>;
}

/** A column: its value's control and status, the frame in its iframe scaled to the column's width, and what its page found. */
function Column({ index, focused, axis, value, label, src, px, result, onResult, onRemove, outlines, control, onAccept, accepted }: ColumnProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState(0);
  useColumnRead(frame, src, onResult);
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const read = () => setAvail(el.clientWidth);
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const iw = px.w + EMBED_PAD * 2;
  const ih = px.h + EMBED_PAD * 2;
  const scale = avail ? Math.min(1, avail / iw) : 1;
  const open = openFindings(result?.findings ?? []);
  const st = statusOf(result?.findings ?? []);
  const phase = result?.phase ?? "loading";
  return (
    <section data-qa2-compare-col={value} data-qa2-compare-status={phase} data-qa2-compare-count={phase === "ready" ? open.length : undefined} aria-label={label} data-qa2-compare-focus={focused ? "" : undefined} className="flex min-w-0 flex-col gap-2.5">
      <div className={cn("flex flex-col gap-2 rounded-ui-lg border bg-ui-chrome p-2.5", focused ? "border-ui-accent" : "border-ui-subtle")}>
        <div className="flex items-center gap-1.5">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">{control}</div>
          {onRemove && (
            <button type="button" aria-label={`Remove ${label}`} title="Remove this column" data-qa2-compare-remove={value} onClick={onRemove} className={cn("inline-flex h-7 w-7 shrink-0 items-center justify-center self-start rounded-ui-sm text-ui-3 hover:bg-ui-hover hover:text-ui-1", FOCUS_RING)}>
              <X aria-hidden className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          )}
        </div>
        <p data-qa2-compare-line={phase === "ready" ? st.status : phase} className="flex items-center gap-1.5 text-caption text-ui-2">
          <StatusShape status={phase === "ready" ? st.status : phase === "failed" ? "unsettled" : "unchecked"} />
          {phase === "ready" ? st.word : phase === "failed" ? "did not load" : "measuring…"}
        </p>
      </div>
      <div ref={area} className="min-w-0">
        <div className="relative overflow-hidden rounded-ui-md border border-ui-subtle bg-zinc-950" style={{ width: iw * scale, height: ih * scale }}>
          <div style={{ width: iw, height: ih, transform: `scale(${scale})`, transformOrigin: "0 0" }}>
            <iframe ref={frame} key={src} src={src} title={`${label} (${AXIS_NAME[axis]} ${index + 1})`} data-qa2-compare-frame={value} className="block border-0 bg-zinc-950" style={{ width: iw, height: ih }} />
          </div>
          {outlines.map((o, n) => (
            <span key={o.part} data-qa2-compare-outline={o.part} aria-hidden className="pointer-events-none absolute rounded-xs outline-1 -outline-offset-1 outline-ui-accent" style={{ left: (EMBED_PAD + o.rect[0]) * scale, top: (EMBED_PAD + o.rect[1]) * scale, width: Math.max(4, o.rect[2] * scale), height: Math.max(4, o.rect[3] * scale), outlineStyle: "dashed", outlineWidth: 1.5 }}>
              {n < 2 && <span className="absolute left-0 top-0 z-10 max-w-40 truncate whitespace-nowrap rounded-ui-sm bg-ui-accent px-1 py-px font-ui-mono text-nano text-white">{o.tag}</span>}
            </span>
          ))}
        </div>
      </div>
      <ul aria-label={`Findings, ${label}`} data-qa2-compare-findings={open.length} className="flex flex-col gap-1">
        {phase === "ready" && !open.length && (
          <li className="flex h-8 items-center gap-2 rounded-ui-md border border-ui-subtle px-2.5 text-caption text-ui-3">
            <StatusShape status="ok" />
            No findings at <span className="font-ui-mono">{Math.round(px.w)}×{Math.round(px.h)}</span>
          </li>
        )}
        {open.map((f) => (
          <li key={f.id} data-qa2-compare-finding={f.kind} className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-0.5 rounded-ui-md border border-ui-strong bg-ui-raised px-2.5 py-1 text-caption">
            <StatusShape status={f.severity === "error" ? "error" : "warn"} />
            <b className={cn("font-medium", f.severity === "error" ? "text-ui-danger-text" : "text-ui-warn-text")}>{KIND_NAME[f.kind]}</b>
            {(f.part || f.evidence) && <span className="min-w-0 truncate font-ui-mono text-micro text-ui-2">{f.part ?? f.evidence}</span>}
            <span className="min-w-0 basis-full truncate text-micro text-ui-3" title={f.title}>
              {f.title}
            </span>
            {accepted.has(f.id) ? (
              <span data-qa2-compare-accepted={f.id} className="ml-auto rounded-full border border-ui-strong px-1.5 text-nano font-medium text-ui-2">
                Accepted
              </span>
            ) : (
              onAccept && (
                <button type="button" data-qa2-compare-accept={f.id} title={`Known, fine in ${label}. Accepting writes one acceptance for the finding, so it counts for every Look (the notes keep no acceptance per Look).`} className={cn(ACTION, "ml-auto")} onClick={() => onAccept(f)}>
                  Accept here
                </button>
              )
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A setting's value as a column's control: a list, a switch's on and off, a number or a line of text (taken when it is left or Enter is pressed). */
function ValueField({ def, value, onChange }: { def: ReturnType<typeof listedSettings>[number]; value: string; onChange: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const kind = editKind(def);
  if (kind === "boolean")
    return (
      <select aria-label={def.label} className={SELECT} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="true">On</option>
        <option value="false">Off</option>
      </select>
    );
  if (kind === "enum")
    return (
      <select aria-label={def.label} className={SELECT} value={value} onChange={(e) => onChange(e.target.value)}>
        {(def.options ?? []).map((o) => (
          <option key={o.value} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    );
  return <input aria-label={def.label} type={kind === "number" ? "number" : "text"} spellCheck={false} className={cn(SELECT, kind === "number" && "font-ui-mono")} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => draft !== value && onChange(draft)} onKeyDown={(e) => e.key === "Enter" && draft !== value && onChange(draft)} />;
}

/** A Look column's two selects: the Look, and its variant where the Look has some. */
function LookControl({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { look, variant } = lookOf(value);
  const worn = useQaTheme(look, variant);
  return (
    <>
      <select aria-label="Look" data-qa2-compare-look={value} className={SELECT} value={look || NONE} onChange={(e) => onChange(lookValue(e.target.value === NONE ? "" : e.target.value, ""))}>
        {[...qaLookIds(), NONE].map((id) => (
          <option key={id} value={id}>
            {id === CLASSIC_LOOK ? "Classic" : id === NONE ? "None" : id}
          </option>
        ))}
      </select>
      {look && worn.variants.length > 0 && (
        <select aria-label="Variant" className={SELECT} value={variant} onChange={(e) => onChange(lookValue(look, e.target.value))}>
          <option value="">The Look's own</option>
          {worn.variants.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      )}
    </>
  );
}

/** A value of a cell in What differs: a colour with its swatch, the rest as text. */
function Value({ axis, text }: { axis: DiffRow["aspect"]; text?: string }) {
  if (text === undefined) return <span className="text-ui-hint">—</span>;
  if (axis === "colour") {
    const hex = /^#[0-9a-f]{6}/i.exec(text)?.[0];
    return (
      <span className="inline-flex items-center gap-1.5">
        {hex && <i aria-hidden className="h-2.5 w-2.5 rounded-sm border border-ui-strong" style={{ background: hex }} />}
        {text}
      </span>
    );
  }
  return <>{text}</>;
}

/**
 * The Compare screen (`view=compare`): one frame of one widget across two to four columns that differ in one thing (Look, Panel, a setting
 * or the data), each an embedded page of this one (`embed=1`) so each column wears its own Look and data. Under the columns, the parts that
 * measure differently; at the right, what the compare says, and what the agent gets.
 */
export function CompareScreen(q: QaPage) {
  const { catalog, listed, panel, url, set, screens, cmp, setCmp, setPageView, setSending, setComposing, compareExtra } = q;
  const widget = catalog.find((m) => m.id === url.w && m.id !== SURFACES_ID) ?? listed.find((m) => m.id !== SURFACES_ID);
  const [showDiff, setShowDiff] = useState(true);
  // the column ←/→ is on (a ring round it); D shows the differences
  const [focus, setFocus] = useState(0);
  const [everything, setEverything] = useState(false);
  const [attach, setAttach] = useState(true);
  const [copied, setCopied] = useState(false);
  // findings accepted from a column: the embedded page read the notes before, so the column says so itself
  const [accepted, setAccepted] = useState<ReadonlySet<string>>(new Set());
  const accept = (f: Finding) => void q.commit({ edits: [acceptEdit(f, "")] }, `Accepted ${f.title}.`).then((ok) => ok && setAccepted((was) => new Set([...was, f.id])));
  const [results, setResults] = useState<Record<string, ColumnResult>>({});
  const onResult = (src: string, r: ColumnResult) => setResults((was) => (was[src] === r ? was : { ...was, [src]: r }));

  // the frame: the one the address selects, else the widget's own size
  const sizes = useMemo(() => (widget && panel ? framesFor(widget, panel, sizeRuleOf(url, screens, widget.id)).filter((f) => f.canvas === "sizes" && !f.below && !f.noOneLine && !f.placeholder) : []), [widget, panel, url.spans, url.classic, screens]);
  const asked = /@(\d+)x(\d+)$/.exec(url.sel);
  const own = widget?.defaultSize;
  const span: [number, number] | undefined = (asked && ([Number(asked[1]), Number(asked[2])] as [number, number])) || (own && ([own[0], own[1]] as [number, number])) || (sizes[0] && [sizes[0].span.cols, sizes[0].span.rows]);
  const spanText = span ? `${span[0]}x${span[1]}` : "";
  const frameKey = widget && span ? `${widget.id}@${spanText}` : "";
  // a span the Panel's sizes do not list (another Panel's) is still the one compared
  const spans = useMemo(() => (span && !sizes.some((f) => f.span.cols === span[0] && f.span.rows === span[1]) ? [...sizes, ...(widget && panel ? planSizes(widget, panel, [span]) : [])] : sizes), [sizes, spanText]);

  const live = url.data === "live";
  const demo = useMemo(() => (widget ? withDemo(widget.id, {}, live) : {}), [widget?.id, live]);
  const base: ModuleSettings = useMemo(() => ({ ...LEVERS.settings }), []);
  const values: ModuleSettings = useMemo(() => (widget ? { ...baseSettings(widget, demo), ...base } : base), [widget, demo, base]);
  const editable = useMemo(() => (widget ? listedSettings(widget, values).filter((d) => editKind(d)) : []), [widget, values]);
  const axis = cmp.axis;
  const def = axis === "setting" ? (editable.find((d) => d.key === cmp.key) ?? editable[0]) : undefined;

  // each axis' own values, the page's first
  const options = useMemo((): { options: string[]; current: string; count: number } => {
    if (axis === "panel") return { options: [...new Set([...(screens?.screens ?? []).map((s) => formatPanel(s.panel)), ...PANEL_PRESETS.map((p) => formatPanel(p.panel))])], current: panel ? formatPanel(panel) : "", count: 3 };
    if (axis === "data") return { options: QA_DATA.filter((d) => d !== "live" || url.data === "live"), current: url.data, count: 2 };
    if (axis === "setting" && def) {
      const now = settingText(values[def.key] ?? defaultOf(def, def.key));
      return { options: settingChoices(def, now), current: now, count: 3 };
    }
    return { options: [...qaLookIds(), NONE], current: lookValue(url.look, url.variant), count: 3 };
  }, [axis, screens, panel, url.data, url.look, url.variant, def?.key, values]);
  const ready = !!widget && !!panel && (axis !== "setting" || !!def);
  const cols = cmp.cols.length >= MIN_COLS ? cmp.cols : startColumns(options.options, options.current, options.count);
  useScreenKeys(q.screenKeys, (a) => {
    if (a.type === "column") setFocus((f) => Math.min(cols.length - 1, Math.max(0, f + a.by)));
    else if (a.type === "differences") setShowDiff((on) => !on);
    else return false;
    return true;
  });
  // the address keeps what was started with, so a reload and a shared link show the same columns
  useEffect(() => {
    if (ready && (cmp.cols.length < MIN_COLS || (axis === "setting" && cmp.key !== def?.key))) setCmp({ axis, cols, key: def?.key ?? "" });
  }, [ready, axis, cmp.cols.length, def?.key, cols.join("|")]);

  const labelOf = (value: string): string => {
    if (axis === "look") {
      const { look, variant } = lookOf(value);
      return look ? `${look === CLASSIC_LOOK ? "Classic" : look}${variant ? ` · ${variant}` : ""}` : "None";
    }
    if (axis === "panel") {
      const p = parsePanel(value);
      return p ? `${p.width}×${p.height} · ${p.cols}×${p.rows}` : value;
    }
    if (axis === "data") return DATA_NAME[value] ?? value;
    const o = def?.options?.find((x) => String(x.value) === value);
    return def?.type === "boolean" ? (value === "true" ? "On" : "Off") : (o?.label ?? (value || "empty"));
  };

  const pageBase = { panel: panel!, look: url.look, variant: url.variant, data: url.data, settings: base };
  const columns = ready
    ? cols.map((value) => {
        const st = columnState(pageBase, axis, value, def?.key ?? "", def, parsePanel);
        const frame = planSizes(widget!, st.panel, [span!])[0];
        const src = embedHref(window.location.pathname, { widget: widget!.id, span: span!, sel: frameKey, ...st });
        return { value, label: labelOf(value), src, px: frame.px, result: results[src] };
      })
    : [];
  const done = columns.filter((c) => c.result?.phase === "ready");
  const rows = useMemo(() => diffRows(columns.map((c) => c.result?.measured), columns.map((c) => c.result?.findings ?? [])), [columns.map((c) => `${c.src}|${c.result?.phase}|${c.result?.measured ? Object.keys(c.result.measured).length : 0}|${JSON.stringify(c.result?.measured ?? {}).length}`).join(";")]);
  const differing = rows.filter((r) => r.differs);
  const shown = everything ? rows : differing;
  const summary = summaryOf(
    axis,
    columns.map((c) => ({ label: c.label, findings: c.result?.findings ?? [] })),
    rows
  );
  const measuring = columns.length > 0 && done.length < columns.length;

  const label = frameKey && span ? `${span[0]}×${span[1]} · ${Math.round(columns[0]?.px.w ?? 0)}×${Math.round(columns[0]?.px.h ?? 0)}` : "";
  const text = widget && panel && span
    ? compareText({ axis, widget: widget.title, frame: `${span[0]}×${span[1]}`, panel: formatPanel(panel), look: url.look, data: url.data, columns: columns.map((c) => ({ label: c.label, findings: c.result?.findings ?? [] })), rows, table: attach, href: window.location.href })
    : "";
  // Send to agent carries it on top of the page's own context
  compareExtra.current = text;

  const change = (patch: Partial<CompareState>) => setCmp({ ...cmp, cols, ...patch });
  const setValue = (i: number, v: string) => !cols.some((c, n) => n !== i && c === v) && change({ cols: cols.map((c, n) => (n === i ? v : c)) });
  const add = () => {
    const next = options.options.find((o) => !cols.includes(o));
    if (next && cols.length < MAX_COLS) change({ cols: [...cols, next] });
  };
  const outlinesFor = (i: number) => {
    const measured = columns[i]?.result?.measured;
    if (!showDiff || !measured || columns[i].result?.phase !== "ready") return [];
    return Object.keys(measured)
      .map((part) => ({ part, aspects: differing.filter((r) => r.part === part).map((r) => r.aspect) }))
      .filter((p) => p.aspects.length)
      // the parts that differ most are the ones tagged
      .sort((a, b) => b.aspects.length - a.aspects.length)
      .map((p) => ({ part: p.part, rect: measured[p.part].rect, tag: p.part.replace(/#\d+$/, "") }));
  };
  const copy = async () => {
    const { copyText } = await import("./agent");
    setCopied(await copyText(text));
    setTimeout(() => setCopied(false), 2000);
  };
  const note = () => {
    if (!widget || !panel || !span) return;
    const frame: Frame | undefined = planSizes(widget, panel, [span])[0];
    if (!frame) return;
    setPageView("widgets");
    set({ w: widget.id, canvas: "sizes", sel: frame.key });
    setComposing({ target: frameTarget(frame, frameLabels([frame]).get(frame.key) ?? frame.key) });
  };

  if (!widget || !panel)
    return (
      <div data-qa2-view="compare" className={cn(CARD, "flex-1 items-center justify-center text-caption text-ui-3")}>
        {widget ? "Reading the Panel…" : "No widget to compare."}
      </div>
    );

  return (
    <div data-qa2-view="compare" data-qa2-compare-axis={axis} data-qa2-compare-cols={cols.length} className="flex min-h-0 min-w-0 flex-1 gap-2">
      <main className={cn(CARD, "min-w-0 flex-1")}>
        <div data-qa2-compare-header="" className="flex shrink-0 flex-wrap items-center gap-x-2.5 gap-y-2 border-b border-ui-subtle px-4 py-2.5">
          <Button small variant="ghost" icon={<ArrowLeft strokeWidth={1.5} />} data-qa2-compare-back="" title="Back to the Sizes canvas" onClick={() => (setPageView("widgets"), set({ canvas: "sizes" }))}>
            Back to Sizes
          </Button>
          <span className="h-5 w-px bg-ui-active" aria-hidden />
          <span className="text-caption text-ui-3">Across</span>
          <span data-qa2-compare-axis-seg="">
            <Segmented label="Axis" options={COMPARE_AXES.map((a) => ({ value: a, label: AXIS_NAME[a] }))} value={axis} onChange={(a) => setCmp({ axis: a, cols: [], key: "" })} />
          </span>
          {axis === "setting" && (
            <select aria-label="Setting" data-qa2-compare-setting={def?.key ?? ""} className={cn(SELECT, "max-w-44")} value={def?.key ?? ""} disabled={!editable.length} onChange={(e) => setCmp({ axis, cols: [], key: e.target.value })}>
              {editable.map((d) => (
                <option key={d.key} value={d.key}>
                  {d.label}
                </option>
              ))}
              {!editable.length && <option value="">No setting to compare</option>}
            </select>
          )}
          <span className="mx-1 h-5 w-px bg-ui-active" aria-hidden />
          <span className="text-caption text-ui-3">Frame</span>
          <select aria-label="Widget" data-qa2-compare-widget={widget.id} className={cn(SELECT, "max-w-44")} value={widget.id} onChange={(e) => set({ w: e.target.value, sel: "" })}>
            {listed.filter((m) => m.id !== SURFACES_ID).map((m) => (
              <option key={m.id} value={m.id}>
                {m.title}
              </option>
            ))}
          </select>
          <select aria-label="Frame" data-qa2-compare-span={spanText} className={SELECT} value={spanText} onChange={(e) => set({ sel: `${widget.id}@${e.target.value}` })}>
            {spans.map((f) => (
              <option key={f.key} value={`${f.span.cols}x${f.span.rows}`}>
                {`${f.span.cols}×${f.span.rows} · ${Math.round(f.px.w)}×${Math.round(f.px.h)}`}
              </option>
            ))}
          </select>
          <span className="ml-auto flex items-center gap-2.5">
            <label className="flex items-center gap-2 text-caption text-ui-1">
              <Toggle label="Show differences" checked={showDiff} onChange={setShowDiff} />
              Show differences
            </label>
            <span className="h-5 w-px bg-ui-active" aria-hidden />
            <Button small variant="ghost" icon={<Plus strokeWidth={1.5} />} data-qa2-compare-add="" disabled={cols.length >= MAX_COLS || !options.options.some((o) => !cols.includes(o))} onClick={add}>
              Add column
            </Button>
          </span>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden bg-ui-app">
          <div className="grid gap-3 p-4" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
            {columns.map((c, i) => (
              <Column
                key={c.value}
                index={i}
                focused={i === Math.min(focus, columns.length - 1) && columns.length > 1}
                axis={axis}
                value={c.value}
                label={c.label}
                src={c.src}
                px={c.px}
                result={c.result}
                onResult={onResult}
                onValue={(v) => setValue(i, v)}
                onRemove={cols.length > MIN_COLS ? () => change({ cols: cols.filter((_, n) => n !== i) }) : undefined}
                outlines={outlinesFor(i)}
                accepted={accepted}
                onAccept={q.readOnly || q.loadingNotes ? undefined : accept}
                control={
                  axis === "look" ? (
                    <LookControl value={c.value} onChange={(v) => setValue(i, v)} />
                  ) : axis === "panel" ? (
                    <select aria-label="Panel" className={SELECT} value={c.value} onChange={(e) => setValue(i, e.target.value)}>
                      <PanelOptions panel={parsePanel(c.value) ?? panel} screens={screens} />
                    </select>
                  ) : axis === "data" ? (
                    <select aria-label="Data" className={SELECT} value={c.value} onChange={(e) => setValue(i, e.target.value)}>
                      {QA_DATA.map((d) => (
                        <option key={d} value={d}>
                          {DATA_NAME[d]}
                        </option>
                      ))}
                    </select>
                  ) : def ? (
                    <ValueField def={def} value={c.value} onChange={(v) => setValue(i, v)} />
                  ) : null
                }
              />
            ))}
          </div>

          <section data-qa2-compare-diff={differing.length} data-qa2-compare-measuring={measuring ? "" : undefined} className="mx-4 mb-4 overflow-hidden rounded-xl border border-ui-subtle bg-ui-panel">
            <div className="flex h-11 items-center gap-2 border-b border-ui-subtle px-4">
              <h2 className="text-body font-medium">What differs</h2>
              <span data-qa2-compare-measured={rows.length} className="font-ui-mono text-micro text-ui-3">
                {measuring ? "measuring…" : `${differing.length} of ${rows.length} measured`}
              </span>
              <span className="ml-auto" data-qa2-compare-scope="">
                <Segmented label="Rows" options={[{ value: "diff", label: "Only differences" }, { value: "all", label: "Everything" }]} value={everything ? "all" : "diff"} onChange={(v) => setEverything(v === "all")} />
              </span>
            </div>
            {measuring && !shown.length ? (
              <p className="px-4 py-4 text-caption text-ui-3">Reading each column's frame…</p>
            ) : !shown.length ? (
              <p data-qa2-compare-nodiff="" className="flex items-center gap-2 px-4 py-4 text-caption text-ui-2">
                <StatusShape status="ok" />
                No differences: every named part measures the same in all {columns.length} columns.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full table-fixed border-collapse text-caption">
                  <thead>
                    <tr className="text-left text-micro uppercase tracking-wider text-ui-3">
                      <th className="w-42 py-2 pl-4 font-medium">Part</th>
                      {columns.map((c) => (
                        <th key={c.value} className="truncate py-2 pr-2 font-medium">
                          {c.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="font-ui-mono text-micro text-ui-1">
                    {shown.map((r) => (
                      <tr key={`${r.part}|${r.aspect}`} data-qa2-compare-row={r.label} data-qa2-compare-differs={r.differs ? "" : undefined} className="h-9 border-t border-ui-subtle">
                        <td className="truncate pl-4 font-ui text-ui-2">{r.label}</td>
                        {r.values.map((v, i) => (
                          <td key={columns[i].value} data-qa2-compare-behind={r.behind[i]} title={r.behind[i] ? "Behind a finding in this column" : undefined} className={cn("truncate pr-2", r.behind[i] === "error" ? "text-ui-danger-text" : r.behind[i] ? "text-ui-warn-text" : r.differs ? "text-ui-1" : "text-ui-3")}>
                            <Value axis={r.aspect} text={v} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </main>

      <aside aria-label="Summary" data-qa2-compare-summary="" className={cn(CARD, "w-75 shrink-0")}>
        <div className="flex h-11 shrink-0 items-center border-b border-ui-subtle px-4 text-body font-medium text-ui-1">Summary</div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <section className="px-4 pb-3 pt-4">
            <h3 className="text-body font-medium text-ui-1">{summary.title}</h3>
            <p data-qa2-compare-line-text="" className="mt-1 text-caption text-ui-2">
              {measuring ? "Reading the columns…" : `${summary.line}.`}
            </p>
            {!measuring && (
              <ul className="mt-3 flex flex-col">
                {summary.kinds.map((k) => (
                  <li key={k.id} data-qa2-compare-kind={k.id} className="flex min-h-10 flex-wrap items-center gap-2 border-b border-ui-subtle py-1.5 text-caption">
                    <StatusShape status={k.status} />
                    <span className="text-ui-1">{k.name}</span>
                    <span className="ml-auto flex flex-wrap justify-end gap-1">
                      {k.cols.map((c) => (
                        <span key={c} className="rounded-ui-sm border border-ui-strong px-1.5 text-micro text-ui-2">
                          {c}
                        </span>
                      ))}
                    </span>
                  </li>
                ))}
                {summary.clean.length > 0 && (
                  <li className="flex min-h-10 flex-wrap items-center gap-2 py-1.5 text-caption">
                    <StatusShape status="ok" />
                    <span className="text-ui-1">Clean</span>
                    <span className="ml-auto flex flex-wrap justify-end gap-1">
                      {summary.clean.map((c) => (
                        <span key={c} className="rounded-ui-sm border border-ui-strong px-1.5 text-micro text-ui-2">
                          {c}
                        </span>
                      ))}
                    </span>
                  </li>
                )}
              </ul>
            )}
          </section>
          {summary.cause && !measuring && (
            <section data-qa2-compare-cause="" className="border-t border-ui-subtle px-4 py-3">
              <h3 className={cn(LABEL, "mb-2")}>Likely one cause</h3>
              <p className="text-caption leading-normal text-ui-1">{summary.cause.text}</p>
              {summary.cause.evidence && <p className="mt-2 rounded-ui-md border border-ui-subtle bg-ui-app px-2.5 py-2 font-ui-mono text-micro leading-normal text-ui-2">{summary.cause.evidence}</p>}
            </section>
          )}
          <section className="border-t border-ui-subtle px-4 py-3">
            <h3 className={cn(LABEL, "mb-2")}>What the agent gets</h3>
            <pre data-qa2-compare-preview="" className="max-h-44 overflow-auto whitespace-pre-wrap rounded-ui-md border border-ui-subtle bg-ui-app px-2.5 py-2 font-ui-mono text-nano leading-relaxed text-ui-2">
              {text}
            </pre>
            <label className="mt-2 flex items-center gap-2 text-micro text-ui-2">
              <input type="checkbox" data-qa2-compare-attach="" checked={attach} onChange={(e) => setAttach(e.target.checked)} className="h-3.5 w-3.5 accent-[var(--color-ui-inverse)]" />
              Attach the differences table
            </label>
          </section>
        </div>
        <div className="flex shrink-0 flex-col gap-2 border-t border-ui-subtle bg-ui-chrome p-3">
          <Button variant="primary" className="w-full" icon={<Send strokeWidth={1.5} />} data-qa2-compare-send="" onClick={() => setSending(true)}>
            Send to agent
            <Kbd>Shift+C</Kbd>
          </Button>
          <div className="flex gap-2">
            <Button small className="flex-1" icon={copied ? <Check strokeWidth={1.5} /> : <ClipboardCopy strokeWidth={1.5} />} data-qa2-compare-copy="" onClick={() => void copy()}>
              {copied ? "Copied" : "Copy"}
            </Button>
            <Button small className="flex-1" icon={<Pencil strokeWidth={1.5} />} data-qa2-compare-note="" title={`A note on ${label} in Widgets`} onClick={note}>
              Note
            </Button>
          </div>
        </div>
      </aside>
    </div>
  );
}

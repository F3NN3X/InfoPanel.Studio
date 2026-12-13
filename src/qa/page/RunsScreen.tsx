import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowRight, Copy, Download, Flag, Search } from "lucide-react";
import { Button, FOCUS_RING } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import { parsePanel, parseSpans, type FindingKind } from "@/qa/engine";
import type { ListStatus } from "./filters";
import { StatusShape } from "./StatusShape";
import { chipTotals, dayText, diffRuns, durationText, exportRun, groupByDay, RUN_CHIPS, RUN_COLUMNS, runRows, runsStore, timeText, type Run, type RunChip, type RunStatus } from "./runs-store";
import type { QaPage } from "./use-qa-page";
import { useScreenKeys } from "./use-screen-keys";
import { stepIn } from "./keys";
import { parseRunsQuery, writeScreenParams } from "./url-state";

const LABEL = "text-micro font-medium uppercase tracking-wider text-ui-3";
const CARD = "flex min-h-0 flex-col overflow-hidden rounded-xl border border-ui-subtle bg-ui-panel";
const CHIP_NAME: Readonly<Record<RunChip, string>> = { all: "All", issues: "Issues", flags: "Flags", looks: "Looks", notes: "Notes" };
const STATUS: Readonly<Record<RunStatus, { shape: ListStatus; word: string }>> = { issues: { shape: "error", word: "Issues" }, flags: { shape: "warn", word: "Flags" }, unsettled: { shape: "unsettled", word: "Unsettled" }, clean: { shape: "ok", word: "Clean" } };
const TONE: Readonly<Record<string, string>> = { issue: "text-ui-danger-text", flag: "text-ui-warn-text", look: "text-ui-warn-text", note: "text-ui-1" };
const DATA_NAME: Readonly<Record<string, string>> = { fixtures: "Fixtures", stress: "Stress", live: "Live" };

/** A widget id the catalog does not hold now (a package since removed, a run from another build) as words: `MediaNowPlaying` is "Media now playing". */
const humane = (id: string): string => id.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase()).replace(/ ([A-Z])(?=[a-z])/g, (_, c: string) => ` ${c.toLowerCase()}`);

/** `1920x1080/12x6` as `1920×1080` and `12×6`. */
function panelParts(text: string): { size: string; grid: string } {
  const p = parsePanel(text);
  return p ? { size: `${p.width}×${p.height}`, grid: `${p.cols}×${p.rows}` } : { size: text, grid: "" };
}

/** What a run drew its sizes from: the panel's own, Classic, or the spans asked for. */
const spansText = (spans: string) => (spans === "classic" ? "Classic sizes" : spans ? spans.replace(/x/g, "×").split(",").join(" ") : "Panel's own");
const lookText = (run: Run) => (run.config.look ? `${run.config.look}${run.config.variant ? ` · ${run.config.variant}` : ""}` : "No look");

/** The row of mono counts a history row shows: issues (a square) and flags (a diamond). */
function Counts({ run }: { run: Run }) {
  return (
    <span className="ml-auto flex shrink-0 items-center gap-2.5 font-ui-mono text-micro text-ui-2">
      <span className="flex items-center gap-1" title="Issues">
        <StatusShape status="error" />
        {run.totals.issues}
      </span>
      <span className="flex items-center gap-1" title="Flags">
        <StatusShape status="warn" />
        {run.totals.flags + run.totals.empty}
      </span>
    </span>
  );
}

/** The Runs screen (`view=runs`): Check all's history on the left; on the right one run as a widget by kind table, read against a baseline. */
export function RunsScreen(q: QaPage) {
  const { catalog, set, setPageView, copyAll, checks } = q;
  const store = useSyncExternalStore(runsStore.subscribe, runsStore.get);
  // the run shown and the one it is read against are in the address (`run=`, `vs=`), read as the screen opens and written as they change
  const [start] = useState(() => parseRunsQuery(window.location.search));
  const [picked, setPicked] = useState(start.run);
  const [find, setFind] = useState("");
  const [against, setAgainst] = useState(start.vs);
  useEffect(() => writeScreenParams({ run: picked, vs: against }), [picked, against]);
  const [chip, setChip] = useState<RunChip>("all");
  const [kind, setKind] = useState<FindingKind | "">("");
  const [changed, setChanged] = useState(false);
  const [copied, setCopied] = useState(false);
  const now = Date.now();
  // a run that has just finished is the one shown
  const newest = store.runs[0]?.id;
  const seen = useRef(newest);
  useEffect(() => {
    if (newest !== seen.current) setPicked("");
    seen.current = newest;
  }, [newest]);
  const run = store.runs.find((r) => r.id === picked) ?? store.runs[0];
  const titleOf = (id: string) => catalog.find((m) => m.id === id)?.title ?? humane(id);
  const others = store.runs.filter((r) => r.id !== run?.id);
  // read against: the baseline unless this run is it; "none", or any other run, when chosen
  const againstId = against && (against === "none" || others.some((r) => r.id === against)) ? against : store.baseline && store.baseline !== run?.id ? store.baseline : "none";
  const base = againstId === "none" ? undefined : store.runs.find((r) => r.id === againstId);
  const diff = run && base ? diffRuns(run, base) : undefined;
  const rows = useMemo(() => (run ? runRows(run, diff, { chip, kind: kind || undefined, changed: changed && !!diff }, titleOf) : []), [run, diff, chip, kind, changed, catalog]);
  const totals = run ? chipTotals(run) : undefined;
  const history = useMemo(() => {
    const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const line = (r: Run) => `${timeText(r.at, now)} ${r.config.panel} ${panelParts(r.config.panel).size} ${r.config.look} ${r.config.data} ${r.cancelled === undefined ? "" : "cancelled"} ${r.id === store.baseline ? "baseline" : ""}`.toLowerCase();
    return groupByDay(
      store.runs.filter((r) => words.every((w) => line(r).includes(w))),
      now
    );
  }, [store, find]);

  const openInSizes = (id: string) => {
    if (!run) return;
    const c = run.config;
    const panel = parsePanel(c.panel);
    setPageView("widgets");
    // the run's own Panel, Look and sizes when they are not the page's now (a change of data would reload the page: it is not applied)
    set({ w: id, canvas: "sizes", sel: "", ...(panel ? { panel } : {}), look: c.look, variant: c.variant, classic: c.spans === "classic", spans: c.spans === "classic" ? [] : parseSpans(c.spans) });
  };
  // J/K move the highlighted row of the table, Enter opens it in Sizes, / goes to the history filter
  const [hot, setHot] = useState("");
  const filter = useRef<HTMLInputElement>(null);
  const hotId = rows.some((r) => r.id === hot) ? hot : "";
  useScreenKeys(q.screenKeys, (a) => {
    if (a.type === "filter") filter.current?.focus();
    else if (a.type === "row") {
      const next = stepIn(rows.map((r) => r.id), hotId || undefined, a.by);
      if (!next) return false;
      setHot(next);
      requestAnimationFrame(() => document.querySelector(`[data-qa2-run-row="${CSS.escape(next)}"]`)?.scrollIntoView({ block: "nearest" }));
    } else if (a.type === "open") {
      if (!hotId) return false;
      openInSizes(hotId);
    } else return false;
    return true;
  });
  const download = () => {
    if (!run) return;
    const url = URL.createObjectURL(new Blob([exportRun(run, store.baseline)], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href: url, download: `qa-run-${new Date(run.at).toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-")}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const copy = async () => {
    setCopied(await copyAll());
    setTimeout(() => setCopied(false), 2000);
  };

  if (!run)
    return (
      <div data-qa2-view="runs" data-qa2-runs="0" className={cn(CARD, "flex-1 items-center justify-center gap-2 text-center")}>
        <p className="text-body text-ui-1">No runs yet.</p>
        <p className="flex items-center gap-1.5 text-caption text-ui-3">
          Check all {checks.job ? "is running" : "keeps one here"} when it finishes. Start it with <Kbd>C</Kbd> or the button in the top bar.
        </p>
        <p className="text-micro text-ui-hint">Runs are kept in this browser for 30 days.</p>
      </div>
    );

  const { size, grid } = panelParts(run.config.panel);
  const isBase = store.baseline === run.id;
  const day = groupByDay([run], now)[0].group;
  const issued = run.totals.withIssues;
  const chips: readonly { name: string; value: React.ReactNode }[] = [
    { name: "Panel", value: <>{size} {grid && <span className="font-ui-mono text-ui-3">{grid}</span>}</> },
    { name: "Spans", value: spansText(run.config.spans) },
    { name: "Look", value: lookText(run) },
    { name: "Data", value: DATA_NAME[run.config.data] ?? run.config.data },
    { name: "Build", value: <span className="font-ui-mono">{run.config.build}</span> },
  ];

  return (
    <div data-qa2-view="runs" data-qa2-runs={store.runs.length} className="flex min-h-0 min-w-0 flex-1 gap-2">
      <aside aria-label="Run history" data-qa2-run-history="" className={cn(CARD, "w-80 shrink-0")}>
        <div className="flex flex-col gap-2 border-b border-ui-subtle p-3">
          <p className="flex items-center gap-1.5">
            <span className={LABEL}>Run history</span>
            <span className="font-ui-mono text-micro text-ui-hint">{store.runs.length}</span>
            <span className="ml-auto text-micro text-ui-3">Kept 30 days</span>
          </p>
          <label className="flex h-8 items-center gap-2 rounded-ui-md border border-ui-strong bg-ui-raised px-2.5 text-ui-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ui-accent">
            <Search aria-hidden className="h-3.5 w-3.5" strokeWidth={1.5} />
            <input ref={filter} data-qa2-run-filter="" aria-label="Filter runs" placeholder="Filter runs" value={find} onChange={(e) => setFind(e.target.value)} className="min-w-0 flex-1 bg-transparent text-caption text-ui-1 outline-none placeholder:text-ui-3" />
          </label>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto py-1">
          {history.map(({ group, runs }) => (
            <div key={group} data-qa2-run-group={group}>
              <p className={cn(LABEL, "px-4 pb-1 pt-2.5")}>{group}</p>
              {runs.map((r) => {
                const on = r.id === run.id;
                const p = panelParts(r.config.panel);
                return (
                  <button key={r.id} type="button" data-qa2-run={r.id} aria-current={on ? "true" : undefined} onClick={() => setPicked(r.id)} className={cn("mx-1.5 flex w-[calc(100%-12px)] flex-col gap-0.5 rounded-ui-md border px-2.5 py-1.5 text-left", FOCUS_RING, on ? "border-ui-edge bg-ui-raised" : "border-transparent hover:bg-ui-hover")}>
                    <span className="flex items-center gap-2">
                      <span className="font-ui-mono text-caption text-ui-1">{timeText(r.at, now)}</span>
                      {r.id === store.baseline && (
                        <span data-qa2-run-baseline="" className="inline-flex items-center gap-1 rounded-ui-sm border border-ui-strong px-1.5 text-micro text-ui-1">
                          <Flag aria-hidden className="h-2.5 w-2.5" strokeWidth={1.5} />
                          Baseline
                        </span>
                      )}
                      {r.cancelled !== undefined && <span data-qa2-run-cancelled="" className="text-micro text-ui-warn-text">Cancelled at {r.cancelled} %</span>}
                      <Counts run={r} />
                    </span>
                    <span className="truncate text-micro text-ui-3">
                      {p.size} <span className="font-ui-mono">{p.grid}</span> · {r.config.look || "No look"} · {DATA_NAME[r.config.data] ?? r.config.data}
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
          {!history.length && <p className="px-4 py-3 text-caption text-ui-3">No run matches “{find}”.</p>}
        </div>
        <p data-qa2-history-hint="" className="border-t border-ui-subtle px-4 py-2.5 text-micro leading-normal text-ui-3">
          Runs are kept in this browser. Results older than 30 days are removed.
        </p>
      </aside>

      <main data-qa2-run-detail={run.id} className={cn(CARD, "min-w-0 flex-1")}>
        <div className="flex shrink-0 flex-col gap-2.5 border-b border-ui-subtle px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="text-body font-medium text-ui-1">
              {day === "Earlier" ? timeText(run.at, now) : `${day}, ${timeText(run.at, now)}`}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-ui-strong px-2.5 py-0.5 text-caption text-ui-1">
              <StatusShape status={issued ? "error" : "ok"} />
              {issued ? `${issued} with issues` : "No issues"}
            </span>
            {run.cancelled !== undefined && <span className="rounded-full border border-ui-strong px-2.5 py-0.5 text-caption text-ui-warn-text">Cancelled at {run.cancelled} %</span>}
            {isBase && (
              <span className="inline-flex items-center gap-1 text-micro text-ui-2">
                <Flag aria-hidden className="h-3 w-3" strokeWidth={1.5} />
                This is the baseline
              </span>
            )}
            <div data-qa2-against="" className="ml-auto flex items-center gap-2 text-caption">
              <span className="text-ui-3">Against</span>
              <label className="relative inline-flex h-7 items-center rounded-ui-md border border-ui-strong bg-ui-raised text-ui-1 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ui-accent">
                <select aria-label="Against" data-qa2-against-select={againstId} value={againstId} onChange={(e) => setAgainst(e.target.value)} className="h-full max-w-56 cursor-pointer bg-transparent pl-2 pr-1 text-caption outline-none">
                  <option value="none">No run</option>
                  {others.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.id === store.baseline ? `Baseline · ${dayText(r.at)}` : timeText(r.at, now)}
                    </option>
                  ))}
                </select>
              </label>
              {diff && (
                <span data-qa2-diff={`${diff.addedTotal}/${diff.fixedTotal}`} className="font-ui-mono text-micro">
                  <span className="text-ui-danger-text">+{diff.addedTotal} new</span>
                  <span className="px-1.5 text-ui-hint">·</span>
                  <span className="text-ui-ok-text">{diff.fixedTotal} fixed</span>
                </span>
              )}
            </div>
          </div>
          <div data-qa2-run-config="" className="flex flex-wrap gap-1.5">
            {chips.map((c) => (
              <span key={c.name} className="inline-flex items-center gap-1.5 rounded-ui-md border border-ui-subtle px-2 py-0.5 text-caption text-ui-1">
                <span className="text-micro text-ui-3">{c.name}</span>
                {c.value}
              </span>
            ))}
          </div>
          <p data-qa2-run-result="" className="text-caption text-ui-2">
            <b className="font-ui-mono font-medium text-ui-1">{run.totals.widgets}</b> {run.totals.widgets === 1 ? "widget" : "widgets"} · <b className="font-ui-mono font-medium text-ui-1">{run.totals.frames}</b> {run.totals.frames === 1 ? "frame" : "frames"} · <b className="font-ui-mono font-medium text-ui-1">{run.totals.issues}</b> issues · <b className="font-ui-mono font-medium text-ui-1">{run.totals.flags}</b> flags · <b className="font-ui-mono font-medium text-ui-1">{run.totals.empty}</b> empty · <b className="font-ui-mono font-medium text-ui-1">{run.totals.unsettled}</b> unsettled · <b className="font-ui-mono font-medium text-ui-1">{run.totals.notes}</b> notes · took {durationText(run.totals.durationMs)}
          </p>
        </div>

        <div data-qa2-run-filters="" className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-ui-subtle px-5 py-2">
          {RUN_CHIPS.map((c) => (
            <button key={c} type="button" data-qa2-run-chip={c} aria-pressed={chip === c} onClick={() => setChip(c)} className={cn("inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-caption", FOCUS_RING, chip === c ? "border-ui-edge bg-ui-raised font-medium text-ui-1" : "border-transparent text-ui-2 hover:bg-ui-hover hover:text-ui-1")}>
              {CHIP_NAME[c]}
              <span className="font-ui-mono text-micro text-ui-hint">{totals![c]}</span>
            </button>
          ))}
          <span className="flex-1" />
          <label className="relative inline-flex h-6 items-center gap-1.5 rounded-ui-md border border-ui-strong bg-ui-raised pl-2 text-caption text-ui-1 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ui-accent">
            <span className="text-micro text-ui-3">Kind</span>
            <select aria-label="Kind" data-qa2-run-kind="" value={kind} onChange={(e) => setKind(e.target.value as FindingKind | "")} className="h-full cursor-pointer bg-transparent pr-1 text-caption outline-none">
              <option value="">Any</option>
              {RUN_COLUMNS.map((c) => (
                <option key={c.kind} value={c.kind}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className={cn("inline-flex h-6 items-center gap-1.5 text-caption", diff ? "cursor-pointer text-ui-1" : "text-ui-hint")} title={diff ? "Only the widgets whose findings are not the same as in the run read against" : "Choose a run to read against"}>
            <input type="checkbox" data-qa2-only-changed="" checked={changed && !!diff} disabled={!diff} onChange={(e) => setChanged(e.target.checked)} className="h-3.5 w-3.5 accent-[var(--color-ui-inverse)]" />
            Only changed since baseline
          </label>
          <span data-qa2-run-shown={rows.length} className="font-ui-mono text-micro text-ui-3">
            {rows.length} {rows.length === 1 ? "widget" : "widgets"}
          </span>
        </div>

        <div data-qa2-run-table="" className="min-h-0 flex-1 overflow-auto">
          <table className="w-full border-collapse text-caption">
            <thead className="sticky top-0 z-10 bg-ui-panel">
              <tr className="border-b border-ui-subtle text-micro font-medium text-ui-3">
                <th className="w-70 py-2 pl-5 pr-2 text-left font-medium">Widget</th>
                <th className="w-26 py-2 text-left font-medium">Status</th>
                {RUN_COLUMNS.map((c) => (
                  <th key={c.kind} className="px-2 py-2 text-right font-medium leading-tight">
                    {c.name.split(" ").map((w) => (
                      <span key={w} className="block">
                        {w}
                      </span>
                    ))}
                  </th>
                ))}
                <th className="w-27.5 py-2 pl-4 pr-5 text-left font-medium">Change</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const st = STATUS[r.widget.status];
                return (
                  <tr key={r.id} data-qa2-run-row={r.id} data-qa2-run-hot={r.id === hotId ? "" : undefined} data-qa2-run-status={r.widget.status} className={cn("group border-b border-ui-subtle hover:bg-ui-hover", r.id === hotId && "bg-ui-raised outline-2 -outline-offset-2 outline-ui-accent")}>
                    <td className="py-1.5 pl-5 pr-2">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-ui-1">{titleOf(r.id)}</span>
                        {r.widget.size && <span className="font-ui-mono text-micro text-ui-3">{r.widget.size.replace("x", "×")}</span>}
                        <button type="button" data-qa2-run-open={r.id} onClick={() => openInSizes(r.id)} className={cn("ml-auto inline-flex shrink-0 items-center gap-1 rounded-ui-sm px-1.5 py-0.5 text-micro text-ui-2 opacity-0 hover:text-ui-1 focus-visible:opacity-100 group-hover:opacity-100", FOCUS_RING)}>
                          Open in Sizes
                          <ArrowRight aria-hidden className="h-3 w-3" strokeWidth={1.5} />
                        </button>
                      </span>
                    </td>
                    <td className="py-1.5">
                      <span className="inline-flex items-center gap-1.5 text-ui-2">
                        <StatusShape status={st.shape} />
                        {st.word}
                      </span>
                    </td>
                    {RUN_COLUMNS.map((c) => {
                      const n = r.widget.c[c.kind] ?? 0;
                      return (
                        <td key={c.kind} data-qa2-run-count={c.kind} className={cn("px-2 py-1.5 text-right font-ui-mono tabular-nums", n ? TONE[c.tone] : "text-ui-hint")}>
                          {n || "·"}
                        </td>
                      );
                    })}
                    <td data-qa2-run-change="" className="py-1.5 pl-4 pr-5 font-ui-mono text-micro">
                      {r.added || r.fixed ? (
                        <span className="flex flex-col">
                          {r.added > 0 && <span className="text-ui-danger-text">{r.added === 1 ? "new" : `${r.added} new`}</span>}
                          {r.fixed > 0 && <span className="text-ui-ok-text">{r.fixed === 1 ? "fixed" : `${r.fixed} fixed`}</span>}
                        </span>
                      ) : (
                        <span className="text-ui-hint">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && <p className="px-5 py-4 text-caption text-ui-3">{changed && diff ? "Nothing changed against the run read against." : "No widget here: change the chip or the kind."}</p>}
        </div>

        <div data-qa2-run-actions="" className="flex shrink-0 items-center gap-2 border-t border-ui-subtle px-5 py-2.5">
          <span className="text-micro text-ui-3">Counts are findings per widget across all its frames. <span className="font-ui-mono text-ui-hint">·</span> means none.</span>
          <span className="flex-1" />
          <Button small icon={<Copy strokeWidth={1.5} />} data-qa2-run-copy="" onClick={() => void copy()}>
            {copied ? "Copied" : "Copy all"}
          </Button>
          <Button small icon={<Download strokeWidth={1.5} />} data-qa2-run-export="" onClick={download}>
            Export results (JSON)
          </Button>
          <Button small icon={<Flag strokeWidth={1.5} />} data-qa2-run-set-baseline={isBase ? "set" : "unset"} onClick={() => runsStore.setBaseline(isBase ? "" : run.id)}>
            {isBase ? "Clear baseline" : "Set as baseline"}
          </Button>
        </div>
      </main>
    </div>
  );
}

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { PageZones, uniformRows } from "@/components/page-zones";
import { FrozenSensorsContext } from "@/hooks/use-preview-data";
import type { Placement, ProfileView } from "@/lib/layout";
import { DEFAULT_DEPS, PreviewSnapshot } from "@/lib/preview-data";
import { profileGap, profilePadding } from "@/lib/profile-grid";
import { appearanceOf, type Appearance } from "@/lib/style-resolve";
import { pageMode, resolveTheme, themeMode, themeVars } from "@/lib/theme";
import type { CheckOptions } from "./adoption";
import { runChecks, useSettled } from "./checks";
import { withDemo } from "./demo-settings";
import { SENSORS } from "./Frame";
import { forgetRead } from "./inspector/reads";
import { zoneBleeds } from "./overlap";
import { noteAt, noteStatus, noteText, useNotes, useWidgetNotes, type WidgetNotes } from "./notes";
import { frameId, parseCells, type QaState } from "./params";
import type { Issue } from "./probe";
import { GridOverlay } from "./Section";
import { buildScreen, cellPx, SCREEN_LAYOUTS, screenPage, screenZones, type ScreenBuild } from "./screens";
import { select } from "./selection";
import { forgetFrame } from "./tally";

/**
 * The screen view (`screen=<id>`): one page of a screen at its native size, laid out by the kiosk's own zones (`PageZones`), in place
 * of the span gallery. Each widget zone runs a frame's checks once it settles (`runChecks`) and the neighbour check (`overlap.ts`); a
 * widget package on fixture data, not in the repo, is a labelled placeholder.
 */

// The fixture (or stress) sensors as a frozen snapshot: the kiosk's zones read it in place of the live store, so a screen draws the
// frames' data. Taken once, when the first screen view mounts.
const FIXTURES = new PreviewSnapshot({ ...DEFAULT_DEPS, current: () => SENSORS, fetchAll: async () => null, fetchServer: undefined });

/** A zone's grid area, as the kiosk's `PlacementFrame` sets it. */
const areaOf = (p: Placement, cols: number): CSSProperties => ({ gridColumn: `${p.colStart} / span ${Math.max(1, Math.min(cols, p.colSpan))}`, gridRow: `${p.rowStart} / span ${Math.max(1, p.rowSpan)}` });

/** The span a note on a zone is filed under: its cells as the kiosk draws them, the key the gallery's frame of that size has. */
const spanOf = (p: Placement, cols: number): string => `${Math.max(1, Math.min(cols, p.colSpan))}x${Math.max(1, p.rowSpan)}`;

/** A zone's note: the one for its span, or the widget's own (`*`); an open one before a fixed one. */
function zoneNote(byKey: WidgetNotes | undefined, span: string) {
  const found = [span, "*"].flatMap((k) => (byKey?.[k] ? [{ key: k, note: byKey[k] }] : []));
  return found.find((f) => noteStatus(f.note) === "open") ?? found[0];
}

/** The DOM anchor and frame key of a zone's checks: by placement id, so a page with the same widget twice keeps both. */
export const zoneKey = (p: Pick<Placement, "id">): string => `zone:${p.id}`;

/**
 * The screen `state` asks for, built (`buildScreen`), and rebuilt when its layout, size, grid or spacing change; null while it builds.
 * A template binds its sensors to the page's fixture sensors, or under `data=live` to the server's.
 */
export function useScreen(state: Pick<QaState, "screen" | "size" | "cells" | "spacing">, live: boolean): ScreenBuild | null {
  const key = `${state.screen}|${state.size}|${state.cells}|${state.spacing}`;
  const [built, setBuilt] = useState<{ key: string; build: ScreenBuild }>();
  useEffect(() => {
    if (!state.screen) return;
    let on = true;
    void (async () => {
      const sensors = live ? ((await DEFAULT_DEPS.fetchAll()) ?? undefined) : SENSORS;
      const build = await buildScreen(state, sensors).catch((e: Error): ScreenBuild => ({ refused: e.message }));
      if (on) setBuilt({ key, build });
    })();
    return () => {
      on = false;
    };
  }, [key, live]);
  return state.screen && built?.key === key ? built.build : null;
}

interface ZoneProps {
  p: Placement;
  view: ProfileView;
  appearance: Appearance;
  /** `<widget> · <screen>/<page>`. */
  label: string;
  adoption?: CheckOptions;
  /** Where the zone is, for a note's `at`: `<screen> <w>x<h> p<page>`; and the grid's `cells=` when set. */
  where: string;
  cells?: string;
}

/** A badge on a zone whose widget has an open note for the zone's span (or for the widget). Read on its own, so a saved note never re-renders the zone. */
function ZoneNoteBadge({ p, cols }: { p: Placement; cols: number }) {
  const found = zoneNote(useWidgetNotes(p.module), spanOf(p, cols));
  if (!found || noteStatus(found.note) !== "open") return null;
  return (
    <div data-qa-ui="" aria-hidden className="pointer-events-none relative z-20" style={areaOf(p, cols)}>
      <span data-qa-zone-note="" className="absolute rounded bg-amber-500/20 px-1 font-mono text-nano text-amber-400" style={{ top: 4, left: 4 }} title={noteText(found.note)}>
        note
      </span>
    </div>
  );
}

/** One widget zone, drawn as the kiosk draws it, checked once it settles; an outline and a badge say what the checks found. */
function ZoneFrame({ p, view, appearance, label, adoption, where, cells }: ZoneProps) {
  const ref = useRef<HTMLElement>(null);
  const id = frameId(p.module, zoneKey(p));
  const [found, setFound] = useState<{ issues: Issue[]; flags: number; empty?: string }>();
  useEffect(
    () => () => {
      forgetFrame(id);
      forgetRead(id);
    },
    [id]
  );
  // The kiosk's zone frame is the box the checks read: marked as a frame's box (`data-qa-box`) for the console and the inspector.
  const box = () => {
    const el = ref.current?.querySelector<HTMLElement>(":scope > [data-zone-id]") ?? null;
    el?.setAttribute("data-qa-box", "");
    return el;
  };
  useLayoutEffect(() => void box());
  useSettled(box, true, [JSON.stringify(p), view.width, view.height, view.cols, view.rows, view.gap, view.padding, appearance, adoption], (el) => {
    const r = runChecks(id, el, { adoption, inspect: true, extra: zoneBleeds });
    setFound({ issues: r.issues, flags: r.flags.length, empty: r.empty });
  });
  const issues = found?.issues.length ?? 0;
  const flags = found?.flags ?? 0;
  // `display: contents`: the kiosk's zone stays a grid item of the page, and the figure names it for the console and the inspector
  return (
    <figure ref={ref} id={id} data-qa-zone={p.id} data-qa-widget={p.module} data-qa-label={label} data-qa-zone-span={spanOf(p, view.cols)} data-qa-zone-at={where} data-qa-zone-cells={cells} data-qa-issues={issues || undefined} data-qa-flags={flags || undefined} data-qa-empty={found?.empty ? "" : undefined} className="m-0" style={{ display: "contents" }}>
      <PageZones profile={view} placements={[p]} appearance={appearance} zoneId />
      <ZoneNoteBadge p={p} cols={view.cols} />
      {(issues > 0 || flags > 0) && (
        <div data-qa-ui="" aria-hidden className={`pointer-events-none relative z-20 rounded ${issues ? "outline outline-1 outline-offset-2 outline-red-500/70" : ""}`} style={areaOf(p, view.cols)}>
          <span className="absolute flex gap-1 font-mono text-nano" style={{ top: 4, right: 4 }} title={found?.issues.map((x) => `${x.kind} ${x.dx}/${x.dy}  ${x.selector}`).join("\n")}>
            {issues > 0 && <span className="rounded bg-red-500/20 px-1 text-red-400">{issues} {issues === 1 ? "issue" : "issues"}</span>}
            {flags > 0 && <span className="rounded bg-amber-500/20 px-1 text-amber-400">{flags} theme {flags === 1 ? "flag" : "flags"}</span>}
          </span>
        </div>
      )}
    </figure>
  );
}

/** "Notes on this page": a row per zone whose widget has a note for its span (or `*`), each selecting its zone; a fixed one is dimmed. */
function ScreenNotes({ zones, cols }: { zones: Placement[]; cols: number }) {
  const notes = useNotes();
  const rows = zones.flatMap((p) => {
    const found = zoneNote(notes[p.module], spanOf(p, cols));
    return found ? [{ p, ...found }] : [];
  });
  if (!rows.length) return null;
  return (
    <div data-qa-ui="" className="mt-3">
      <p className="mb-1 font-mono text-nano opacity-60">Notes on this page</p>
      <ul data-qa-screen-notes="" className="space-y-1">
        {rows.map(({ p, key, note }) => {
          const fixed = noteStatus(note) === "fixed";
          return (
            <li key={p.id} style={fixed ? { opacity: 0.6 } : undefined}>
              <button type="button" title="Select this zone" onClick={() => select(frameId(p.module, zoneKey(p)))} className="w-full rounded px-1.5 py-1 text-left text-caption hover:bg-white/5">
                <span className="flex items-baseline justify-between gap-2 font-mono text-nano">
                  <span>{`${p.module} ${key === "*" ? "(widget)" : key}`}</span>
                  <span className={fixed ? undefined : "text-amber-400"}>{noteStatus(note)}</span>
                </span>
                <span className="block text-amber-400">{noteText(note)}</span>
                {noteAt(note) && <span className="block font-mono text-nano opacity-60">{noteAt(note)}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

interface ScreenViewProps {
  state: QaState;
  /** The screen as built (`useScreen`); null while it builds. */
  built: ScreenBuild | null;
  live: boolean;
  /** The Look picker's level: it wins when set; unset, the screen wears its own theme. */
  worn?: Appearance;
  adoption?: CheckOptions;
}

/** The screen view: the page, or why the screen does not build (a grid too small for its widgets, an unknown layout). */
export function ScreenView({ state, built, live, worn, adoption }: ScreenViewProps) {
  useEffect(() => {
    if (!live && FIXTURES.getState().takenAt === null) void FIXTURES.take();
  }, [live]);
  const page = useMemo(() => (built && !("refused" in built) ? screenPage(built.profile, state.page) : undefined), [built, state.page]);
  const appearance = useMemo(() => worn ?? (page ? appearanceOf({}, page.view) : {}), [worn, page]);
  if (!built) return <p data-qa-ui="" className="pt-4 text-caption opacity-60">Building the screen…</p>;
  const name = SCREEN_LAYOUTS.find((l) => l.id === state.screen)?.name ?? state.screen;
  if ("refused" in built || !page)
    return (
      <div data-qa-screen={state.screen} data-qa-refused="" className="pt-4">
        <p className="text-caption text-red-400">{"refused" in built ? built.refused : "No page"}</p>
      </div>
    );
  const { profile } = built;
  const { n, view } = page;
  const pad = profilePadding(view, true);
  const gap = profileGap(view);
  const cell = cellPx(profile);
  const zones = screenZones(view, live);
  const grid = parseCells(state.cells);
  const where = `${name} ${view.width}x${view.height} p${n}`;
  // the screen's own colours, unless the Look picker wears a Look over it
  const own = worn ? undefined : resolveTheme(profile, profile.pages[n - 1]);
  const theme = own ? ({ ...themeVars(own.tokens, own.radius), background: `hsl(${own.tokens.background})`, color: `hsl(${own.tokens.foreground})` } as CSSProperties) : undefined;
  const modes = own ? { "data-mode": themeMode(own.tokens), "data-page-mode": pageMode(own.tokens) } : undefined;
  return (
    <div data-qa-screen={state.screen} data-qa-screen-page={n} className="pt-4">
      <p data-qa-ui="" className="mb-2 font-mono text-nano opacity-60">
        {name} · page {n} of {profile.pages.length}, {profile.pages[n - 1].name} · {view.width}×{view.height} · {view.cols}×{view.rows} cells of {Math.round(cell.w)}×{Math.round(cell.h)}, gap {gap}, padding {pad}
      </p>
      {built.note && <p className="mb-2 text-nano opacity-60">{built.note}</p>}
      <div className="max-w-full overflow-x-auto pb-2">
        <FrozenSensorsContext.Provider value={live ? null : FIXTURES}>
          <div
            data-qa-screen-grid=""
            onClick={(e) => {
              const zone = (e.target as Element).closest("figure[data-qa-zone]");
              if (zone) select(zone.id);
            }}
            style={{ ...theme, position: "relative", display: "grid", boxSizing: "border-box", width: view.width, height: view.height, padding: pad, gap, gridTemplateColumns: `repeat(${view.cols}, minmax(0, 1fr))`, gridTemplateRows: uniformRows(view, true) }}
            {...modes}
          >
            {zones.map(({ placement: p, placeholder }) =>
              placeholder ? (
                <div key={p.id} data-qa-zone={p.id} data-qa-widget={p.module} data-qa-placeholder="" className="flex items-center justify-center rounded border border-dashed border-current/40 font-mono text-nano opacity-60" style={areaOf(p, view.cols)}>
                  {p.module}
                </div>
              ) : (
                <ZoneFrame key={p.id} p={live ? p : { ...p, settings: withDemo(p.module, p.settings ?? {}, false) }} view={view} appearance={appearance} label={`${p.module} · ${state.screen}/${n}`} adoption={adoption} where={where} cells={grid ? `${grid.cols}x${grid.rows}` : undefined} />
              )
            )}
            {state.grid && (
              <div aria-hidden className="pointer-events-none absolute z-10" style={{ inset: pad }}>
                <GridOverlay c={view.cols} r={view.rows} cell={cell} gap={gap} />
              </div>
            )}
          </div>
        </FrozenSensorsContext.Provider>
      </div>
      <ScreenNotes zones={zones.filter((z) => !z.placeholder).map((z) => z.placement)} cols={view.cols} />
    </div>
  );
}

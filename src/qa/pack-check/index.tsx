import { useEffect, useMemo, useRef, useState } from "react";
import { placementContent } from "@/components/studio/placement-content";
import type { Placement } from "@/lib/layout";
import { migratePlacementV19 } from "@/lib/settings-migrate.v19";
import { maskFiles, measurePack, readMaskImages, renderRefusals } from "@/looks/pack-render-measures";
import type { PackSource } from "@/looks/pack-validate";
import { wearCandidate } from "@/looks/user-packs";
import type { DashboardModule, ModuleSettings } from "@/modules/types";
import { withDemo } from "@/qa/data/demo-settings";
import { installDemoStreams } from "@/qa/data/demo-streams";
import { sensorsOf } from "@/qa/data/sensors";
import { framePlan, spanSize } from "@/qa/engine/frames";
import { atRest, pageSettled } from "@/qa/engine/settle";
import { MarkEmptyCtx } from "@/widgets/core/primitives";
import { TEMPLATE_MODULES } from "@/widgets/registry";
import { viewPlans } from "./views";

/**
 * The pack render check's page (`?pack-check`, `pack-render-check.ts`): only inside a frame of this origin, every template widget at four
 * spans and in each of its views, on fixture data, wearing the candidate the studio sends, then measured (`pack-render-measures.ts`).
 * Opened any other way it draws nothing, and the server does not open it for a page of its own. A lazy chunk of its own: it brings the
 * pack loader.
 */

// the streaming widgets' demo data, before anything mounts, as the frames are drawn on fixture data
installDemoStreams(false);

/** The caps the specs hold every pack to (the sample packs, and an imported one here). */
const MEASURE = { alphaMax: 0.4, minOpacity: 0.5 };
// 1x1 and 4x4 draw slots the middle tiers do not (compact and roomy layouts)
const SPANS: [number, number][] = [
  [1, 1],
  [2, 2],
  [4, 2],
  [4, 4],
];
const CELL = 110;
const GAP = 8;
const refuse = (refusals: string[]) => window.parent.postMessage({ kind: "pack-check-done", refusals }, window.location.origin);

/** One frame: the widget at a span through the kiosk's own `placementContent`, in a box of its exact px, as the measures read it. */
function Frame({ mod, c, r, settings, view, attrs }: { mod: DashboardModule; c: number; r: number; settings: ModuleSettings; view?: string; attrs: Record<string, string> }) {
  const p = useMemo((): Placement => migratePlacementV19({ id: `qa-${mod.id}-${view ?? ""}${c}x${r}`, module: mod.id, colStart: 1, rowStart: 1, colSpan: c, rowSpan: r, visible: true, settings: withDemo(mod.id, settings, false) }), [mod.id, c, r, settings, view]);
  const drawn = placementContent(p, sensorsOf("fixtures"), [], undefined);
  return (
    <figure {...attrs} className="m-0 flex flex-col gap-1">
      <div data-qa-box="" data-qa-mounted="" className="relative overflow-visible" style={{ width: spanSize(c, CELL, GAP), height: spanSize(r, CELL, GAP), ...drawn.scope }}>
        <MarkEmptyCtx.Provider value>{drawn.content}</MarkEmptyCtx.Provider>
      </div>
      <figcaption className="font-mono text-nano opacity-60">{`${mod.id} ${view ?? ""}${c}x${r}`}</figcaption>
    </figure>
  );
}

/** A widget's frames: each span (one under its minimum as a dimmed placeholder), then each of its views. */
function WidgetFrames({ mod, settings }: { mod: DashboardModule; settings: ModuleSettings }) {
  return (
    <section className="flex flex-wrap items-start gap-6 py-5">
      {framePlan(mod, SPANS).map(({ c, r, below }) =>
        below ? (
          <div key={`${c}x${r}`} data-qa-below className="rounded border border-dashed border-current/40 opacity-40" style={{ width: spanSize(c, CELL, GAP), height: spanSize(r, CELL, GAP) }} />
        ) : (
          <Frame key={`${c}x${r}`} mod={mod} c={c} r={r} settings={settings} attrs={{ "data-qa-module": mod.id, "data-qa-span": `${c}x${r}` }} />
        )
      )}
      {viewPlans(mod).map((v) => (
        <Frame key={v.id} mod={mod} c={v.c} r={v.r} settings={{ ...settings, ...v.settings }} view={v.id} attrs={{ "data-qa-view": v.id, "data-qa-view-of": mod.id }} />
      ))}
    </section>
  );
}

export default function PackCheck() {
  const [worn, setWorn] = useState<{ id: string; style: Record<string, string>; files: Record<string, Blob> }>();
  const started = useRef(false);
  useEffect(() => {
    if (window.parent === window) return;
    const heard = (e: MessageEvent) => {
      if (e.source !== window.parent || e.origin !== window.location.origin || e.data?.kind !== "pack-check-run" || started.current) return;
      started.current = true;
      const src = e.data.src as PackSource;
      const candidate = wearCandidate(src);
      // the candidate is not stored, so its url() masks are read from the files sent with it
      if (candidate) setWorn({ ...candidate, files: maskFiles(candidate.id, src.files, window.location.origin) });
      else refuse(["the pack could not be worn"]);
    };
    window.addEventListener("message", heard);
    window.parent.postMessage({ kind: "pack-check-ready" }, window.location.origin);
    return () => window.removeEventListener("message", heard);
  }, []);
  useEffect(() => {
    if (!worn) return;
    void (async () => {
      try {
        // a page still changing would be measured half-built: it gets a second wait, then the pack is refused
        if (!(await pageSettled()) && !(await pageSettled())) return refuse(["the widgets did not settle, so nothing could be measured"]);
        if (!document.querySelector(`style[data-pack="${worn.id}"]`)) return refuse(["the pack's stylesheet was not mounted"]);
        const maskImages = await readMaskImages({ look: worn.id, files: worn.files });
        // the page settles once, but a live number keeps changing, and a pack may glitch it each time
        refuse(renderRefusals(await atRest(() => measurePack({ look: worn.id, ...MEASURE, maskImages }))));
      } catch (e) {
        refuse([`the render check failed: ${(e as Error).message}`]);
      }
    })();
  }, [worn]);
  return <main className="bg-ui-app">{worn && TEMPLATE_MODULES.map((m) => <WidgetFrames key={m.id} mod={m} settings={worn.style} />)}</main>;
}

import { pageSettled, type Frame } from "@/qa/engine";
import { adoptionText, checkAdoption, type CheckOptions } from "@/qa/engine/adoption";
import { diffSnapshots, qaSnapshot } from "@/qa/look/round-trip";
import type { DashboardModule } from "@/modules/types";
import { viewPlans } from "@/qa/pack-check/views";
import type { Qa2Adoption, Qa2Frame, Qa2Trip, Qa2View } from "./api";

/** What `window.__qa2`'s tools read off the page beside its state: the frames' boxes as drawn. */

/** A frame the page draws and checks: not under its widget's minimum, not a screen's placeholder. */
export const isDrawn = (f: Frame): boolean => !f.below && !f.placeholder;

/** A frame's box on the page: a Sizes or Free frame's (`data-qa2-box`), a screen zone's kiosk box (`data-zone-id`); null while it is not drawn. */
export function frameBox(key: string): HTMLElement | null {
  const k = CSS.escape(key);
  return document.querySelector<HTMLElement>(`[data-qa2-box="${k}"], figure[data-qa-zone][data-qa2-frame="${k}"] > [data-zone-id]`);
}

/** A frame as the old page's reports name it: `CpuMonitor 2x1`, `Clock zone:<id>`. */
export const frameName = (key: string): string => key.replace("@", " ");

/** The frames drawn, each with the view its card draws (`data-wp-view`) and whether it is `checked` (in the check store). */
export function framesOf(frames: readonly Frame[], checked: (f: Frame) => boolean): Qa2Frame[] {
  return frames.filter(isDrawn).map((f) => {
    const view = frameBox(f.key)?.querySelector("[data-wp-tier]")?.getAttribute("data-wp-view");
    return { key: f.key, widget: f.widget, span: `${f.span.cols}x${f.span.rows}`, ...(view ? { view } : {}), px: { ...f.px }, checked: checked(f) };
  });
}

/** A widget's views as `__qa2.views()` gives them (`viewPlans`, the render check's views row); none for no widget. */
export const viewsOf = (mod: DashboardModule | undefined): Qa2View[] => (mod ? viewPlans(mod).map((v) => ({ id: v.id, name: v.name, span: `${v.c}x${v.r}`, settings: v.settings })) : []);

/**
 * The theme check (`checkAdoption`) on every frame drawn now; `only`: the frames whose name starts with it. It does not wait: a frame
 * planned but with no box on the page yet is named in `skipped`, never read as clean; an `only` that names no frame throws.
 */
export function adoptionOf(frames: readonly Frame[], o: CheckOptions, look: string, only = ""): Qa2Adoption {
  const named = frames.filter(isDrawn).map((f) => ({ frame: frameName(f.key), box: frameBox(f.key) })).filter((f) => f.frame.startsWith(only));
  if (only && !named.length) throw new Error(`no frame drawn starts with ${only}`);
  const report = named.flatMap(({ frame, box }) => (box ? [{ frame, flags: checkAdoption(box, o) }] : []));
  const skipped = named.filter((f) => !f.box).map((f) => f.frame);
  return { look, report, skipped, text: `${adoptionText(report)}${skipped.length ? `\n${skipped.length} not drawn, not read: ${skipped.join(", ")}` : ""}` };
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const lookName = (look: string, variant: string) => `${look || "none"}${variant ? `/${variant}` : ""}`;

/**
 * The switch round trip: lets the Look worn now land (the pack's chunk, its CSS, the frames' measures, then a second for its motion),
 * snapshots it twice (what moves on its own), wears `via` and wears `from` again through `wear`, and lists what stayed (`diffSnapshots`).
 */
export async function roundTripOf(from: { look: string; variant: string }, via: { look: string; variant: string }, wear: (look: string, variant: string) => void): Promise<Qa2Trip> {
  const land = async () => {
    await pause(1500);
    await pageSettled();
    await pause(1000);
  };
  await land();
  const fresh = qaSnapshot();
  await pause(1500);
  const still = qaSnapshot();
  wear(via.look, via.variant);
  await land();
  wear(from.look, from.variant);
  await land();
  return { from: lookName(from.look, from.variant), via: lookName(via.look, via.variant), diff: diffSnapshots(fresh, qaSnapshot(), still) };
}

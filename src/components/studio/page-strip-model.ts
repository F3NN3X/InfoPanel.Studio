import type { ControlKiosk, ControlState } from "@/lib/control";
import { kiosksOf } from "@/lib/control";
import type { MonitorProfile } from "@/lib/layout";
import { cycleLabel } from "./page-tabs";

/** What the kiosks of a screen are doing, as All pages and the page bar's icon read it. */
export interface KioskFacts {
  /** The page the kiosks show (the control channel); null while none shows this screen or the server is unreachable. */
  page: string | null;
  /** The pages rotate: the runtime state, else the saved setting, and only with two pages or more. */
  rotating: boolean;
  /** The pages can rotate at all (two or more). */
  canRotate: boolean;
  /** Kiosks showing this screen now. */
  displays: number;
  /** The server cannot be reached: nothing can be sent to a kiosk. */
  offline: boolean;
  /** What the page's screen icon says: "Shown on Panel 1" (the displays' `?display=` names), else "Shown on the kiosk". */
  shownOn: string;
}

export function kioskFacts(stored: MonitorProfile, control: ControlState | null, kiosks: readonly ControlKiosk[] = kiosksOf(control)): KioskFacts {
  const entry = control?.profiles[stored.id];
  const canRotate = stored.pages.length >= 2;
  const mine = kiosks.filter((k) => k.profile === stored.id);
  const names = [...new Set(mine.flatMap((k) => (k.display ? [k.display] : [])))];
  return {
    page: entry?.page ?? null,
    rotating: (entry?.rotating ?? stored.rotate?.enabled === true) && canRotate,
    canRotate,
    displays: mine.length,
    offline: control === null,
    shownOn: `Shown on ${names.length > 0 ? names.join(", ") : mine.length > 1 ? "the kiosks" : "the kiosk"}`,
  };
}

/** "Kiosks show Main · rotation paused" / "· rotation every 15 s" / "No kiosk shows this screen". */
export function kioskLine(stored: MonitorProfile, facts: KioskFacts): string {
  if (!facts.page) return "No kiosk shows this screen";
  const name = stored.pages.find((p) => p.id === facts.page)?.name ?? "a page";
  return `Kiosks show ${name} · rotation ${facts.rotating ? `every ${cycleLabel(stored.rotate?.seconds ?? 0)}` : "paused"}`;
}

/**
 * Where a page dropped at the pointer lands in the grid of cards without it, in reading order: every card on a row
 * above the pointer comes before it, and so does each card of its row whose middle is left of it.
 */
export function gridDropIndex(rects: { left: number; right: number; top: number; bottom: number }[], from: number, x: number, y: number): number {
  return rects.filter((r, i) => i !== from && (r.bottom <= y || (r.top <= y && (r.left + r.right) / 2 < x))).length;
}

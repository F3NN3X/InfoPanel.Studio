/**
 * The app's own surfaces the Surfaces canvas draws (what the kiosk draws besides a widget): the page rail with a slot of every kind and
 * as a kiosk draws it, the alerts in each tone and the banner, the action note toast and the island in each state. Each is a frame at
 * its px; `chrome` marks the rail, where the theme check holds pack decoration off its items. The page draws each by its `id`.
 */
/**
 * The one subject the surfaces are drawn, listed and noted under: they are the app's, no widget's. The id is reserved: a widget package or
 * recipe of the same name would be hidden from Sizes and Free and share its notes.
 */
export const SURFACES_ID = "AppSurfaces";

export interface Surface {
  id: string;
  /** How the page names it. */
  name: string;
  px: { w: number; h: number };
  chrome?: boolean;
}

const island = (state: string): Surface => ({ id: `island-${state}`, name: `island · ${state}`, px: { w: 560, h: 150 } });

export const SURFACES: readonly Surface[] = [
  { id: "rail", name: "page rail · every slot kind", px: { w: 84, h: 1500 }, chrome: true },
  { id: "rail-kiosk", name: "page rail · a kiosk's (550 px)", px: { w: 84, h: 550 }, chrome: true },
  { id: "alerts", name: "alerts · info, warning, critical and the banner", px: { w: 960, h: 380 } },
  { id: "toast", name: "toast · the action note", px: { w: 560, h: 140 } },
  ...["idle", "idle-date", "line", "skin", "expanded-info", "expanded-warning", "expanded-critical", "compact", "activity"].map(island),
];

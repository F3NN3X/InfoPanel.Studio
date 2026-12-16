import { listText, pageParts, type ThemeLevel } from "./theme-view-model";

/**
 * The Theme view's toast row copy (handoff SPEC §5.4) and the Palette picker's words. Kept out of
 * `theme-view-model.ts`, which the command palette loads with the studio. Pure.
 */

/** A toast row's bold title and its sub-line (SPEC §4.4, §5.4). */
export interface ToastText {
  title: string;
  sub: string;
}

/** What a theme pick did at a level, for its toast. */
export interface AppliedOutcome {
  /** The level had no snapshot, so the pick replaced its look. */
  replaced: boolean;
  /** The theme's background came with it. */
  background: boolean;
  /** The fine-tune sections the level keeps. */
  kept: number;
  /** The widgets that keep their own look where the theme sets one. */
  widgets: number;
}

const REPLACED: Record<ThemeLevel, string> = { screen: "Replaced this screen's theme", page: "Replaced this page's theme" };

/** The pages a pick at the screen took back to it (`pagesReleased`): "Page 8 follows MyDefault again." */
export const releasedText = (pages: readonly string[], screen: string): string =>
  pages.length === 0 ? "" : ` ${listText(pages)} ${pages.length === 1 ? "follows" : "follow"} ${screen} again.`;

/** The toast after a theme is applied (SPEC §5.4); `released`: the pages a pick at the screen took back to it. */
export function appliedToast(name: string, level: ThemeLevel, outcome: AppliedOutcome, screen: string, released: readonly string[] = []): ToastText {
  const { replaced, background, kept, widgets } = outcome;
  const parts =
    level === "page"
      ? `${replaced ? `${REPLACED.page}.` : "Widget style changed."} ${pageParts(screen)}`
      : replaced
        ? `${REPLACED[level]}${background ? ", background included." : ". Background kept."}`
        : background
          ? "Colors, widget style, corners and background changed."
          : "Colors, widget style and corners changed. Background kept.";
  const keptText = kept > 0 ? ` ${kept} fine-tune ${kept === 1 ? "change" : "changes"} kept.` : "";
  const widgetText = widgets > 0 ? ` ${widgets} ${widgets === 1 ? "widget keeps its" : "widgets keep their"} own style.` : "";
  return { title: `Applied ${name}.`, sub: `${parts}${keptText}${widgetText}${level === "page" ? "" : releasedText(released, screen)}` };
}

/** The toast after a theme is applied to several screens at once (the current one and at least one more). */
export const appliedToScreensToast = (name: string, screens: number, keepBackground: boolean): ToastText => ({
  title: `${name} applied to ${screens} screens.`,
  sub: keepBackground ? "Backgrounds kept." : "Backgrounds included.",
});

export const paletteToast = (name: string): ToastText => ({ title: `Colors changed to ${name}.`, sub: "Widget style, corners, background and the rest of the fine-tune kept." });

/** A Look picked in the gallery: the level keeps its own values (a page's palette, corners and background are its screen's). */
export const lookToast = (name: string, level: ThemeLevel, background: boolean, screen: string, released: readonly string[] = []): ToastText => ({
  title: `Theme changed to ${name}.`,
  sub:
    level === "page"
      ? `Your fine-tune changes kept. ${pageParts(screen)}`
      : `Your colors, corners and fine-tune changes kept.${background ? " Background changed." : ""}${releasedText(released, screen)}`,
});

export const resetToast = (name: string, level: ThemeLevel, levelName: string, screen: string): ToastText => ({
  title: `Reset to ${name}.`,
  sub: level === "page" ? `Everything on ${levelName} now matches the theme. ${pageParts(screen)}` : `Everything on ${levelName} now matches the theme, including its background.`,
});

/** Saved a theme, or a palette: the sub-line says where its picker lists it. */
export const savedToast = (name: string, kind: "theme" | "palette"): ToastText => ({
  title: `Saved "${name}".`,
  sub: kind === "palette" ? "It's at the top of the picker under Yours." : "It's in Switch theme under saved themes.",
});

/** What the user can do about a theme or pack whose copies wait (a change to it was cut short). */
export const waitingWay = (id: string): string => (id.startsWith("theme.") ? "Put one back or remove them on the Marketplace page, under Installed." : "Import it again to use it, which deletes them.");

/** A save refused while the level's colours come from a theme that can't be read (`coloursUnknown`), or whose copies wait (`waiting`, its id). */
export const unknownColoursToast = (waiting?: string): ToastText => ({
  title: "Not saved.",
  sub: waiting
    ? `A change to the theme this screen wears was cut short, so its colors aren't known. Its copies were kept. ${waitingWay(waiting)}`
    : "The theme this screen wears can't be read right now, so its colors aren't known. Try again once it's back.",
});

/** A saved palette's "used by" line: "Used by Desk look and MyDefault", or "Not in use". */
export const paletteUsedBy = (names: readonly string[]): string => (names.length === 0 ? "Not in use" : `Used by ${listText(names)}`);

/** The Palette picker's footer count: "6 built-in · 2 yours". */
export const paletteCounts = (builtin: number, yours: number): string => `${builtin} built-in · ${yours} yours`;

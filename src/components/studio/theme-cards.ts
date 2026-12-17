import { withBackground, type PageBackground } from "@/lib/appearance";
import type { GeneralFont } from "@/lib/general";
import type { InheritLevel, InheritState } from "@/lib/inheritance";
import type { DashboardConfig, MonitorProfile, ProfilePage } from "@/lib/layout";
import { coloursUnknown, resolveTheme, type ThemeTokens } from "@/lib/theme";
import { followedSnapshot } from "@/lib/theme-derived-colours";
import { SECTION_KEYS, sectionOfKey, sectionsWithValues, withoutOwnCard, withThemeValues, type SectionId } from "@/lib/theme-model";
import type { ModuleSettings } from "@/modules/types";
import { resetInheritance } from "./inheritance-actions";
import { dropKeys } from "./settings-model";
import { withLock, withPageFollow, withScopeValues, type ThemeScope } from "./theme-editor-model";

/**
 * Theme's fine-tune sections as data (handoff SPEC §4.3.2): the eight sections in their order, the stores each
 * one writes (widget-style sections, and the page font), its chip at a scope, and the edits (Reset, Change here,
 * the lock, the screen's writes of the theme parts). Pure config → config.
 */

/** The level Theme edits, with the ids that find it. */
export type ThemeAt = { level: "screen"; profileId: string } | { level: "page"; profileId: string; pageId: string };

export type ThemeCardId = "colors" | "type" | "spacing" | "surface" | "format" | "thresholds" | "motion" | "css";

/** The screen's data (no page level): the theme's palette, corners and background, and the page font. */
export type TwoLevel = "tokens" | "radius" | "font" | "background";

export interface ThemeCard {
  id: ThemeCardId;
  title: string;
  /** The widget-style sections it covers (its chip, lock, Reset and exceptions). */
  sections: readonly SectionId[];
  /** The page font (Text): the one screen datum that is fine-tune, not a theme part. */
  data?: "font";
  /** A lock toggle in its header at Screen scope. */
  lockable: boolean;
}

/**
 * The sections, in order. Colors holds the widget colors (the palette's tokens are a theme part, shown under its
 * More); Text the page font and the widget type; Shape & spacing the widget spacing (the corners are a theme part).
 * Surface & border also covers the skin section (its stroke, graph and meter rows): the skin is a theme part, and
 * locks with the surface. The background is a theme part, not a section.
 */
export const THEME_CARDS: readonly ThemeCard[] = [
  { id: "colors", title: "Colors", sections: ["colors", "palette"], lockable: true },
  { id: "type", title: "Text", sections: ["type"], data: "font", lockable: true },
  { id: "spacing", title: "Shape & spacing", sections: ["spacing"], lockable: true },
  { id: "surface", title: "Surface & border", sections: ["surface", "skin", "border"], lockable: true },
  { id: "format", title: "Units & format", sections: ["format"], lockable: true },
  { id: "thresholds", title: "Thresholds", sections: ["thresholds"], lockable: true },
  { id: "motion", title: "Motion", sections: ["motion"], lockable: true },
  { id: "css", title: "Custom CSS", sections: ["css"], lockable: false },
];

export const themeCard = (id: ThemeCardId): ThemeCard => THEME_CARDS.find((c) => c.id === id)!;

/** The card a widget-style section is edited in. */
export const cardOfSection = (sec: SectionId): ThemeCard => THEME_CARDS.find((c) => c.sections.includes(sec))!;

/** Theme's scope as the old `ThemeScope` (the widget-style writers take it). */
export const scopeOfAt = (at: ThemeAt): ThemeScope => (at.level === "screen" ? { kind: "profile" } : { kind: "page", pageId: at.pageId });

/** Theme's scope from a link's `ThemeScope` and screen. */
export const atOfScope = (scope: ThemeScope, profileId: string): ThemeAt =>
  scope.kind === "page" ? { level: "page", profileId, pageId: scope.pageId } : { level: "screen", profileId };

const profileOf = (config: DashboardConfig, id: string): MonitorProfile | undefined => config.profiles.find((p) => p.id === id);

const pageIn = (profile: MonitorProfile | undefined, id: string): ProfilePage | undefined => profile?.pages.find((pg) => pg.id === id);

const valuesSet = (values: ModuleSettings | undefined, sec: SectionId): boolean => SECTION_KEYS[sec].some((key) => values?.[key] !== undefined);

/** Whether a screen holds its own value of a screen datum (else the built-in one shows). */
export function dataSet(data: TwoLevel, profile: MonitorProfile): boolean {
  switch (data) {
    case "tokens":
      return profile.theme !== undefined;
    case "radius":
      return profile.radius !== undefined;
    case "font":
      return profile.font !== undefined;
    case "background":
      return profile.background !== undefined;
  }
}

/** Whether a level sets anything of a card: a screen holds a value of it, a page changes a section of it. */
export function cardSet(config: DashboardConfig, at: ThemeAt, card: ThemeCard): boolean {
  const profile = profileOf(config, at.profileId);
  if (!profile) return false;
  if (at.level === "screen")
    return (
      card.sections.some((sec) => valuesSet(profile.widgetTheme?.values, sec)) || (card.data !== undefined && dataSet(card.data, profile))
    );
  const page = pageIn(profile, at.pageId);
  return card.sections.some((sec) => page?.widgetTheme?.follow?.[sec] === false);
}

/** Whether a screen locks a card (every section of it; a card without sections has no lock). */
export function cardLocked(config: DashboardConfig, profileId: string, card: ThemeCard): boolean {
  const locks = profileOf(config, profileId)?.widgetTheme?.locks;
  return card.sections.length > 0 && card.sections.every((sec) => locks?.[sec] === true);
}

/** How many sections a level sets (a screen's "N own"). */
export const ownCount = (config: DashboardConfig, at: ThemeAt): number => THEME_CARDS.filter((card) => cardSet(config, at, card)).length;

export interface CardInherit {
  state: InheritState;
  from?: InheritLevel;
  fromName?: string;
  /** Locked, but the page keeps its own values for the card (they return on unlock). */
  keptOverride: boolean;
}

/**
 * A card's chip at a scope (SPEC §7.2): a screen (the top level) `base` when it holds a value of the card, else
 * `builtin`; a page `custom` (from Screen), or `locked` by the screen.
 */
export function cardInherit(config: DashboardConfig, at: ThemeAt, card: ThemeCard): CardInherit {
  const set = cardSet(config, at, card);
  if (at.level === "screen") return { state: set ? "base" : "builtin", keptOverride: false };
  const locked = cardLocked(config, at.profileId, card);
  return {
    state: locked ? "locked" : set ? "custom" : "inherited",
    from: "screen",
    fromName: profileOf(config, at.profileId)?.name,
    keptOverride: locked && set,
  };
}

// -- edits ------------------------------------------------------------------------

/** The config with one screen changed. */
const withProfile = (config: DashboardConfig, profileId: string, fn: (p: MonitorProfile) => MonitorProfile): DashboardConfig => ({
  ...config,
  profiles: config.profiles.map((p) => (p.id === profileId ? fn(p) : p)),
});

/** The profile without a key (absent, not undefined). */
const without = (p: MonitorProfile, key: keyof MonitorProfile): MonitorProfile =>
  Object.fromEntries(Object.entries(p).filter(([k]) => k !== key)) as unknown as MonitorProfile;

const DATA_KEY: Readonly<Record<TwoLevel, keyof MonitorProfile>> = { tokens: "theme", radius: "radius", font: "font", background: "background" };

/**
 * Reset: a screen back to the built-in values (its values for the card dropped), a page following its screen again
 * (its values stay stored, they return on Change here).
 */
export function resetCard(config: DashboardConfig, at: ThemeAt, card: ThemeCard): DashboardConfig {
  const sections = card.sections.reduce((c, sec) => resetInheritance(c, sec, at), config);
  const data = card.data;
  return data && at.level === "screen" ? withProfile(sections, at.profileId, (p) => without(p, DATA_KEY[data])) : sections;
}

/** Change here: a page stops following its unlocked sections; a screen (the top level) has nothing to take. */
export function customiseCard(config: DashboardConfig, at: ThemeAt, card: ThemeCard): DashboardConfig {
  if (at.level === "screen") return config;
  const locks = profileOf(config, at.profileId)?.widgetTheme?.locks;
  return card.sections.filter((sec) => locks?.[sec] !== true).reduce((c, sec) => withPageFollow(c, at.profileId, at.pageId, sec, false), config);
}

/** Lock or unlock a card on a screen; the pages' and widgets' own values stay stored either way. */
export const withCardLock = (config: DashboardConfig, profileId: string, card: ThemeCard, on: boolean): DashboardConfig =>
  card.sections.reduce((c, sec) => withLock(c, profileId, sec, on), config);

/** The sections some keys are in, once each. */
const sectionsOf = (keys: readonly string[]): SectionId[] => [...new Set(keys.flatMap((key) => sectionOfKey(key) ?? []))];

/** Edit a level's widget-style values. */
export const withValuesAt = (config: DashboardConfig, at: ThemeAt, fn: (values: ModuleSettings) => ModuleSettings): DashboardConfig =>
  withScopeValues(config, at.profileId, scopeOfAt(at), (values) => {
    const next = fn(values);
    // The level's own Look's card is the Look's (L44): picking it stores none.
    return next.surface !== values.surface ? withoutOwnCard(next) : next;
  });

/**
 * A knob's Reset at a level: its keys cleared; on a page, each section they are in follows the screen again once the
 * page holds no value of its own there (L46), so later changes on the screen reach it.
 */
export function withKnobReset(config: DashboardConfig, at: ThemeAt, keys: readonly string[]): DashboardConfig {
  const cleared = withValuesAt(config, at, (values) => dropKeys(values, new Set(keys)) ?? {});
  if (at.level !== "page") return cleared;
  const values = profileOf(cleared, at.profileId)?.pages.find((pg) => pg.id === at.pageId)?.widgetTheme?.values;
  return sectionsOf(keys)
    .filter((sec) => SECTION_KEYS[sec].every((key) => values?.[key] === undefined))
    .reduce((c, sec) => withPageFollow(c, at.profileId, at.pageId, sec, true), cleared);
}

/**
 * Style values written at a level (a skin and its surface): merged into its values. A page uses its own values only
 * in the sections it changes, so it changes the ones the values are in, as applying a theme to a page does; a section
 * its screen locks stays the screen's.
 */
export function withLookAt(config: DashboardConfig, at: ThemeAt, settings: ModuleSettings): DashboardConfig {
  const written = withValuesAt(config, at, (values) => ({ ...values, ...settings }));
  if (at.level !== "page") return written;
  const locks = profileOf(written, at.profileId)?.widgetTheme?.locks;
  return sectionsWithValues(settings)
    .filter((sec) => locks?.[sec] !== true)
    .reduce((c, sec) => withPageFollow(c, at.profileId, at.pageId, sec, false), written);
}

/**
 * A Variant pick at a level (the Variant knob): the variants' keys it does not set cleared (all of them for the theme's
 * own, as Reset does) and its values written. A variant is a part of the Look, like the palette's accent (`withTokens`),
 * so the level's snapshot takes the same values: the next Look picked replaces them rather than keeping them as the
 * level's own, and a value changed since stays the level's. One config, so one undo step.
 */
export function withVariantAt(config: DashboardConfig, at: ThemeAt, keys: readonly string[], values: ModuleSettings): DashboardConfig {
  const stale = keys.filter((key) => !(key in values));
  const cleared = stale.length > 0 ? withKnobReset(config, at, stale) : config;
  const written = Object.keys(values).length > 0 ? withLookAt(cleared, at, values) : cleared;
  const recorded = <T extends Pick<ProfilePage, "appliedTheme">>(holder: T): T =>
    holder.appliedTheme ? { ...holder, appliedTheme: { ...holder.appliedTheme, values: { ...dropKeys(holder.appliedTheme.values, new Set(keys)), ...values } } } : holder;
  return withProfile(written, at.profileId, (p) =>
    at.level === "screen" ? recorded(p) : { ...p, pages: p.pages.map((pg) => (pg.id === at.pageId ? recorded(pg) : pg)) }
  );
}

/**
 * An accent written at a level (the Accent knob, the Accent row) with the colours a Look variant derived from the old one
 * (`derived`: `rederived` from the values as they were, `was`) derived again from it, in the level's snapshot too where it holds
 * them, so the text follows the accent and the next Look picked still takes them back. `write` writes the values (the knob's
 * `withLookAt`, the row's plain write). One config, so one undo step.
 */
export function withAccentAt(config: DashboardConfig, at: ThemeAt, patch: ModuleSettings, was: ModuleSettings, derived?: Record<string, string>, write: typeof withLookAt = withLookAt): DashboardConfig {
  const written = write(config, at, derived ? { ...patch, ...derived } : patch);
  if (!derived) return written;
  const followed = <T extends Pick<ProfilePage, "appliedTheme">>(holder: T): T => (holder.appliedTheme ? { ...holder, appliedTheme: followedSnapshot(holder.appliedTheme, was, derived) } : holder);
  return withProfile(written, at.profileId, (p) => (at.level === "screen" ? followed(p) : { ...p, pages: p.pages.map((pg) => (pg.id === at.pageId ? followed(pg) : pg)) }));
}

type TwoLevelAt = Exclude<ThemeAt, { level: "page" }>;

/** One color token: the screen's own set (starting from what it shows; nothing while that isn't known). */
export function withToken(config: DashboardConfig, at: TwoLevelAt, key: keyof ThemeTokens, value: string): DashboardConfig {
  if (coloursUnknown(profileOf(config, at.profileId))) return config;
  return withProfile(config, at.profileId, (p) => ({ ...p, theme: { ...resolveTheme(p).tokens, [key]: value } }));
}

/** The colors drawn in the accent unless set apart: a palette's accent takes them along where they were the old one. */
const ACCENT_FOLLOWERS = ["glowColor", "numGlowColor", "borderColor"] as const;

/**
 * A palette from the Palette picker: every color token, and its accent (when it has one) as the screen's, with the
 * glow, number glow and border colors that were the old accent. The accent is part of the palette, a theme part, so
 * the snapshot of the theme applied here takes it too: the next theme picked replaces it rather than keeping it as a
 * fine-tune change of the screen's own. `derive` gives the colours a Look variant derived from the old accent worked out from
 * the new one (`derivedFor`, use-variant-looks.ts): they go along with it, as the Accent knob takes them.
 */
export function withTokens(config: DashboardConfig, at: TwoLevelAt, tokens: ThemeTokens, accent?: string, derive?: (values: ModuleSettings, to: string) => Record<string, string> | undefined): DashboardConfig {
  return withProfile(config, at.profileId, (p) => {
    const values = p.widgetTheme?.values ?? {};
    const old = values.accent;
    if (accent === undefined || accent === old) return { ...p, theme: { ...tokens } };
    const was = (v: unknown) => typeof v === "string" && typeof old === "string" && old !== "" && v.toLowerCase() === old.toLowerCase();
    const written = { accent, ...Object.fromEntries(ACCENT_FOLLOWERS.filter((k) => was(values[k])).map((k) => [k, accent])), ...derive?.(values, accent) };
    const applied = p.appliedTheme ? { appliedTheme: { ...p.appliedTheme, values: { ...p.appliedTheme.values, ...written } } } : {};
    return { ...p, theme: { ...tokens }, widgetTheme: withThemeValues(p.widgetTheme, { ...values, ...written }), ...applied };
  });
}

/** The corner radius (rem) of a screen. */
export function withThemeRadius(config: DashboardConfig, at: TwoLevelAt, radius: number): DashboardConfig {
  return withProfile(config, at.profileId, (p) => ({ ...p, radius }));
}

/**
 * The one Corners control (L48): the same px in both stores, the widget knob `radius` (px) and the screen's `radius` (rem),
 * so neither is left behind; what is read back is the screen's, so a config saved before the fold shows as it was.
 */
export const withCorners = (config: DashboardConfig, at: TwoLevelAt, px: number): DashboardConfig =>
  withThemeRadius(withLookAt(config, at, { radius: String(px) }), at, px / 16);

/** Corners' Reset: the widget knob cleared and the screen back to its theme's corners (the built-in ones when no theme names them). */
export function resetCorners(config: DashboardConfig, at: TwoLevelAt, radius: number | undefined): DashboardConfig {
  const cleared = withValuesAt(config, at, (values) => dropKeys(values, new Set(["radius"])) ?? {});
  return radius === undefined ? withProfile(cleared, at.profileId, (p) => without(p, "radius")) : withThemeRadius(cleared, at, radius);
}

/** The page font (SPEC §11.1, PLAN decision 10): a screen writes its own `profile.font`. */
export function withPageFont(config: DashboardConfig, at: TwoLevelAt, font: GeneralFont): DashboardConfig {
  return withProfile(config, at.profileId, (p) => ({ ...p, font }));
}

/** The page background of a screen. */
export const withBackgroundAt = (config: DashboardConfig, at: TwoLevelAt, bg: PageBackground | undefined): DashboardConfig =>
  withBackground(config, { kind: "profile", profileId: at.profileId }, bg);

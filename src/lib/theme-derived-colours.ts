import type { ModuleSettings } from "@/modules/types";
import type { AppliedTheme } from "./applied-theme";
import type { DashboardConfig, MonitorProfile, ProfilePage } from "./layout";

/**
 * The colours a Look variant derives from its accent (Cyberspec's text and secondary text, `VariantDerive`) follow the level's
 * accent. The Variant knob writes them as colours, so an accent picked over a variant since (or a Look switch that left a variant
 * behind, before the Variant knob recorded it) kept them in the old accent's hue: a screen with a green accent drew its rail's icons,
 * its text and its secondary text in Crimson's pink. A level whose values show a variant's derived colours from another accent than
 * its own gets them derived again from its own, in its snapshot too where it holds them, so the next Look picked still takes them
 * back. A colour changed since stays the level's. Pure: `derive` is `rederived` over the Looks' variants (`@/looks/look`).
 */

/** A level's values' derived colours worked out from `to` (from `from`, unset: each variant's own accent), else none. */
export type Derive = (values: ModuleSettings, to: string, from?: string) => Record<string, string> | undefined;

/** The colours a variant may derive: its colours (`VARIANT_COLOURS`, look.ts) but the accent. */
export const DERIVED_KEYS: readonly string[] = ["textColor", "mutedColor", "ok", "warn", "crit", "borderColor", "glowColor", "numGlowColor"];

const ownAccent = (values: ModuleSettings | undefined): string | undefined => (typeof values?.accent === "string" && values.accent !== "" ? values.accent : undefined);

/** Whether a level's values may hold a variant's derived colours: an accent of its own and a colour a variant derives. */
export const mayHoldDerived = (values: ModuleSettings | undefined): boolean => ownAccent(values) !== undefined && DERIVED_KEYS.some((k) => typeof values?.[k] === "string");

/** A snapshot whose values held the colours as they were (`was`) holding them as they are now (`now`); the same snapshot when it held none. */
export function followedSnapshot(applied: AppliedTheme, was: ModuleSettings, now: Record<string, string>): AppliedTheme {
  const keys = Object.keys(now).filter((k) => applied.values[k] !== undefined && applied.values[k] === was[k]);
  return keys.length === 0 ? applied : { ...applied, values: { ...applied.values, ...Object.fromEntries(keys.map((k) => [k, now[k]])) } };
}

/**
 * A snapshot whose write into widget `zoneId` held its colours as they were (`was`) holding them as they are now (`now`), so the
 * next Look picked still takes them back; the same snapshot when its write held none of them.
 */
export function followedZoneSnapshot(applied: AppliedTheme, zoneId: string, was: ModuleSettings, now: Record<string, string>): AppliedTheme {
  const write = applied.zones?.[zoneId];
  const keys = write ? Object.keys(now).filter((k) => write.now[k] !== undefined && write.now[k] === was[k]) : [];
  if (!write || keys.length === 0) return applied;
  return { ...applied, zones: { ...applied.zones, [zoneId]: { ...write, now: { ...write.now, ...Object.fromEntries(keys.map((k) => [k, now[k]])) } } } };
}

/** A level (a screen or a page) with its derived colours from its own accent; the same level when it needs none. */
function levelWith<T extends Pick<MonitorProfile, "widgetTheme" | "appliedTheme"> | Pick<ProfilePage, "widgetTheme" | "appliedTheme">>(level: T, derive: Derive): T {
  const values = level.widgetTheme?.values;
  const accent = ownAccent(values);
  if (!values || !accent || !mayHoldDerived(values)) return level;
  const now = derive(values, accent);
  if (!now) return level;
  return { ...level, widgetTheme: { ...level.widgetTheme, values: { ...values, ...now } }, ...(level.appliedTheme ? { appliedTheme: followedSnapshot(level.appliedTheme, values, now) } : null) };
}

/** The config with every screen's and page's derived colours from its own accent (see the module comment); the same config when none needs it. */
export function withDerivedColours(config: DashboardConfig, derive: Derive): DashboardConfig {
  const profiles = config.profiles.map((p) => {
    const screen = levelWith(p, derive);
    const pages = p.pages.map((pg) => levelWith(pg, derive));
    const samePages = pages.every((pg, i) => pg === p.pages[i]);
    return screen === p && samePages ? p : { ...screen, pages: samePages ? p.pages : pages };
  });
  return profiles.every((p, i) => p === config.profiles[i]) ? config : { ...config, profiles };
}

/** Whether any screen or page may hold a variant's derived colours (the Looks are loaded only then). */
export const holdsDerived = (config: DashboardConfig): boolean =>
  config.profiles.some((p) => mayHoldDerived(p.widgetTheme?.values) || p.pages.some((pg) => mayHoldDerived(pg.widgetTheme?.values)));

import { useSyncExternalStore, type CSSProperties } from "react";

/**
 * The page's chrome in light mode: the studio's chrome tokens (dark only, `settings/ui/studio.css`) on light grounds, for a system set to
 * light. The stage keeps a screen's dark ground in both, so a widget draws on what a kiosk shows it on.
 */
const LIGHT = {
  "--ui-bg-app": "#f4f4f5",
  "--ui-bg-chrome": "#ffffff",
  "--ui-bg-panel": "#ffffff",
  "--ui-bg-raised": "#f4f4f5",
  "--ui-bg-tile": "#f4f4f5",
  "--ui-bg-hover": "#ececef",
  "--ui-bg-active": "#e4e4e7",
  "--ui-bg-highlight": "#e4e4e7",
  "--ui-border-subtle": "#e4e4e7",
  "--ui-border-default": "#d4d4d8",
  "--ui-border-strong": "#d4d4d8",
  "--ui-border-menu": "#d4d4d8",
  "--ui-border-control": "#8e8e98",
  "--ui-border-edge": "#d4d4d8",
  "--ui-border-hover": "#a1a1aa",
  "--ui-text-1": "#18181b",
  "--ui-text-2": "#3f3f46",
  "--ui-text-3": "#5b5b66",
  "--ui-text-4": "#5b5b66",
  "--ui-text-hint": "#5b5b66",
  "--ui-text-disabled": "#a1a1aa",
  "--ui-text-strong": "#27272a",
  "--ui-accent": "#2563eb",
  "--ui-accent-text": "#1d4ed8",
  "--ui-accent-soft": "rgb(37 99 235 / 0.12)",
  "--ui-inverse-bg": "#18181b",
  "--ui-inverse-fg": "#fafafa",
  "--ui-ok": "#16a34a",
  "--ui-warn": "#d97706",
  "--ui-danger": "#dc2626",
  "--ui-text-danger": "#b91c1c",
  "--ui-text-warn": "#b45309",
  "--ui-text-ok": "#15803d",
  colorScheme: "light",
} as CSSProperties;

const DARK: CSSProperties = { colorScheme: "dark" };

const QUERY = "(prefers-color-scheme: light)";
const subscribe = (fn: () => void) => {
  const q = window.matchMedia(QUERY);
  q.addEventListener("change", fn);
  return () => q.removeEventListener("change", fn);
};

/** The chrome's tokens for the system's colour scheme, as the page root's style. */
export function useChromeScheme(): CSSProperties {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches) ? LIGHT : DARK;
}

import { useEffect, useState } from "react";
import { fetchConfig } from "@/lib/dashboard-server";
import { defaultConfig, hasStoredConfig, loadConfig, resolveProfile, type DashboardConfig } from "@/lib/layout";
import { panelOf, type Panel } from "@/qa/engine";

/** One of the user's screens as a Panel the page can check on. */
export interface UserScreen {
  id: string;
  name: string;
  panel: Panel;
}

export interface UserScreens {
  screens: UserScreen[];
  /** The screen the app shows on this display (its pinned one, else the closest in size); none on a fresh install. */
  active?: UserScreen;
}

/**
 * The user's screens, from the config the server holds (else this browser's own copy), and the active one as the kiosk picks it
 * (`resolveProfile`). A server with no config and a browser with no copy: none, and the page checks on `DEFAULT_PANEL`.
 */
export async function readUserScreens(): Promise<UserScreens> {
  const saved = await fetchConfig().catch(() => null);
  const config: DashboardConfig | undefined = saved?.profiles?.length ? { ...defaultConfig(), ...saved } : hasStoredConfig() ? loadConfig() : undefined;
  if (!config?.profiles.length) return { screens: [] };
  const screens = config.profiles.map((p) => ({ id: p.id, name: p.name, panel: panelOf(p) }));
  const active = resolveProfile(config, window.screen.width, window.screen.height);
  return { screens, active: screens.find((s) => s.id === active.id) };
}

/** The user's screens once read; undefined while reading. */
export function useUserScreens(): UserScreens | undefined {
  const [screens, setScreens] = useState<UserScreens>();
  useEffect(() => {
    let live = true;
    void readUserScreens().then((s) => live && setScreens(s));
    return () => {
      live = false;
    };
  }, []);
  return screens;
}

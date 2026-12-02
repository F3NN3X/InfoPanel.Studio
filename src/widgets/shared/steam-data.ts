// Where a Steam widget reads from: the dashboard server's own Steam readings (`steam.`, ips-server steam/) first, the InfoPanel
// SteamAPI plugin's (`plugins.InfoPanel.SteamAPI.`) after, so a setup with the plugin keeps working. The server keeps the
// plugin's entry names (`SteamAPI-Profile.player-name`), so one entry reads either way. Key by key: a reading the server leaves
// out (a private friends list, Steam not connected) falls back to the plugin's.
import type { Data } from "../core/types";
import { get } from "../core/data";

/** Studio's own Steam readings. */
export const STEAM = "steam.";
/** The InfoPanel SteamAPI plugin's. */
export const STEAM_PLUGIN = "plugins.InfoPanel.SteamAPI.";
/** What a widget that reads Steam streams: both namespaces. */
export const STEAM_READS = [STEAM, STEAM_PLUGIN];

/** The key `entry` (`SteamAPI-Session.current-game`) is read from: the server's when it has it, else the plugin's. */
export const steamKey = (d: Data | undefined, entry: string): string => (d?.[STEAM + entry] != null ? STEAM + entry : STEAM_PLUGIN + entry);

/** The value of `entry`, from the server's readings or the plugin's. */
export const steamGet = (d: Data | undefined, entry: string): string => get(d, steamKey(d, entry));

/** A reader of one of the plugin's containers (`Session`): `of("current-game")`. */
export const steamOf =
  (d: Data | undefined, container: "Profile" | "Session" | "Library" | "Achievements" | "Social" | "News") =>
  (id: string): string =>
    steamGet(d, `SteamAPI-${container}.${id}`);

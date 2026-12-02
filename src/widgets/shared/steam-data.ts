// Where a Steam widget reads from: the dashboard server's own Steam readings (`steam.`, ips-server steam/) while they are live,
// the InfoPanel SteamAPI plugin's (`plugins.InfoPanel.SteamAPI.`) otherwise, so a setup with the plugin keeps working. The server
// keeps the plugin's entry names (`SteamAPI-Profile.player-name`), so one entry reads either way. One source for all of a
// widget's keys, never key by key: a reading the server leaves out (a private friends list, achievements being read again for
// another game) shows nothing rather than the plugin's figure beside the server's.
import type { Data } from "../core/types";
import { get } from "../core/data";

/** Studio's own Steam readings. */
export const STEAM = "steam.";
/** The InfoPanel SteamAPI plugin's. */
export const STEAM_PLUGIN = "plugins.InfoPanel.SteamAPI.";
/** What a widget that reads Steam streams: both namespaces. */
export const STEAM_READS = [STEAM, STEAM_PLUGIN];
/** The server's state of its readings: `ok`, `waiting`, `limited` (backing off, the readings held), `error`, `paused`. */
export const STEAM_STATUS = `${STEAM}status`;

/** Whether the server's readings are the ones to show: it publishes them, and not after a refused key or while paused. */
export const steamLive = (d: Data | undefined): boolean => {
  const status = get(d, STEAM_STATUS);
  return status !== "" && status !== "error" && status !== "paused";
};

/** The prefix a widget reads its Steam keys under: the server's while live, else the plugin's. */
export const steamSource = (d: Data | undefined): string => (steamLive(d) ? STEAM : STEAM_PLUGIN);

/** The key `entry` (`SteamAPI-Session.current-game`) is read from. */
export const steamKey = (d: Data | undefined, entry: string): string => steamSource(d) + entry;

/** The value of `entry`, from the server's readings or the plugin's. */
export const steamGet = (d: Data | undefined, entry: string): string => get(d, steamKey(d, entry));

/** A reader of one of the plugin's containers (`Session`): `of("current-game")`. */
export const steamOf =
  (d: Data | undefined, container: "Profile" | "Session" | "Library" | "Achievements" | "Social" | "News") =>
  (id: string): string =>
    steamGet(d, `SteamAPI-${container}.${id}`);

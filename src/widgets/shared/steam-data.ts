// Where a Steam widget reads from: the dashboard server's own Steam readings (`steam.`, ips-server steam/) while it holds some,
// the InfoPanel SteamAPI plugin's (`plugins.InfoPanel.SteamAPI.`) otherwise, so a setup with the plugin keeps working. The server
// keeps the plugin's entry names (`SteamAPI-Profile.player-name`), so one entry reads either way. One source for all of a
// widget's keys, never key by key: a reading the server leaves out (a private friends list, achievements being read again for
// another game) shows nothing rather than the plugin's figure beside the server's. What decides is whether the server holds a
// profile, not its latest status: one odd answer (`steam.status` error, limited) keeps what is shown; a refused key, a pause or
// no answer yet holds none, and the plugin's show.
import type { Data } from "../core/types";
import { get } from "../core/data";

/** Studio's own Steam readings. */
export const STEAM = "steam.";
/** The InfoPanel SteamAPI plugin's. */
export const STEAM_PLUGIN = "plugins.InfoPanel.SteamAPI.";
/** What a widget that reads Steam streams: both namespaces. */
export const STEAM_READS = [STEAM, STEAM_PLUGIN];
/** The reading the server publishes while it holds a profile, and only then: a widget's key list names it to know the source. */
export const STEAM_HELD = `${STEAM}SteamAPI-Profile.player-name`;

/** Whether the server's readings are the ones to show: it holds a profile. */
export const steamLive = (d: Data | undefined): boolean => get(d, STEAM_HELD) !== "";

/** The prefix a widget reads its Steam keys under: the server's while it holds readings, else the plugin's. */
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

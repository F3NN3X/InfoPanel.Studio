import { describe, expect, it } from "vitest";
import { achievementsIsland, steamNewsIsland } from "@/widgets/island/gaming";
import { STEAM, STEAM_HELD, STEAM_PLUGIN, steamGet, steamKey, steamOf, steamSource } from "@/widgets/shared/steam-data";

describe("the Steam resolver", () => {
  it("reads every key from the server's readings while it holds a profile, else every key from the plugin's", () => {
    const d = {
      [STEAM_HELD]: "Native",
      [`${STEAM_PLUGIN}SteamAPI-Profile.player-name`]: "Plugin",
      [`${STEAM_PLUGIN}SteamAPI-Social.friends-online`]: "3",
    };
    expect(steamGet(d, "SteamAPI-Profile.player-name")).toBe("Native");
    // never key by key: a group the server leaves out (a private friends list) is not filled with the plugin's figure
    expect(steamOf(d, "Social")("friends-online")).toBe("");
    expect(steamKey(d, "SteamAPI-Social.friends-online")).toBe(`${STEAM}SteamAPI-Social.friends-online`);
    // one odd answer (an error, a backoff) keeps what the server holds on screen
    for (const status of ["error", "limited", "waiting"]) expect(steamSource({ ...d, [`${STEAM}status`]: status }), status).toBe(STEAM);
    expect(steamGet(undefined, "SteamAPI-Profile.player-name")).toBe("");
  });

  it("reads the plugin's while the server holds nothing: no answer yet, backing off from the start, a refused key, a pause", () => {
    const plugin = { [`${STEAM_PLUGIN}SteamAPI-Profile.player-name`]: "Plugin", [`${STEAM_PLUGIN}SteamAPI-Social.friends-online`]: "3" };
    for (const status of [undefined, "waiting", "limited", "error", "paused"]) {
      const d = status ? { ...plugin, [`${STEAM}status`]: status } : plugin;
      expect(steamGet(d, "SteamAPI-Profile.player-name"), String(status)).toBe("Plugin");
      expect(steamOf(d, "Social")("friends-online")).toBe("3");
    }
  });

  it("shows no plugin achievements while the server reads the new game's", () => {
    const d = { [STEAM_HELD]: "Native", [`${STEAM}SteamAPI-Session.current-game`]: "Dota 2", [`${STEAM_PLUGIN}SteamAPI-Achievements.latest-achievement`]: "Old" };
    expect(steamOf(d, "Achievements")("latest-achievement")).toBe("");
  });

  it("feeds the island's achievement and news notices from either source", () => {
    const ach = (prefix: string, name: string) => ({ ...(prefix === STEAM ? { [STEAM_HELD]: "Native" } : {}), [`${prefix}SteamAPI-Achievements.latest-achievement`]: name, [`${prefix}SteamAPI-Session.current-game`]: "Dota 2" });
    const notice = achievementsIsland.derive(ach(STEAM, "First Win"), ach(STEAM, "Ten Wins"), {});
    expect(notice.notices?.[0]).toMatchObject({ title: "Achievement unlocked", body: "Ten Wins · Dota 2" });
    expect(achievementsIsland.derive(ach(STEAM_PLUGIN, "A"), ach(STEAM_PLUGIN, "B"), {}).notices?.[0]?.body).toBe("B · Dota 2");
    expect(achievementsIsland.reads).toEqual(expect.arrayContaining([`${STEAM}SteamAPI-Achievements.`, `${STEAM_PLUGIN}SteamAPI-Achievements.`]));
    const news = (rows: string) => ({ [STEAM_HELD]: "Native", [`${STEAM}SteamAPI-News.library-news`]: rows });
    expect(steamNewsIsland.derive(news("Dota 2, Old, Oct 01"), news("Dota 2, New, post, Oct 10\nDota 2, Old, Oct 01"), {}).notices?.[0]).toMatchObject({ title: "Dota 2", body: "New, post" });
  });
});

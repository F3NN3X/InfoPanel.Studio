import { describe, expect, it } from "vitest";
import { achievementsIsland, steamNewsIsland } from "@/widgets/island/gaming";
import { STEAM, STEAM_PLUGIN, STEAM_STATUS, steamGet, steamKey, steamOf, steamSource } from "@/widgets/shared/steam-data";

describe("the Steam resolver", () => {
  it("reads every key from the server's readings while they are live, else every key from the plugin's", () => {
    const d = {
      [STEAM_STATUS]: "ok",
      [`${STEAM}SteamAPI-Profile.player-name`]: "Native",
      [`${STEAM_PLUGIN}SteamAPI-Profile.player-name`]: "Plugin",
      [`${STEAM_PLUGIN}SteamAPI-Social.friends-online`]: "3",
    };
    expect(steamGet(d, "SteamAPI-Profile.player-name")).toBe("Native");
    // never key by key: a group the server leaves out (a private friends list) is not filled with the plugin's figure
    expect(steamOf(d, "Social")("friends-online")).toBe("");
    expect(steamKey(d, "SteamAPI-Social.friends-online")).toBe(`${STEAM}SteamAPI-Social.friends-online`);
    // waiting for the first answer, or backing off with the readings held, is live too
    for (const status of ["waiting", "limited"]) expect(steamSource({ ...d, [STEAM_STATUS]: status })).toBe(STEAM);
    // no server readings, a refused key or nothing placed that reads Steam: the plugin's, all of them
    for (const status of [undefined, "error", "paused"]) {
      const other = { ...d, [STEAM_STATUS]: status ?? "" };
      expect(steamGet(other, "SteamAPI-Profile.player-name"), String(status)).toBe("Plugin");
      expect(steamOf(other, "Social")("friends-online")).toBe("3");
    }
    expect(steamGet(undefined, "SteamAPI-Profile.player-name")).toBe("");
  });

  it("shows no plugin achievements while the server reads the new game's", () => {
    const d = { [STEAM_STATUS]: "ok", [`${STEAM}SteamAPI-Session.current-game`]: "Dota 2", [`${STEAM_PLUGIN}SteamAPI-Achievements.latest-achievement`]: "Old" };
    expect(steamOf(d, "Achievements")("latest-achievement")).toBe("");
  });

  it("feeds the island's achievement and news notices from either source", () => {
    const ach = (prefix: string, name: string) => ({ ...(prefix === STEAM ? { [STEAM_STATUS]: "ok" } : {}), [`${prefix}SteamAPI-Achievements.latest-achievement`]: name, [`${prefix}SteamAPI-Session.current-game`]: "Dota 2" });
    const notice = achievementsIsland.derive(ach(STEAM, "First Win"), ach(STEAM, "Ten Wins"), {});
    expect(notice.notices?.[0]).toMatchObject({ title: "Achievement unlocked", body: "Ten Wins · Dota 2" });
    expect(achievementsIsland.derive(ach(STEAM_PLUGIN, "A"), ach(STEAM_PLUGIN, "B"), {}).notices?.[0]?.body).toBe("B · Dota 2");
    expect(achievementsIsland.reads).toEqual(expect.arrayContaining([`${STEAM}SteamAPI-Achievements.`, `${STEAM_PLUGIN}SteamAPI-Achievements.`]));
    const news = (rows: string) => ({ [STEAM_STATUS]: "ok", [`${STEAM}SteamAPI-News.library-news`]: rows });
    expect(steamNewsIsland.derive(news("Dota 2, Old, Oct 01"), news("Dota 2, New, post, Oct 10\nDota 2, Old, Oct 01"), {}).notices?.[0]).toMatchObject({ title: "Dota 2", body: "New, post" });
  });
});

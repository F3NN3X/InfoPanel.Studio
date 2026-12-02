import { describe, expect, it } from "vitest";
import { achievementsIsland, steamNewsIsland } from "@/widgets/island/gaming";
import { STEAM, STEAM_PLUGIN, steamGet, steamKey, steamOf } from "@/widgets/shared/steam-data";

describe("the Steam resolver", () => {
  it("reads the server's steam. reading first and the plugin's when the server has none", () => {
    const d = { [`${STEAM}SteamAPI-Profile.player-name`]: "Native", [`${STEAM_PLUGIN}SteamAPI-Profile.player-name`]: "Plugin", [`${STEAM_PLUGIN}SteamAPI-Social.friends-online`]: "3" };
    expect(steamGet(d, "SteamAPI-Profile.player-name")).toBe("Native");
    // key by key: a group the server leaves out (a private friends list) still reads the plugin's
    expect(steamOf(d, "Social")("friends-online")).toBe("3");
    expect(steamKey(d, "SteamAPI-Social.friends-online")).toBe(`${STEAM_PLUGIN}SteamAPI-Social.friends-online`);
    expect(steamKey(d, "SteamAPI-Profile.player-name")).toBe(`${STEAM}SteamAPI-Profile.player-name`);
    expect(steamGet(undefined, "SteamAPI-Profile.player-name")).toBe("");
  });

  it("feeds the island's achievement and news notices from either source", () => {
    const ach = (prefix: string, name: string) => ({ [`${prefix}SteamAPI-Achievements.latest-achievement`]: name, [`${prefix}SteamAPI-Session.current-game`]: "Dota 2" });
    const notice = achievementsIsland.derive(ach(STEAM, "First Win"), ach(STEAM, "Ten Wins"), {});
    expect(notice.notices?.[0]).toMatchObject({ title: "Achievement unlocked", body: "Ten Wins · Dota 2" });
    expect(achievementsIsland.derive(ach(STEAM_PLUGIN, "A"), ach(STEAM_PLUGIN, "B"), {}).notices?.[0]?.body).toBe("B · Dota 2");
    expect(achievementsIsland.reads).toEqual(expect.arrayContaining([`${STEAM}SteamAPI-Achievements.`, `${STEAM_PLUGIN}SteamAPI-Achievements.`]));
    const news = (rows: string) => ({ [`${STEAM}SteamAPI-News.library-news`]: rows });
    expect(steamNewsIsland.derive(news("Dota 2, Old, Oct 01"), news("Dota 2, New, post, Oct 10\nDota 2, Old, Oct 01"), {}).notices?.[0]).toMatchObject({ title: "Dota 2", body: "New, post" });
  });
});

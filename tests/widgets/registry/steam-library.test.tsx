import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import SteamLibrary from "@/widgets/steam-library/SteamLibrary";
import { allocate } from "@/widgets/steam-library/layout";

const P = "steam.SteamAPI-";
const GAMES = ["Alpha, 2, 10", "Beta, 1, 5", "Gamma, 1, 4", "Delta, 1, 3"].join("\n");
const NEWS = ["Alpha, Patch 1.2 notes, Oct 10", "Beta, Summer sale starts, Oct 09"].join("\n");
const data = (games: string, news: string) => ({
  [`${P}Profile.player-name`]: "me",
  [`${P}Library.total-games`]: "12",
  [`${P}Library.total-playtime`]: "100",
  [`${P}Library.recent-playtime`]: "3",
  [`${P}Library.recent-sessions`]: "4",
  [`${P}Library.recent-games`]: games,
  [`${P}News.library-news`]: news,
});
const html = (props: Record<string, unknown>) => renderToString(createElement(SteamLibrary as never, props as never));

describe("Steam Library first paint and summary (F-026)", () => {
  it("shows no headline before the card is measured, as before (no flash)", () => {
    expect(html({ data: data(GAMES, NEWS), size: "lg" })).not.toContain("Patch 1.2 notes");
    expect(html({ data: data(GAMES, NEWS), size: "md", showNews: true })).not.toContain("Patch 1.2 notes");
  });

  it("draws no news on a card forced to its summary", () => {
    expect(html({ data: data(GAMES, NEWS), size: "lg", showNews: true, compactView: "on" })).not.toContain("Patch 1.2 notes");
  });
});

describe("Steam Library row allocation", () => {
  const old = (h: number, games: number) => Math.min(games, Math.max(1, Math.floor((h - 110) / 34)));

  it("never gives fewer game rows than the old formula, news or not", () => {
    for (const h of [150, 192, 210, 225, 250, 300, 400])
      for (const games of [1, 3, 6]) {
        for (const showNews of [undefined, true, false]) expect(allocate("md", h, showNews, games, 3).recent, `${h}/${games}/${showNews}`).toBe(old(h, games));
        expect(allocate("lg", h, undefined, games, 3).recent).toBe(old(h, games));
      }
  });

  it("keeps four game rows in a 250 px card with news On, as the old code did", () => {
    expect(allocate("md", 250, true, 6, 3)).toEqual({ recent: 4, news: 0 });
  });

  it("gives news what the games leave, bounded by the entries", () => {
    expect(allocate("lg", 110 + 200, undefined, 2, 3)).toEqual({ recent: 2, news: 2 });
    expect(allocate("lg", 110 + 130, undefined, 1, 3)).toEqual({ recent: 1, news: 1 });
    expect(allocate("lg", 110 + 130, undefined, 0, 3)).toEqual({ recent: 0, news: 2 });
  });

  it("keeps one game row in the 192-225 px band even with news on", () => {
    for (const h of [192, 200, 225]) expect(allocate("md", h, true, 5, 3).recent).toBe(old(h, 5));
  });

  it("shows no news Off, none without entries, and none when nothing is left", () => {
    expect(allocate("lg", 900, false, 1, 3).news).toBe(0);
    expect(allocate("lg", 900, undefined, 1, 0)).toEqual({ recent: 1, news: 0 });
    expect(allocate("lg", 110 + 34, undefined, 5, 3)).toEqual({ recent: 1, news: 0 });
  });

  it("never allocates more rows than there are entries", () => {
    expect(allocate("lg", 900, undefined, 1, 1)).toEqual({ recent: 1, news: 1 });
    expect(allocate("lg", 900, undefined, 0, 0)).toEqual({ recent: 0, news: 0 });
  });

  it("small cards take no game rows, and news only when asked for and room allows", () => {
    expect(allocate("sm", 110 + 82, true, 5, 3)).toEqual({ recent: 0, news: 1 });
    expect(allocate("sm", 110 + 82, undefined, 5, 3)).toEqual({ recent: 0, news: 0 });
    expect(allocate("sm", 110 + 81, true, 5, 3)).toEqual({ recent: 0, news: 0 });
  });

  it("falls back to the old rows and no news before the card is measured", () => {
    expect(allocate("lg", 0, undefined, 6, 3)).toEqual({ recent: 1, news: 0 });
    expect(allocate("md", 0, true, 6, 3)).toEqual({ recent: 1, news: 0 });
    expect(allocate("sm", 0, true, 6, 3)).toEqual({ recent: 0, news: 0 });
  });
});

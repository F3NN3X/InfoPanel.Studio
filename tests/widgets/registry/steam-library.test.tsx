import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import SteamLibrary from "@/widgets/steam-library/SteamLibrary";
import { allocate, NEWS_MIN_PX } from "@/widgets/steam-library/layout";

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

describe("Steam Library news (F-026)", () => {
  it("shows the headline text under Auto on a large card and under On on a medium one", () => {
    expect(html({ data: data(GAMES, NEWS), size: "lg" })).toContain("Patch 1.2 notes");
    expect(html({ data: data(GAMES, NEWS), size: "md", showNews: true })).toContain("Patch 1.2 notes");
  });

  it("shows no headline under Off, or under Auto below the large tier", () => {
    expect(html({ data: data(GAMES, NEWS), size: "lg", showNews: false })).not.toContain("Patch 1.2 notes");
    expect(html({ data: data(GAMES, NEWS), size: "md" })).not.toContain("Patch 1.2 notes");
  });

  it("shows the headlines with no recent games, with one, and with many", () => {
    for (const games of ["", "Alpha, 2, 10", GAMES]) expect(html({ data: data(games, NEWS), size: "lg" })).toContain("Patch 1.2 notes");
  });

  it("hides the News block when there is no news", () => {
    expect(html({ data: data(GAMES, ""), size: "lg" })).not.toContain("News");
  });

  it("draws no news on a card forced to its summary", () => {
    expect(html({ data: data(GAMES, NEWS), size: "lg", showNews: true, compactView: "on" })).not.toContain("Patch 1.2 notes");
  });
});

describe("Steam Library row allocation", () => {
  it("sets the first headline's room aside before a game row takes it", () => {
    // 3 games would take 102 px of the 160; the 82 px for one headline is kept first
    expect(allocate("lg", 110 + 160, undefined, 6, 3)).toEqual({ recent: 2, news: 1 });
    expect(allocate("lg", 110 + NEWS_MIN_PX, undefined, 6, 3)).toEqual({ recent: 0, news: 1 });
  });

  it("gives the old row count where no news is wanted or fits", () => {
    expect(allocate("md", 110 + 100, undefined, 6, 3)).toEqual({ recent: 2, news: 0 });
    expect(allocate("lg", 110 + NEWS_MIN_PX - 1, undefined, 6, 3)).toEqual({ recent: 2, news: 0 });
    expect(allocate("lg", 110 + 300, false, 6, 3)).toEqual({ recent: 6, news: 0 });
  });

  it("never allocates more rows than there are entries", () => {
    expect(allocate("lg", 900, undefined, 1, 1)).toEqual({ recent: 1, news: 1 });
    expect(allocate("lg", 900, undefined, 0, 0)).toEqual({ recent: 0, news: 0 });
    expect(allocate("md", 900, undefined, 0, 0)).toEqual({ recent: 0, news: 0 });
  });

  it("small cards take no game rows, and news only when asked for and room allows", () => {
    expect(allocate("sm", 110 + NEWS_MIN_PX, true, 5, 3)).toEqual({ recent: 0, news: 1 });
    expect(allocate("sm", 110 + NEWS_MIN_PX, undefined, 5, 3)).toEqual({ recent: 0, news: 0 });
    expect(allocate("sm", 110 + NEWS_MIN_PX - 1, true, 5, 3)).toEqual({ recent: 0, news: 0 });
  });

  it("falls back to fixed rows before the card is measured", () => {
    expect(allocate("lg", 0, undefined, 6, 3)).toEqual({ recent: 1, news: 2 });
    expect(allocate("md", 0, undefined, 6, 3)).toEqual({ recent: 1, news: 0 });
  });
});

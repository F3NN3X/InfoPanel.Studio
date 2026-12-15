import { createElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const box = vi.hoisted(() => ({ h: 0 }));
vi.mock("@/widgets/kit", async (original) => ({
  ...(await original<typeof import("@/widgets/kit")>()),
  Widget: ({ size, children }: { size: string; children: (b: { size: string; h: number }) => ReactNode }) => children({ size, h: box.h }),
}));

import SteamLibrary from "@/widgets/steam-library/SteamLibrary";

const P = "steam.SteamAPI-";
const GAMES = ["Alpha, 2, 10", "Beta, 1, 5", "Gamma, 1, 4", "Delta, 1, 3"].join("\n");
const NEWS = ["Alpha, Patch 1.2 notes, Oct 10", "Beta, Summer sale starts, Oct 09"].join("\n");
const data = (games: string, news: string) => ({
  [`${P}Profile.player-name`]: "me",
  [`${P}Library.total-games`]: "12",
  [`${P}Library.recent-games`]: games,
  [`${P}News.library-news`]: news,
});
const html = (h: number, size: string, extra: Record<string, unknown>, games = GAMES, news = NEWS) => {
  box.h = h;
  return renderToString(createElement(SteamLibrary as never, { data: data(games, news), size, ...extra } as never));
};
const rowsOf = (out: string) => ["Alpha", "Beta", "Gamma", "Delta"].filter((g) => out.includes(`>${g}</span>`)).length;

describe("Steam Library at a measured height (F-026)", () => {
  it("shows a headline under Auto on a large card with room, and under On on a medium one", () => {
    expect(html(110 + 130, "lg", {}, "Alpha, 2, 10")).toContain("Patch 1.2 notes");
    expect(html(110 + 130, "md", { showNews: true }, "Alpha, 2, 10")).toContain("Patch 1.2 notes");
  });

  it("shows no headline Off, nor Auto below the large tier", () => {
    expect(html(110 + 300, "lg", { showNews: false }, "Alpha, 2, 10")).not.toContain("Patch 1.2 notes");
    expect(html(110 + 300, "md", {}, "Alpha, 2, 10")).not.toContain("Patch 1.2 notes");
  });

  it("shows headlines with no games, one game, and many", () => {
    expect(html(110 + 300, "lg", {}, "")).toContain("Patch 1.2 notes");
    expect(html(110 + 300, "lg", {}, "Alpha, 2, 10")).toContain("Patch 1.2 notes");
    expect(html(110 + 400, "lg", {})).toContain("Patch 1.2 notes");
  });

  it("keeps its game rows with news on: four at 250 px, one in the 192-225 px band", () => {
    expect(rowsOf(html(250, "md", { showNews: true }))).toBe(4);
    for (const h of [192, 210, 225]) expect(rowsOf(html(h, "md", { showNews: true })), String(h)).toBe(Math.max(1, Math.floor((h - 110) / 34)));
  });

  it("hides the News block when there is no news", () => {
    expect(html(110 + 300, "lg", {}, GAMES, "")).not.toContain("News");
  });
});

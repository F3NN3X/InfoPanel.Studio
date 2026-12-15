// Steam Library's row allocation: how many recent-game rows and news headlines the card's height holds. Pure, so the
// boundaries are tested without a layout engine.
export const HEAD_PX = 110; // the three metrics and the gaps above the lists
export const GAME_ROW_PX = 34;
export const NEWS_PAD_PX = 50; // the News divider and its label
export const NEWS_ROW_PX = 32;

export interface Allocation {
  recent: number;
  news: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/**
 * @param height the card's content height; 0 or less when not measured yet (first paint, server render)
 * @param showNews the News list setting (undefined: Auto, large cards only)
 * @param games recent games available, @param headlines news items available
 */
export function allocate(size: "xs" | "sm" | "md" | "lg", height: number, showNews: boolean | undefined, games: number, headlines: number): Allocation {
  const recentMax = size === "sm" || size === "xs" ? 0 : games;
  // not measured yet (first paint, server render): the game rows of old and no headline, so nothing flashes in and out
  if (height <= 0) return { recent: Math.min(recentMax, 1), news: 0 };
  const room = height - HEAD_PX;
  // the games keep the rows the height always gave them (at least one); news takes what they leave
  const recent = Math.min(recentMax, size === "sm" ? 0 : Math.max(1, Math.floor(room / GAME_ROW_PX)));
  const wantsNews = size !== "xs" && (showNews ?? size === "lg") && headlines > 0;
  const left = room - recent * GAME_ROW_PX - NEWS_PAD_PX;
  return { recent, news: wantsNews ? clamp(Math.floor(left / NEWS_ROW_PX), 0, headlines) : 0 };
}

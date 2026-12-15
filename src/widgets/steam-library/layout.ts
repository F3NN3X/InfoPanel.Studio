// Steam Library's row allocation: how many recent-game rows and news headlines the card's height holds. Pure, so the
// boundaries are tested without a layout engine.
export const HEAD_PX = 110; // the three metrics and the gaps above the lists
export const GAME_ROW_PX = 34;
export const NEWS_PAD_PX = 50; // the News divider and its label
export const NEWS_ROW_PX = 32;
/** The least room that holds the News block with one headline. */
export const NEWS_MIN_PX = NEWS_PAD_PX + NEWS_ROW_PX;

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
  const wantsNews = size !== "xs" && (showNews ?? size === "lg") && headlines > 0;
  const recentMax = size === "sm" ? 0 : games;
  if (height <= 0) {
    const defaults = { sm: [0, 1], md: [1, 1], lg: [1, 2], xs: [0, 0] }[size];
    return { recent: Math.min(recentMax, defaults[0]), news: wantsNews ? Math.min(headlines, defaults[1]) : 0 };
  }
  const room = height - HEAD_PX;
  if (wantsNews && room >= NEWS_MIN_PX) {
    // the first headline's room is set aside before any game row takes it
    const recent = clamp(Math.floor((room - NEWS_MIN_PX) / GAME_ROW_PX), 0, recentMax);
    return { recent, news: clamp(Math.floor((room - recent * GAME_ROW_PX - NEWS_PAD_PX) / NEWS_ROW_PX), 1, headlines) };
  }
  return { recent: Math.min(recentMax, Math.max(1, Math.floor(room / GAME_ROW_PX))), news: 0 };
}

// What the game widgets send to the Dynamic Island (`src/lib/island/sources.ts`): FPS Monitor's game
// session, Achievements' unlocks and Steam News' new posts. Each `derive` is pure; `prev` null is the
// baseline and raises nothing.
import type { DataSourceDef, SourceNotice } from "@/lib/island/sources";
import type { Data } from "../core/types";
import { has, rows } from "../core/data";
import { widgetImage } from "../shared/data-adapter";
import { boolSetting, numberSetting } from "../shared/settings-kit";
import { fpsReader } from "../shared/fps-data";
import { FPS_PREFIXES } from "@/lib/fps-sources";
import { STEAM, STEAM_PLUGIN, STEAM_STATUS, steamGet } from "../shared/steam-data";

const STEAM_GAME = "SteamAPI-Session.current-game";

/** RTSS pads the window title with zero-width characters. */
const clean = (s: string): string => s.replace(/[​﻿]/g, "").trim();

/** The running game (name and FPS), or null when nothing is captured. */
export function gameOf(d: Data): { name: string; fps: number } | null {
  const r = fpsReader(d);
  const fps = r.live("fps");
  const title = clean(r.text("windowTitle") || r.text("game"));
  if (!Number.isFinite(fps) || fps <= 0 || /no games|nothing to capture/i.test(title)) return null;
  const steam = clean(steamGet(d, STEAM_GAME));
  const name = (has(title) && title !== "-" ? title : "") || (has(steam) ? steam : "") || "Game";
  return { name, fps };
}

/** Low-FPS warnings of one game at most this often, ms. */
export const FPS_COOLDOWN_MS = 120_000;

/** The running game with its FPS beside the time; optional start and low-FPS notices. */
export const fpsIsland: DataSourceDef = {
  from: "data",
  hint: "The running game and its FPS beside the time",
  defaultOn: false,
  group: "Content",
  // the FPS plugins, and Steam's game name when the window title has none (keeps the server's Steam poller running)
  reads: [...FPS_PREFIXES, STEAM_STATUS, STEAM + STEAM_GAME, STEAM_PLUGIN + STEAM_GAME],
  options: [
    boolSetting("islandStart", "Game started notice", false, { hint: "Open the island when a game starts" }),
    numberSetting("islandFloor", "Low FPS warning below", 0, { min: 0, max: 240, step: 5, hint: "0 = off. Two readings in a row under it raise a warning (every 2 min at most)" }),
  ],
  derive(prev, next, settings) {
    const now = gameOf(next);
    const activity = now ? { id: "game", title: now.name, subtitle: `${Math.round(now.fps)} FPS` } : null;
    // The streams arrive one by one: a pass before the FPS keys came is no baseline.
    if (!prev || !has(fpsReader(prev).text("fps"))) return { activity };
    const was = gameOf(prev);
    const notices: SourceNotice[] = [];
    if (now && settings.islandStart === true && (!was || was.name !== now.name)) {
      notices.push({ id: "start", severity: "info", title: now.name, body: "Game started", ttl: 3000 });
    }
    const floor = Number(settings.islandFloor) || 0;
    if (now && was && floor > 0 && now.fps < floor && was.fps < floor) {
      notices.push({ id: "low", severity: "warning", title: `${Math.round(now.fps)} FPS`, body: `${now.name} is under ${floor} FPS`, ttl: 5000, cooldownMs: FPS_COOLDOWN_MS });
    }
    return { notices, activity };
  },
};

const ACH = "SteamAPI-Achievements.";

/** A new latest achievement, with its icon. */
export const achievementsIsland: DataSourceDef = {
  from: "data",
  hint: "An achievement unlocked, with its icon",
  defaultOn: false,
  group: "Achievements",
  reads: [STEAM_STATUS, STEAM + ACH, STEAM + STEAM_GAME, STEAM_PLUGIN + ACH, STEAM_PLUGIN + STEAM_GAME],
  derive(prev, next) {
    const name = steamGet(next, `${ACH}latest-achievement`);
    const was = prev ? steamGet(prev, `${ACH}latest-achievement`) : "";
    // The streams arrive one by one: a pass before this key came is no baseline.
    if (!has(was) || !has(name) || name === was) return {};
    const image = widgetImage(steamGet(next, `${ACH}latest-achievement-icon`));
    const game = steamGet(next, STEAM_GAME);
    return {
      notices: [{ id: `ach:${name}`, group: has(game) ? game : "achievements", severity: "info", title: "Achievement unlocked", body: has(game) ? `${name} · ${game}` : name, ...(image ? { image } : {}), ttl: 6000 }],
    };
  },
};

const NEWS = "SteamAPI-News.library-news";
/** "Game, Title (may hold commas), Mon DD" rows as `game` and `title`. */
const newsOf = (d: Data) => rows(steamGet(d, NEWS)).map((r) => ({ game: r[0], title: r.slice(1, -1).join(", ") }));

/** A post that was not in the list before: the first new one per refresh, so a reload raises one. */
export const steamNewsIsland: DataSourceDef = {
  from: "data",
  hint: "A new post for a game in your library",
  defaultOn: false,
  group: "Steam news",
  reads: [STEAM_STATUS, STEAM + NEWS, STEAM_PLUGIN + NEWS],
  derive(prev, next) {
    if (!prev || !has(steamGet(prev, NEWS))) return {};
    const seen = new Set(newsOf(prev).map((n) => `${n.game}|${n.title}`));
    const fresh = newsOf(next).find((n) => n.title !== "" && !seen.has(`${n.game}|${n.title}`));
    return fresh ? { notices: [{ id: `news:${fresh.game}|${fresh.title}`, group: "news", severity: "info", title: fresh.game, body: fresh.title, ttl: 6000, cooldownMs: 86_400_000 }] } : {};
  },
};

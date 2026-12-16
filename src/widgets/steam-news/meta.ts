// SteamNews's catalog entry: pure data, so the registry and the generator read it without the component.
import type { WidgetMeta } from "../core/types";

export const meta: WidgetMeta = {
  id: "SteamNews",
  name: "Game News",
  category: "Gaming",
  icon: "newspaper",
  // Studio's own Steam readings and the plugin's (shared/steam-data.ts `STEAM` and `STEAM_PLUGIN`): the server's are not part of "every sensor".
  prefixes: ["steam.", "plugins.InfoPanel.SteamAPI."],
  defaultSize: [3, 1],
  minSize: [1, 1],
  blurb: "Headlines for your games",
  tags: "steam news",
  description: "Latest headlines for the current game and your library. Long titles clamp to fit.",
};

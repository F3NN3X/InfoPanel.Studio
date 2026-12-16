// Achievements's catalog entry: pure data, so the registry and the generator read it without the component.
import type { WidgetMeta } from "../core/types";

export const meta: WidgetMeta = {
  id: "Achievements",
  name: "Achievements",
  category: "Gaming",
  icon: "trophy",
  // Studio's own Steam readings and the plugin's (shared/steam-data.ts `STEAM` and `STEAM_PLUGIN`): the server's are not part of "every sensor".
  prefixes: ["steam.", "plugins.InfoPanel.SteamAPI."],
  defaultSize: [2, 1],
  minSize: [1, 1],
  blurb: "Achievement progress for this game",
  tags: "steam",
  description: "Current game achievement completion ring, unlocked / total and the latest unlock.",
};

# Steam Profile

Avatar, status and friends online.

## What it shows

The avatar, persona name, status and level, and with room the friends online and in-game with recent activity. Small zones
get a summary card.

## Data it needs

Steam itself first: the dashboard server's own `steam.*` readings (Settings › Connections › Steam), under the plugin's entry
names (`steam.SteamAPI-Profile.player-name`), and the plugin's key wherever the server has none. The Steam API plugin, `plugins.InfoPanel.SteamAPI.SteamAPI-Profile.*` and `plugins.InfoPanel.SteamAPI.SteamAPI-Social.*`
(it owns both prefixes).

## Options

None of its own: the Data tab shows where the profile comes from.

## Presets

None yet.

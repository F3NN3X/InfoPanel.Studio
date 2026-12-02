# Achievements

Achievement progress for this game.

## What it shows

The current game's completion as a ring or pips, unlocked out of total, and the latest unlock. A summary card; the dense
view falls back to it. It sends to the Dynamic Island.

## Data it needs

Steam itself first: the dashboard server's own `steam.*` readings (Settings › Connections › Steam), under the plugin's entry
names (`steam.SteamAPI-Profile.player-name`), and the plugin's key wherever the server has none. The Steam API plugin, `plugins.InfoPanel.SteamAPI.SteamAPI-Achievements.*` (`achievements-unlocked`,
`achievements-total`, `latest-achievement`), and `SteamAPI-Session.current-game` (read, not owned). It owns no prefix.

## Options

- **Progress display**: Ring or Pips.

## Presets

None yet.

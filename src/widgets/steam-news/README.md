# Game News

Headlines for your games.

## What it shows

The latest headlines for the current game and your library; long titles clamp to the **Title lines** you set. Small zones get
a summary card and a dense view of their own. It sends to the Dynamic Island.

## Data it needs

Steam itself first: the dashboard server's own `steam.*` readings (Settings › Connections › Steam), under the plugin's entry
names (`steam.SteamAPI-Profile.player-name`), and the plugin's key wherever the server has none. The Steam API plugin's news container, `plugins.InfoPanel.SteamAPI.SteamAPI-News.*` (`library-news`,
`current_game_news_title`), and `SteamAPI-Session.current-game` (read, not owned). It owns no prefix.

## Options

- **Title lines**: 1 to 4.

## Presets

None yet.

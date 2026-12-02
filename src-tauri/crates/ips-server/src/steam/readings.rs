// What the kiosks get: the plugin's readings under `steam.`, its container names kept (`steam.SteamAPI-Profile.player-name`
// for `plugins.InfoPanel.SteamAPI.SteamAPI-Profile.player-name`), its texts, units and roundings, so a widget maps one to one.
// A table is what the Data API makes of the plugin's: one row a line, the cells joined with ", " (`recent-games`,
// `friends-activity`, `library-news`). Pure: the poller's snapshot and the session log in, the readings out.
//
// A group Steam has not answered yet, or answers as private, is left out: the widget then falls back to the plugin's keys,
// and `steam.status` and `steam.private` (Studio's own) say why. The error itself is not a reading: the stream goes to any
// device on the LAN, and an error's words are GET /api/steam's, for this computer (or remote editing).

use jiff::tz::TimeZone;
use jiff::Timestamp;
use serde_json::{json, Value};

use super::api::{self, Game, Player, Post};
use super::sessions::Derived;
use crate::weather::Readings;

pub const PREFIX: &str = "steam.";

/// A game's achievements as shown: the counts and the newest unlock's display name and icon.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct AchievementsView {
    pub app_id: u32,
    pub total: u32,
    pub unlocked: u32,
    pub latest: Option<String>,
    pub latest_icon: Option<String>,
}

/// Everything the poller holds; `None` is not fetched yet (or private, which `private` says).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Snapshot {
    pub player: Option<Player>,
    pub level: Option<u32>,
    pub owned: Option<Vec<Game>>,
    pub recent: Option<Vec<Game>>,
    /// The friends' summaries and how many friends there are.
    pub friends: Option<(Vec<Player>, usize)>,
    pub achievements: Option<AchievementsView>,
    /// The newest post of the game shown, when one was fetched.
    pub news_title: Option<String>,
    /// The newest post of each recently played game: game name and post, newest first.
    pub library_news: Option<Vec<(String, Post)>>,
    /// What Steam keeps private from the key: `games`, `friends`.
    pub private: Vec<&'static str>,
    /// `waiting`, `ok`, `limited` (backing off after a 429 or a server error) or `error`.
    pub status: &'static str,
    pub error: Option<String>,
}

fn text(t: &str) -> Value {
    json!({ "text": t, "unit": "" })
}

fn value(v: f64, unit: &str) -> Value {
    json!({ "value": v, "unit": unit })
}

/// Hours to one decimal, as the plugin rounded them.
fn hours(minutes: i64) -> f64 {
    (minutes as f64 / 60.0 * 10.0).round() / 10.0
}

/// `HH:MM`, the plugin's session length.
pub fn hour_min(minutes: i64) -> String {
    let m = minutes.max(0);
    format!("{:02}:{:02}", m / 60, m % 60)
}

/// The plugin's "last online" (from the account's last log-off): "Online now" under 5 minutes, then minutes, hours, days,
/// weeks, months ago.
pub fn last_seen(logoff: i64, now_s: i64) -> String {
    let minutes = (now_s - logoff).max(0) / 60;
    let unit = |n: i64, word: &str| format!("{n} {word}{} ago", if n == 1 { "" } else { "s" });
    match minutes {
        m if m < 5 => "Online now".into(),
        m if m < 60 => unit(m, "min"),
        m if m < 24 * 60 => unit(m / 60, "hour"),
        m if m < 7 * 24 * 60 => unit(m / (24 * 60), "day"),
        m if m < 30 * 24 * 60 => unit(m / (7 * 24 * 60), "week"),
        m => unit(m / (30 * 24 * 60), "month"),
    }
}

/// A table cell: one line, so a row stays a row.
fn cell(s: &str) -> String {
    s.replace(['\n', '\r'], " ").trim().to_string()
}

fn local(ms: i64, tz: &TimeZone, format: &str) -> String {
    Timestamp::from_millisecond(ms).map(|t| t.to_zoned_datetime(tz.clone()).strftime(format).to_string()).unwrap_or_default()
}

/// The start of the local day `now` (ms) falls in.
pub fn midnight(now: i64, tz: &TimeZone) -> i64 {
    Timestamp::from_millisecond(now)
        .ok()
        .and_then(|t| t.to_zoned_datetime(tz.clone()).start_of_day().ok())
        .map_or(now - now.rem_euclid(86_400_000), |z| z.timestamp().as_millisecond())
}

/// The game the profile and session readings show: the one being played, else the last one played (the session log, then
/// the recently played list).
fn shown_game(s: &Snapshot, derived: &Derived) -> Option<(u32, String, bool)> {
    if let Some((app, name)) = s.player.as_ref().and_then(|p| p.game.clone()) {
        return Some((app, name, true));
    }
    derived
        .last_game
        .clone()
        .or_else(|| s.recent.as_ref().and_then(|r| r.first()).map(|g| (g.app_id, g.name.clone())))
        .map(|(app, name)| (app, name, false))
}

/// The library's entry for a game, else the recently played one's.
fn game_of(s: &Snapshot, app_id: u32) -> Option<&Game> {
    fn find(list: &Option<Vec<Game>>, app_id: u32) -> Option<&Game> {
        list.as_ref().and_then(|l| l.iter().find(|g| g.app_id == app_id))
    }
    find(&s.owned, app_id).or_else(|| find(&s.recent, app_id))
}

/// The readings of a snapshot at `now` (ms), the session log's numbers and the local zone given.
pub fn readings(s: &Snapshot, derived: &Derived, now: i64, tz: &TimeZone) -> Readings {
    let mut all = Readings::new();
    let mut put = |key: &str, v: Value| {
        all.insert(format!("{PREFIX}{key}"), v);
    };
    put("status", text(s.status));
    if !s.private.is_empty() {
        put("private", text(&s.private.join(",")));
    }
    let Some(player) = &s.player else { return all };
    let shown = shown_game(s, derived);
    let playing = shown.as_ref().is_some_and(|(_, _, now)| *now);
    let state = api::persona_state(player.state);

    // Profile
    let name = if player.name.is_empty() { "Unknown Player" } else { &player.name };
    put("SteamAPI-Profile.player-name", text(name));
    let game_name = shown.as_ref().map(|(_, n, _)| n.as_str()).filter(|n| !n.is_empty());
    put("SteamAPI-Profile.online-status", text(if playing { game_name.unwrap_or(state) } else { state }));
    let level = s.level.unwrap_or(0);
    put("SteamAPI-Profile.steam-level", value(f64::from(level), ""));
    put("SteamAPI-Profile.profile_image_url", text(if player.avatar.is_empty() { "-" } else { &player.avatar }));
    let image = |file: &str| shown.as_ref().map_or_else(|| "-".to_string(), |(app, _, _)| api::store_image(*app, file));
    put("SteamAPI-Profile.current_game_banner_url", text(&image("library_hero.jpg")));
    put("SteamAPI-Profile.game_logo_url", text(&image("logo.png")));
    put("SteamAPI-Profile.game_grid_url", text(&image("library_600x900_2x.jpg")));
    let icon =
        shown.as_ref().and_then(|(app, _, _)| game_of(s, *app)).map_or_else(|| "-".to_string(), |g| api::icon_url(g.app_id, &g.icon_hash));
    put("SteamAPI-Profile.game_icon_url", text(&icon));
    put("SteamAPI-Profile.game-status-text", text(if playing { "Currently Playing" } else { "Last Played Game" }));
    let status = match (playing, game_name) {
        (true, Some(game)) => format!("Playing {game}"),
        _ => state.to_string(),
    };
    put("SteamAPI-Profile.status", text(&status));
    put("SteamAPI-Profile.details", text(&format!("Level {level}")));

    // Session
    put("SteamAPI-Session.current-game", text(game_name.unwrap_or("Not Playing")));
    let total = shown.as_ref().and_then(|(app, _, _)| game_of(s, *app)).map_or(0.0, |g| hours(g.forever_min));
    put("SteamAPI-Session.current-game-playtime", value(total, "hrs"));
    put(
        "SteamAPI-Session.current-session-time",
        text(&derived.session_minutes.filter(|m| *m > 0 || derived.running).map_or_else(|| "0m".to_string(), hour_min)),
    );
    put(
        "SteamAPI-Session.session-start-time",
        text(&derived.session_start.map_or_else(|| "Not in game".to_string(), |at| local(at, tz, "%m/%d/%Y %H:%M"))),
    );
    put("SteamAPI-Session.avg-session-time", text(&hour_min(derived.average_minutes.round() as i64)));
    put("SteamAPI-Session.today-playtime", value(hours(derived.today_minutes), "hrs"));

    // Library
    put("SteamAPI-Library.recent-sessions", value(derived.recent_sessions as f64, "sessions"));
    if let Some(owned) = &s.owned {
        put("SteamAPI-Library.total-games", value(owned.len() as f64, ""));
        put("SteamAPI-Library.total-playtime", value(hours(owned.iter().map(|g| g.forever_min).sum()), "hrs"));
    }
    if let Some(recent) = &s.recent {
        let mut sorted = recent.clone();
        sorted.sort_by_key(|g| std::cmp::Reverse(g.two_weeks_min));
        put("SteamAPI-Library.recent-playtime", value(hours(recent.iter().map(|g| g.two_weeks_min).sum()), "hrs"));
        put("SteamAPI-Library.recent-games-count", value(recent.len() as f64, "games"));
        put("SteamAPI-Library.most-played-recent", text(sorted.first().map_or("None", |g| g.name.as_str())));
        let rows: Vec<String> = sorted
            .iter()
            .map(|g| format!("{}, {:.1}h, {:.1}h", cell(&g.name), g.two_weeks_min as f64 / 60.0, g.forever_min as f64 / 60.0))
            .collect();
        put("SteamAPI-Library.recent-games", text(&rows.join("\n")));
    }

    // Achievements: the game shown's, or "No Data" without a game
    match (&s.achievements, &shown) {
        (Some(a), Some((app, _, _))) if a.app_id == *app => {
            let pct = if a.total > 0 { (f64::from(a.unlocked) / f64::from(a.total) * 1000.0).round() / 10.0 } else { 0.0 };
            put("SteamAPI-Achievements.current-achievements", value(pct, "%"));
            put("SteamAPI-Achievements.achievements-unlocked", value(f64::from(a.unlocked), ""));
            put("SteamAPI-Achievements.achievements-total", value(f64::from(a.total), ""));
            put("SteamAPI-Achievements.latest-achievement", text(a.latest.as_deref().filter(|n| !n.is_empty()).unwrap_or("None")));
            put("SteamAPI-Achievements.latest-achievement-icon", text(a.latest_icon.as_deref().filter(|n| !n.is_empty()).unwrap_or("-")));
        }
        (_, None) => {
            put("SteamAPI-Achievements.current-achievements", value(0.0, "%"));
            put("SteamAPI-Achievements.achievements-unlocked", value(0.0, ""));
            put("SteamAPI-Achievements.achievements-total", value(0.0, ""));
            put("SteamAPI-Achievements.latest-achievement", text("No Data"));
            put("SteamAPI-Achievements.latest-achievement-icon", text("-"));
        }
        _ => {}
    }

    // Social: the online friends, the ones in a game first, then by name
    if let Some((friends, total)) = &s.friends {
        let mut online: Vec<&Player> = friends.iter().filter(|f| f.state > 0).collect();
        online.sort_by(|a, b| b.game.is_some().cmp(&a.game.is_some()).then_with(|| a.name.cmp(&b.name)));
        put("SteamAPI-Social.friends-online", value(online.len() as f64, ""));
        put("SteamAPI-Social.friends-ingame", value(online.iter().filter(|f| f.game.is_some()).count() as f64, ""));
        put("SteamAPI-Social.total-friends", value(*total as f64, ""));
        let rows: Vec<String> = online
            .iter()
            .map(|f| {
                let game = f.game.as_ref().map_or("", |(_, name)| name.as_str());
                format!("{}, {}, {}, {}", cell(&f.name), api::persona_state(f.state), cell(game), last_seen(f.last_logoff, now / 1000))
            })
            .collect();
        put("SteamAPI-Social.friends-activity", text(&rows.join("\n")));
    }

    // News
    if s.news_title.is_some() || s.library_news.is_some() {
        put("SteamAPI-News.current_game_news_title", text(s.news_title.as_deref().filter(|t| !t.is_empty()).unwrap_or("-")));
    }
    if let Some(news) = &s.library_news {
        let rows: Vec<String> = news
            .iter()
            .map(|(game, post)| format!("{}, {}, {}", cell(game), cell(&post.title), local(post.date * 1000, tz, "%b %d")))
            .collect();
        put("SteamAPI-News.library-news", text(&rows.join("\n")));
    }
    all
}

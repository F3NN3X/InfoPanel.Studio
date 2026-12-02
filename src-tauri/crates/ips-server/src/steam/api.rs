// The Steam Web API calls the plugin made (InfoPanel.SteamAPI's SteamApiService) and what their answers are read as. Every
// call but the news takes the key as `key=` in the query, so a request's URL is never logged or put in an error: a failure
// names the method (`GetOwnedGames`) and Steam's status, nothing else. The answers are read tolerantly; a field Steam leaves
// out is a default, never an error.

use std::sync::Arc;

use serde_json::Value;

use crate::guarded_net::GuardedClient;

/// Where the source fetches: the Web API, Steam's OpenID endpoint, and the client that may reach only their hosts.
#[derive(Clone)]
pub struct Endpoints {
    pub api: url::Url,
    pub openid: url::Url,
    pub hosts: Vec<String>,
    pub client: GuardedClient,
}

impl Endpoints {
    /// Steam, over https, through a client that refuses this machine and the LAN.
    pub fn steam() -> Result<Self, String> {
        Ok(Self {
            api: url::Url::parse("https://api.steampowered.com/").map_err(|e| e.to_string())?,
            openid: url::Url::parse("https://steamcommunity.com/openid/login").map_err(|e| e.to_string())?,
            hosts: vec!["api.steampowered.com".into(), "steamcommunity.com".into()],
            client: GuardedClient::new(true)?,
        })
    }

    /// Endpoints nothing answers on (a loopback address the guard refuses): for a server that must never reach Steam.
    pub fn offline() -> Result<Self, String> {
        Ok(Self {
            api: url::Url::parse("http://127.0.0.1:9/").map_err(|e| e.to_string())?,
            openid: url::Url::parse("http://127.0.0.1:9/openid/login").map_err(|e| e.to_string())?,
            hosts: vec!["127.0.0.1".into()],
            client: GuardedClient::new(true)?,
        })
    }

    /// A local fake Steam at `base` (`http://127.0.0.1:<port>`): its host only, any address. Test and debug builds only.
    #[cfg(any(test, debug_assertions))]
    pub fn at(base: &str) -> Result<Self, String> {
        let base = url::Url::parse(base).map_err(|e| e.to_string())?;
        let host = base.host_str().ok_or("STEAM_BASE_URL has no host")?.to_string();
        Ok(Self {
            api: base.join("/").map_err(|e| e.to_string())?,
            openid: base.join("/openid/login").map_err(|e| e.to_string())?,
            hosts: vec![host],
            client: GuardedClient::with(crate::guarded_net::os_lookup(), Arc::new(|_| false))?,
        })
    }

    /// The live endpoints (`live`) or the offline ones; a debug build takes `STEAM_BASE_URL` over both.
    pub fn from_env(live: bool) -> Result<Self, String> {
        #[cfg(debug_assertions)]
        if let Some(base) = crate::env::non_empty("STEAM_BASE_URL") {
            return Self::at(&base);
        }
        if live {
            Self::steam()
        } else {
            Self::offline()
        }
    }

    /// The URL of a Web API method (`ISteamUser/GetPlayerSummaries/v2`) with its query. Never logged: it may hold the key.
    pub fn method(&self, path: &str, query: &[(&str, &str)]) -> url::Url {
        let mut url = self.api.join(path).unwrap_or_else(|_| self.api.clone());
        url.query_pairs_mut().extend_pairs(query).append_pair("format", "json");
        url
    }
}

/// What Steam's player summary says about an account.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Player {
    pub steam_id: String,
    pub name: String,
    /// 0 offline, 1 online, 2 busy, 3 away, 4 snooze, 5 looking to trade, 6 looking to play.
    pub state: u8,
    pub avatar: String,
    /// The game it is in: app id and name.
    pub game: Option<(u32, String)>,
    /// 3 public; anything else hides the game details and friends from the key.
    pub visibility: u8,
    /// Unix seconds.
    pub last_logoff: i64,
}

fn text(v: &Value, key: &str) -> String {
    v.get(key).and_then(Value::as_str).unwrap_or("").chars().filter(|c| !c.is_control()).collect::<String>().trim().to_string()
}

fn whole(v: &Value, key: &str) -> i64 {
    v.get(key).and_then(|n| n.as_i64().or_else(|| n.as_str().and_then(|s| s.parse().ok()))).unwrap_or(0)
}

/// The readable word of a persona state, as the plugin wrote it.
pub fn persona_state(state: u8) -> &'static str {
    match state {
        0 => "Offline",
        1 => "Online",
        2 => "Busy",
        3 => "Away",
        4 => "Snooze",
        5 => "Looking to Trade",
        6 => "Looking to Play",
        _ => "Unknown",
    }
}

/// `GetPlayerSummaries`: the players answered, by the order Steam gave.
pub fn parse_players(body: &Value) -> Vec<Player> {
    body.pointer("/response/players")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|p| {
            let app = whole(p, "gameid");
            let name = text(p, "gameextrainfo");
            Player {
                steam_id: text(p, "steamid"),
                name: text(p, "personaname"),
                state: whole(p, "personastate").clamp(0, 255) as u8,
                avatar: text(p, "avatarfull"),
                game: (app > 0 && app <= i64::from(u32::MAX)).then_some((app as u32, name)),
                visibility: whole(p, "communityvisibilitystate").clamp(0, 255) as u8,
                last_logoff: whole(p, "lastlogoff"),
            }
        })
        .collect()
}

/// `GetSteamLevel`: the level, when the answer has one.
pub fn parse_level(body: &Value) -> Option<u32> {
    body.pointer("/response/player_level").and_then(Value::as_u64).map(|n| n.min(u64::from(u32::MAX)) as u32)
}

/// A game in the library or played lately; minutes of play.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Game {
    pub app_id: u32,
    pub name: String,
    pub forever_min: i64,
    pub two_weeks_min: i64,
    pub icon_hash: String,
}

/// `GetOwnedGames` and `GetRecentlyPlayedGames`: the games, or None when the answer holds no list (the game details are
/// private: Steam answers `{"response":{}}`).
pub fn parse_games(body: &Value) -> Option<Vec<Game>> {
    let games = body.pointer("/response/games")?.as_array()?;
    Some(
        games
            .iter()
            .filter_map(|g| {
                let app = whole(g, "appid");
                (app > 0 && app <= i64::from(u32::MAX)).then(|| Game {
                    app_id: app as u32,
                    name: text(g, "name"),
                    forever_min: whole(g, "playtime_forever").max(0),
                    two_weeks_min: whole(g, "playtime_2weeks").max(0),
                    icon_hash: text(g, "img_icon_url"),
                })
            })
            .collect(),
    )
}

/// Whether the recently played answer is the empty one a public profile gives too (`total_count: 0`), rather than the
/// private one (no `total_count` at all).
pub fn recent_is_empty_public(body: &Value) -> bool {
    body.pointer("/response/total_count").and_then(Value::as_u64) == Some(0)
}

/// `GetFriendList`: the friends' SteamID64s.
pub fn parse_friend_ids(body: &Value) -> Vec<String> {
    body.pointer("/friendslist/friends")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|f| text(f, "steamid"))
        .filter(|id| super::steamid::is_steam_id64(id))
        .collect()
}

/// A game's achievements for the account: how many, how many unlocked, and the newest unlock (its api name, display name and
/// unix seconds).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Achievements {
    pub app_id: u32,
    pub total: u32,
    pub unlocked: u32,
    pub latest: Option<(String, String, i64)>,
}

/// What `GetPlayerAchievements` came to.
#[derive(Debug, PartialEq)]
pub enum AchievementsAnswer {
    Some(Achievements),
    /// The game has no achievements (or no stats): 0 of 0.
    NoStats,
    /// The profile's game details are private.
    Private,
}

/// `GetPlayerAchievements` (asked with `l=english`, so each has its display `name`): what the answer says, whatever its status.
pub fn parse_achievements(app_id: u32, body: &Value) -> AchievementsAnswer {
    let stats = body.get("playerstats").unwrap_or(&Value::Null);
    if stats.get("success").and_then(Value::as_bool) == Some(false) {
        let error = text(stats, "error").to_ascii_lowercase();
        return if error.contains("not public") || error.contains("private") {
            AchievementsAnswer::Private
        } else {
            AchievementsAnswer::NoStats
        };
    }
    let list = stats.get("achievements").and_then(Value::as_array).cloned().unwrap_or_default();
    if list.is_empty() {
        return AchievementsAnswer::NoStats;
    }
    let unlocked: Vec<&Value> = list.iter().filter(|a| whole(a, "achieved") == 1).collect();
    let latest = unlocked.iter().max_by_key(|a| whole(a, "unlocktime")).map(|a| {
        let api = text(a, "apiname");
        let name = text(a, "name");
        (api.clone(), if name.is_empty() { api } else { name }, whole(a, "unlocktime"))
    });
    AchievementsAnswer::Some(Achievements { app_id, total: list.len() as u32, unlocked: unlocked.len() as u32, latest })
}

/// From a `GetSchemaForGame` answer, an achievement's display name and icon by its api name.
pub fn schema_entry(schema: &Value, api_name: &str) -> Option<(String, String)> {
    schema
        .pointer("/game/availableGameStats/achievements")?
        .as_array()?
        .iter()
        .find(|a| a.get("name").and_then(Value::as_str).is_some_and(|n| n.eq_ignore_ascii_case(api_name)))
        .map(|a| (text(a, "displayName"), text(a, "icon")))
}

/// One news post.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Post {
    pub title: String,
    /// Unix seconds.
    pub date: i64,
}

/// `GetNewsForApp`: the posts, newest first as Steam gives them.
pub fn parse_news(body: &Value) -> Vec<Post> {
    body.pointer("/appnews/newsitems")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|n| Post { title: text(n, "title"), date: whole(n, "date") })
        .filter(|p| !p.title.is_empty())
        .collect()
}

/// `ResolveVanityURL`: the SteamID64 a custom URL name stands for, when Steam knows it (`success` 1).
pub fn parse_vanity(body: &Value) -> Option<String> {
    let response = body.get("response")?;
    (whole(response, "success") == 1).then(|| text(response, "steamid")).filter(|id| super::steamid::is_steam_id64(id))
}

/// The images a game has on Steam's CDN, by app id: the library hero (the banner), the logo, the library capsule (the grid).
pub fn store_image(app_id: u32, file: &str) -> String {
    format!("https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{app_id}/{file}")
}

/// A game's small icon from the library's icon hash ("-" without one).
pub fn icon_url(app_id: u32, hash: &str) -> String {
    if hash.is_empty() || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return "-".into();
    }
    format!("https://media.steampowered.com/steamcommunity/public/images/apps/{app_id}/{hash}.jpg")
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_method_url_carries_its_query_and_json() {
        let e = Endpoints::at("http://127.0.0.1:1").unwrap();
        let url = e.method("ISteamUser/GetPlayerSummaries/v2/", &[("key", "K"), ("steamids", "1,2")]);
        assert_eq!(url.as_str(), "http://127.0.0.1:1/ISteamUser/GetPlayerSummaries/v2/?key=K&steamids=1%2C2&format=json");
    }

    #[test]
    fn reads_a_player_in_game_and_one_that_is_not() {
        let body = json!({ "response": { "players": [
            { "steamid": "76561197960287930", "personaname": "Gabe\n", "personastate": 1, "avatarfull": "https://avatars.example/a.jpg", "gameid": "570", "gameextrainfo": "Dota 2", "communityvisibilitystate": 3, "lastlogoff": 1_700_000_000 },
            { "steamid": "76561197960287931", "personastate": 0 }
        ] } });
        let players = parse_players(&body);
        assert_eq!(players[0].name, "Gabe");
        assert_eq!(players[0].game, Some((570, "Dota 2".into())));
        assert_eq!((players[1].game.clone(), players[1].visibility, persona_state(players[1].state)), (None, 0, "Offline"));
        assert!(parse_players(&json!({})).is_empty());
    }

    #[test]
    fn a_private_library_is_no_list_and_an_empty_public_one_is_a_list() {
        assert_eq!(parse_games(&json!({ "response": {} })), None);
        assert!(!recent_is_empty_public(&json!({ "response": {} })));
        assert!(recent_is_empty_public(&json!({ "response": { "total_count": 0 } })));
        let games = parse_games(&json!({ "response": { "game_count": 1, "games": [{ "appid": 570, "name": "Dota 2", "playtime_forever": 600, "playtime_2weeks": 90, "img_icon_url": "0bbb630d63262dd66d2fdd0f7d37e8661a410075" }, { "appid": 0 }] } })).unwrap();
        assert_eq!(
            games,
            [Game {
                app_id: 570,
                name: "Dota 2".into(),
                forever_min: 600,
                two_weeks_min: 90,
                icon_hash: "0bbb630d63262dd66d2fdd0f7d37e8661a410075".into()
            }]
        );
        assert_eq!(
            icon_url(570, &games[0].icon_hash),
            "https://media.steampowered.com/steamcommunity/public/images/apps/570/0bbb630d63262dd66d2fdd0f7d37e8661a410075.jpg"
        );
        assert_eq!(icon_url(570, "../x"), "-");
    }

    #[test]
    fn achievements_count_and_name_the_newest_unlock_or_say_private() {
        let body = json!({ "playerstats": { "success": true, "achievements": [
            { "apiname": "A", "achieved": 1, "unlocktime": 10, "name": "First" },
            { "apiname": "B", "achieved": 1, "unlocktime": 30 },
            { "apiname": "C", "achieved": 0, "unlocktime": 0 }
        ] } });
        assert_eq!(
            parse_achievements(7, &body),
            AchievementsAnswer::Some(Achievements { app_id: 7, total: 3, unlocked: 2, latest: Some(("B".into(), "B".into(), 30)) })
        );
        assert_eq!(
            parse_achievements(7, &json!({ "playerstats": { "error": "Profile is not public", "success": false } })),
            AchievementsAnswer::Private
        );
        assert_eq!(
            parse_achievements(7, &json!({ "playerstats": { "error": "Requested app has no stats", "success": false } })),
            AchievementsAnswer::NoStats
        );
        let schema = json!({ "game": { "availableGameStats": { "achievements": [{ "name": "b", "displayName": "Second", "icon": "https://cdn.example/b.jpg" }] } } });
        assert_eq!(schema_entry(&schema, "B"), Some(("Second".into(), "https://cdn.example/b.jpg".into())));
        assert_eq!(schema_entry(&json!({ "game": {} }), "B"), None);
    }

    #[test]
    fn friends_news_level_and_vanity() {
        assert_eq!(
            parse_friend_ids(&json!({ "friendslist": { "friends": [{ "steamid": "76561197960287931" }, { "steamid": "x" }] } })),
            ["76561197960287931"]
        );
        assert_eq!(
            parse_news(&json!({ "appnews": { "newsitems": [{ "title": "Patch 1", "date": 5 }, { "title": "" }] } })),
            [Post { title: "Patch 1".into(), date: 5 }]
        );
        assert_eq!(parse_level(&json!({ "response": { "player_level": 42 } })), Some(42));
        assert_eq!(parse_level(&json!({ "response": {} })), None);
        assert_eq!(
            parse_vanity(&json!({ "response": { "steamid": "76561197960287930", "success": 1 } })).as_deref(),
            Some("76561197960287930")
        );
        assert_eq!(parse_vanity(&json!({ "response": { "success": 42, "message": "No match" } })), None);
    }
}

// Steam: which config reads it, the queue's backoff, the readings of each group, private profiles, the session log with a
// clock the test holds, the sign-in through Steam and the key kept out of everything the server says. Every call goes to a
// local fake Steam (`Fake`); nothing here reaches the network or reads this PC's Steam client.

use std::sync::atomic::AtomicUsize;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use super::api::{Game, Post};
use super::readings::{readings, Snapshot};
use super::sessions::{Derived, Session, GAP};
use super::*;

const ME: &str = "76561197960287930";
const FRIEND: &str = "76561197960287931";
const KEY: &str = "0123456789ABCDEF0123456789ABCDEF";
const MIN: i64 = 60_000;

/// What the fake answers a request line (and a POST's body) with.
type Answer = Arc<dyn Fn(&str, &str) -> (u16, String) + Send + Sync>;

/// A local stand-in for Steam: records each request line, answers with `answer`.
struct Fake {
    base: String,
    hits: Arc<Mutex<Vec<String>>>,
}

impl Fake {
    fn hits(&self) -> Vec<String> {
        self.hits.lock().unwrap().clone()
    }

    fn count(&self, needle: &str) -> usize {
        self.hits().iter().filter(|h| h.contains(needle)).count()
    }
}

async fn fake(answer: Answer) -> Fake {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    let hits = Arc::new(Mutex::new(Vec::new()));
    let h = Arc::clone(&hits);
    tokio::spawn(async move {
        loop {
            let Ok((mut stream, _)) = listener.accept().await else { return };
            let (h, answer) = (Arc::clone(&h), Arc::clone(&answer));
            tokio::spawn(async move {
                let mut raw = Vec::new();
                let mut buf = [0u8; 8192];
                let head_end = loop {
                    if let Some(at) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                        break at + 4;
                    }
                    match stream.read(&mut buf).await {
                        Ok(0) | Err(_) => return,
                        Ok(n) => raw.extend_from_slice(&buf[..n]),
                    }
                };
                let head = String::from_utf8_lossy(&raw[..head_end]).to_string();
                let length = head
                    .lines()
                    .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
                    .unwrap_or(0);
                while raw.len() < head_end + length {
                    match stream.read(&mut buf).await {
                        Ok(0) | Err(_) => break,
                        Ok(n) => raw.extend_from_slice(&buf[..n]),
                    }
                }
                let line = head.lines().next().unwrap_or("").to_string();
                let body = String::from_utf8_lossy(&raw[head_end..]).to_string();
                h.lock().unwrap().push(line.clone());
                let (status, text) = answer(&line, &body);
                let reply = format!("HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nRetry-After: 120\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}", text.len());
                let _ = stream.write_all(reply.as_bytes()).await;
            });
        }
    });
    Fake { base, hits }
}

fn me_body(game: Option<(u32, &str)>) -> String {
    let mut me = json!({ "steamid": ME, "personaname": "Player One", "personastate": 1, "avatarfull": "https://avatars.steamstatic.com/a_full.jpg", "communityvisibilitystate": 3, "lastlogoff": 1_700_000_000 });
    if let Some((app, name)) = game {
        me["gameid"] = json!(app.to_string());
        me["gameextrainfo"] = json!(name);
    }
    json!({ "response": { "players": [me] } }).to_string()
}

/// A public profile playing Dota 2: every endpoint answered as Steam does.
fn public(game: Arc<Mutex<Option<(u32, &'static str)>>>) -> Answer {
    Arc::new(move |line: &str, _body: &str| {
        let ok = |v: Value| (200, v.to_string());
        if line.contains("GetPlayerSummaries") && line.contains(&format!("steamids={ME}&")) {
            return (200, me_body(*game.lock().unwrap()));
        }
        if line.contains("GetPlayerSummaries") {
            return ok(json!({ "response": { "players": [
                { "steamid": FRIEND, "personaname": "Friend B", "personastate": 1, "gameextrainfo": "ARC Raiders", "gameid": "1808500", "lastlogoff": 1_700_000_000 },
                { "steamid": "76561197960287932", "personaname": "Friend A", "personastate": 3, "lastlogoff": 1_700_000_000 },
                { "steamid": "76561197960287933", "personaname": "Gone", "personastate": 0, "lastlogoff": 1_700_000_000 }
            ] } }));
        }
        if line.contains("GetSteamLevel") {
            return ok(json!({ "response": { "player_level": 42 } }));
        }
        if line.contains("GetFriendList") {
            return ok(
                json!({ "friendslist": { "friends": [{ "steamid": FRIEND }, { "steamid": "76561197960287932" }, { "steamid": "76561197960287933" }] } }),
            );
        }
        if line.contains("GetOwnedGames") {
            return ok(json!({ "response": { "game_count": 2, "games": [
                { "appid": 570, "name": "Dota 2", "playtime_forever": 15_804, "img_icon_url": "0bbb630d63262dd66d2fdd0f7d37e8661a410075" },
                { "appid": 440, "name": "Team Fortress 2", "playtime_forever": 600 }
            ] } }));
        }
        if line.contains("GetRecentlyPlayedGames") {
            return ok(json!({ "response": { "total_count": 2, "games": [
                { "appid": 440, "name": "Team Fortress 2", "playtime_2weeks": 60, "playtime_forever": 600 },
                { "appid": 570, "name": "Dota 2", "playtime_2weeks": 270, "playtime_forever": 15_804 }
            ] } }));
        }
        if line.contains("GetPlayerAchievements") {
            return ok(json!({ "playerstats": { "success": true, "achievements": [
                { "apiname": "WIN_ONE", "achieved": 1, "unlocktime": 100, "name": "First Win" },
                { "apiname": "WIN_TEN", "achieved": 1, "unlocktime": 200, "name": "" },
                { "apiname": "WIN_ALL", "achieved": 0, "unlocktime": 0 },
                { "apiname": "WIN_X", "achieved": 0, "unlocktime": 0 }
            ] } }));
        }
        if line.contains("GetSchemaForGame") {
            return ok(
                json!({ "game": { "availableGameStats": { "achievements": [{ "name": "WIN_TEN", "displayName": "Ten Wins", "icon": "https://cdn.steamstatic.com/ten.jpg" }] } } }),
            );
        }
        if line.contains("GetNewsForApp") {
            let date = if line.contains("appid=440") { 1_760_000_000 } else { 1_760_090_000 };
            return ok(
                json!({ "appnews": { "newsitems": [{ "title": format!("News, for {}", if line.contains("appid=440") { "TF2" } else { "Dota" }), "date": date }] } }),
            );
        }
        (404, "{}".into())
    })
}

fn creds() -> Credentials {
    Credentials { steam_id: ME.into(), key: KEY.into() }
}

/// A source on the fake, no spacing, no database unless one is given; connected and read unless the switches say not.
fn source(f: &Fake, db: Option<Arc<Db>>, connected: Arc<AtomicBool>, wanted: Arc<AtomicBool>) -> Arc<Steam> {
    Steam::new(Options {
        enabled: true,
        endpoints: Endpoints::at(&f.base).unwrap(),
        spacing: Duration::ZERO,
        credentials: Box::new(move || connected.load(Ordering::SeqCst).then(creds)),
        wanted: Box::new(move || wanted.load(Ordering::SeqCst)),
        detect: Box::new(steamid::Detected::default),
        db,
    })
}

fn on() -> Arc<AtomicBool> {
    Arc::new(AtomicBool::new(true))
}

/// Runs every group that is due at `now`.
async fn round(s: &Steam, now: i64) {
    s.refresh(now).await;
    while s.step(now).await.is_zero() {}
    s.publish(now).await;
}

fn text_of(s: &Steam, key: &str) -> String {
    s.readings().get(&format!("steam.{key}")).and_then(|v| v["text"].as_str().map(str::to_string)).unwrap_or_else(|| panic!("no {key}"))
}

fn value_of(s: &Steam, key: &str) -> f64 {
    s.readings().get(&format!("steam.{key}")).and_then(|v| v["value"].as_f64()).unwrap_or_else(|| panic!("no {key}"))
}

#[test]
fn a_config_reads_steam_through_a_steam_widget_or_a_steam_key() {
    assert!(referenced(&json!({ "profiles": [{ "placements": [{ "module": "SteamGame" }] }] })));
    assert!(referenced(
        &json!({ "profiles": [{ "placements": [{ "module": "Clock", "panel": { "widgets": [{ "sensor": "steam.SteamAPI-Profile.player-name" }] } }] }] })
    ));
    assert!(!referenced(
        &json!({ "profiles": [{ "placements": [{ "module": "Clock", "settings": { "label": "plugins.InfoPanel.SteamAPI.x" } }] }] })
    ));
    assert!(!referenced(&json!({})));
}

#[test]
fn the_queue_backs_off_doubling_and_takes_steams_retry_after() {
    assert_eq!([backoff(1), backoff(2), backoff(3), backoff(10)], [30_000, 60_000, 120_000, BACKOFF_MAX]);
    let mut gate = Gate::default();
    gate.refused(1_000, None);
    assert_eq!(gate.blocked_until, 31_000);
    gate.refused(2_000, Some(Duration::from_secs(300)));
    assert_eq!(gate.blocked_until, 302_000, "Steam asked for longer than the backoff");
    gate.answered();
    assert_eq!((gate.blocked_until, gate.failures), (0, 0));
    assert_eq!(Gate::default().wait(SPACING), Duration::ZERO, "the first call never waits");
    let mut sent = Gate::default();
    sent.sent();
    assert!(sent.wait(SPACING) > Duration::from_millis(1000), "the next waits out the spacing");
}

#[test]
fn readings_of_every_group_match_the_plugin() {
    let tz = jiff::tz::TimeZone::UTC;
    let now = 1_760_100_000_000;
    let snapshot = Snapshot {
        player: Some(Player {
            steam_id: ME.into(),
            name: "Player One".into(),
            state: 1,
            avatar: "https://a/full.jpg".into(),
            game: Some((570, "Dota 2".into())),
            visibility: 3,
            last_logoff: 0,
        }),
        level: Some(42),
        owned: Some(vec![Game { app_id: 570, name: "Dota 2".into(), forever_min: 15_804, two_weeks_min: 0, icon_hash: "abc123".into() }]),
        recent: Some(vec![
            Game { app_id: 440, name: "Team, Fortress".into(), forever_min: 600, two_weeks_min: 60, icon_hash: String::new() },
            Game { app_id: 570, name: "Dota 2".into(), forever_min: 15_804, two_weeks_min: 270, icon_hash: String::new() },
        ]),
        friends: Some((
            vec![
                Player { name: "Zed".into(), state: 1, last_logoff: now / 1000 - 2 * 3600, ..Player::default() },
                Player {
                    name: "Amy\nB".into(),
                    state: 3,
                    game: Some((1, "Game".into())),
                    last_logoff: now / 1000 - 60,
                    ..Player::default()
                },
                Player { name: "Off".into(), state: 0, ..Player::default() },
            ],
            7,
        )),
        achievements: Some(AchievementsView { app_id: 570, total: 4, unlocked: 2, latest: Some("Ten Wins".into()), latest_icon: None }),
        news_title: Some("Patch".into()),
        library_news: Some(vec![("Dota 2".into(), Post { title: "A, B".into(), date: 1_760_090_000 })]),
        private: vec![],
        status: "ok",
        error: None,
    };
    let derived = Derived {
        session_minutes: Some(83),
        session_start: Some(now - 83 * MIN),
        running: true,
        average_minutes: 45.4,
        recent_sessions: 3,
        today_minutes: 95,
        last_game: None,
    };
    let r = readings(&snapshot, &derived, now, &tz);
    let t = |k: &str| r[&format!("steam.{k}")]["text"].as_str().unwrap().to_string();
    let v = |k: &str| r[&format!("steam.{k}")]["value"].as_f64().unwrap();
    assert_eq!(t("SteamAPI-Profile.player-name"), "Player One");
    assert_eq!(t("SteamAPI-Profile.online-status"), "Dota 2");
    assert_eq!((v("SteamAPI-Profile.steam-level"), t("SteamAPI-Profile.details")), (42.0, "Level 42".into()));
    assert_eq!(t("SteamAPI-Profile.status"), "Playing Dota 2");
    assert_eq!(
        t("SteamAPI-Profile.current_game_banner_url"),
        "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/570/library_hero.jpg"
    );
    assert_eq!(t("SteamAPI-Profile.game_icon_url"), "https://media.steampowered.com/steamcommunity/public/images/apps/570/abc123.jpg");
    assert_eq!(t("SteamAPI-Profile.game-status-text"), "Currently Playing");
    assert_eq!((t("SteamAPI-Session.current-game"), v("SteamAPI-Session.current-game-playtime")), ("Dota 2".into(), 263.4));
    assert_eq!(r["steam.SteamAPI-Session.current-game-playtime"]["unit"], "hrs");
    assert_eq!((t("SteamAPI-Session.current-session-time"), t("SteamAPI-Session.avg-session-time")), ("01:23".into(), "00:45".into()));
    assert_eq!(t("SteamAPI-Session.session-start-time"), "10/10/2025 11:17");
    assert_eq!(v("SteamAPI-Session.today-playtime"), 1.6);
    assert_eq!((v("SteamAPI-Library.total-games"), v("SteamAPI-Library.total-playtime")), (1.0, 263.4));
    assert_eq!(
        (v("SteamAPI-Library.recent-playtime"), v("SteamAPI-Library.recent-games-count"), v("SteamAPI-Library.recent-sessions")),
        (5.5, 2.0, 3.0)
    );
    assert_eq!(t("SteamAPI-Library.most-played-recent"), "Dota 2");
    assert_eq!(t("SteamAPI-Library.recent-games"), "Dota 2, 4.5h, 263.4h\nTeam, Fortress, 1.0h, 10.0h");
    assert_eq!(
        (
            v("SteamAPI-Achievements.current-achievements"),
            v("SteamAPI-Achievements.achievements-unlocked"),
            v("SteamAPI-Achievements.achievements-total")
        ),
        (50.0, 2.0, 4.0)
    );
    assert_eq!(
        (t("SteamAPI-Achievements.latest-achievement"), t("SteamAPI-Achievements.latest-achievement-icon")),
        ("Ten Wins".into(), "-".into())
    );
    assert_eq!(
        (v("SteamAPI-Social.friends-online"), v("SteamAPI-Social.friends-ingame"), v("SteamAPI-Social.total-friends")),
        (2.0, 1.0, 7.0)
    );
    assert_eq!(
        t("SteamAPI-Social.friends-activity"),
        "Amy B, Away, Game, Online now\nZed, Online, , 2 hours ago",
        "in a game first, one line a row"
    );
    assert_eq!(t("SteamAPI-News.current_game_news_title"), "Patch");
    assert_eq!(t("SteamAPI-News.library-news"), "Dota 2, A, B, Oct 10");
    assert_eq!(t("status"), "ok");
    assert!(!r.contains_key("steam.private") && !r.contains_key("steam.error"));
}

#[test]
fn without_a_game_the_last_one_shows_and_without_a_player_only_the_status() {
    let tz = jiff::tz::TimeZone::UTC;
    let player = Player { steam_id: ME.into(), name: String::new(), state: 3, ..Player::default() };
    let snapshot = Snapshot { player: Some(player), status: "ok", private: vec!["friends", "games"], ..Snapshot::default() };
    let derived = Derived {
        session_minutes: Some(40),
        session_start: Some(0),
        running: false,
        last_game: Some((440, "Team Fortress 2".into())),
        ..Derived::default()
    };
    let r = readings(&snapshot, &derived, 1_000_000, &tz);
    let t = |k: &str| r[&format!("steam.{k}")]["text"].as_str().unwrap().to_string();
    assert_eq!(
        (t("SteamAPI-Profile.player-name"), t("SteamAPI-Profile.online-status"), t("SteamAPI-Profile.status")),
        ("Unknown Player".into(), "Away".into(), "Away".into())
    );
    assert_eq!(
        (t("SteamAPI-Session.current-game"), t("SteamAPI-Profile.game-status-text")),
        ("Team Fortress 2".into(), "Last Played Game".into())
    );
    assert_eq!(t("SteamAPI-Session.current-session-time"), "00:40", "the last session's length");
    assert_eq!(t("SteamAPI-Profile.game_icon_url"), "-");
    assert_eq!(t("private"), "friends,games");
    assert!(!r.keys().any(|k| k.starts_with("steam.SteamAPI-Social.") || k.contains("total-games")), "private groups are left out");
    // Nothing to show but the status before the first answer.
    let waiting = readings(&Snapshot { status: "waiting", ..Snapshot::default() }, &Derived::default(), 0, &tz);
    assert_eq!(waiting.keys().collect::<Vec<_>>(), ["steam.status"]);
    // No game at all: the plugin's "Not Playing" and "No Data".
    let none = readings(&Snapshot { player: Some(Player::default()), status: "ok", ..Snapshot::default() }, &Derived::default(), 0, &tz);
    assert_eq!(none["steam.SteamAPI-Session.current-game"]["text"], "Not Playing");
    assert_eq!(none["steam.SteamAPI-Session.current-session-time"]["text"], "0m");
    assert_eq!(none["steam.SteamAPI-Achievements.latest-achievement"]["text"], "No Data");
}

#[test]
fn last_seen_reads_like_the_plugin() {
    let now = 10_000_000;
    let cases = [
        (60, "Online now"),
        (5 * 60, "5 mins ago"),
        (60 * 60, "1 hour ago"),
        (3 * 86_400, "3 days ago"),
        (14 * 86_400, "2 weeks ago"),
        (65 * 86_400, "2 months ago"),
    ];
    for (ago, said) in cases {
        assert_eq!(readings::last_seen(now - ago, now), said, "{ago}");
    }
    assert_eq!(readings::hour_min(83), "01:23");
}

async fn db() -> (tempfile::TempDir, Arc<Db>) {
    let dir = tempfile::tempdir().unwrap();
    let db = Db::open(dir.path()).await.unwrap();
    (dir, Arc::new(db))
}

/// The player summary showing `game` every minute from `from` to `to` (minutes), as the poller sees it every 3 s.
async fn play(log: &mut SessionLog, game: Option<(u32, &str)>, from: i64, to: i64) {
    for t in from..=to {
        log.observe(game, t * MIN).await;
    }
}

#[tokio::test]
async fn sessions_open_switch_and_close_with_the_game_on_the_profile() {
    let (_dir, db) = db().await;
    let mut log = SessionLog::open(Some(Arc::clone(&db)), ME, 0).await;
    play(&mut log, Some((570, "Dota 2")), 0, 10).await;
    let d = log.derived(10 * MIN, 0);
    assert_eq!((d.session_minutes, d.session_start, d.running), (Some(10), Some(0), true));
    // Another game: Dota ends now, TF2 starts.
    play(&mut log, Some((440, "Team Fortress 2")), 11, 30).await;
    // A blip under the minimum is dropped.
    log.observe(Some((730, "CS2")), 30 * MIN + 1).await;
    log.observe(None, 30 * MIN + 10_000).await;
    let s = log.sessions();
    assert_eq!(
        s.iter().map(|s| (s.app_id, s.started_at, s.ended_at)).collect::<Vec<_>>(),
        [(570, 0, Some(11 * MIN)), (440, 11 * MIN, Some(30 * MIN + 1))]
    );
    let rows: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM steam_sessions WHERE ended_at IS NOT NULL").fetch_one(db.pool()).await.unwrap();
    let all: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM steam_sessions").fetch_one(db.pool()).await.unwrap();
    assert_eq!((rows, all), (2, 2), "written through, the blip deleted");
    let d = log.derived(40 * MIN, 0);
    assert_eq!((d.session_minutes, d.running, d.recent_sessions, d.today_minutes), (Some(19), false, 2, 30));
    assert_eq!(d.average_minutes, 15.0);
    assert_eq!(d.last_game, Some((440, "Team Fortress 2".into())));
    // Today starts at local midnight: what was played before it doesn't count.
    assert_eq!(log.derived(40 * MIN, 20 * MIN).today_minutes, 10);
}

#[tokio::test]
async fn a_session_left_open_by_a_stop_closes_at_its_last_seen_time_on_the_next_start() {
    let (_dir, db) = db().await;
    let mut log = SessionLog::open(Some(Arc::clone(&db)), ME, 0).await;
    play(&mut log, Some((570, "Dota 2")), 0, 10).await;
    log.observe(Some((570, "Dota 2")), 10 * MIN + 10_000).await;
    drop(log); // the server stopped, the game still on
    let mut log = SessionLog::open(Some(Arc::clone(&db)), ME, 60 * MIN).await;
    assert_eq!(
        log.sessions(),
        [Session { app_id: 570, name: "Dota 2".into(), started_at: 0, last_seen: 10 * MIN, ended_at: Some(10 * MIN) }],
        "closed at the last-seen time written"
    );
    // Not seen for longer than the gap: the session ended when last seen (too short here, so dropped), and a new one starts.
    log.observe(Some((440, "TF2")), 61 * MIN).await;
    log.observe(Some((440, "TF2")), 61 * MIN + GAP + 1).await;
    let s = log.sessions();
    assert_eq!(s.len(), 2);
    assert_eq!((s[1].started_at, s[1].ended_at), (61 * MIN + GAP + 1, None));
}

#[tokio::test]
async fn without_a_database_sessions_run_in_memory() {
    let mut log = SessionLog::open(None, ME, 0).await;
    play(&mut log, Some((570, "Dota 2")), 0, 10).await;
    log.observe(None, 10 * MIN).await;
    assert_eq!(log.derived(10 * MIN, 0).session_minutes, Some(10));
}

#[tokio::test]
async fn a_public_profile_fills_every_group_and_never_shows_the_key() {
    let game = Arc::new(Mutex::new(Some((570, "Dota 2"))));
    let f = fake(public(Arc::clone(&game))).await;
    let (_dir, db) = db().await;
    let s = source(&f, Some(Arc::clone(&db)), on(), on());
    let now = now_ms();
    round(&s, now).await;
    assert_eq!(text_of(&s, "SteamAPI-Profile.player-name"), "Player One");
    assert_eq!(value_of(&s, "SteamAPI-Profile.steam-level"), 42.0);
    assert_eq!(value_of(&s, "SteamAPI-Social.friends-online"), 2.0);
    assert!(text_of(&s, "SteamAPI-Social.friends-activity").starts_with("Friend B, Online, ARC Raiders, "));
    assert_eq!(value_of(&s, "SteamAPI-Library.total-games"), 2.0);
    assert_eq!(text_of(&s, "SteamAPI-Library.most-played-recent"), "Dota 2");
    assert_eq!(value_of(&s, "SteamAPI-Session.current-game-playtime"), 263.4);
    assert_eq!(
        (value_of(&s, "SteamAPI-Achievements.achievements-unlocked"), text_of(&s, "SteamAPI-Achievements.latest-achievement")),
        (2.0, "Ten Wins".into())
    );
    assert_eq!(text_of(&s, "SteamAPI-Achievements.latest-achievement-icon"), "https://cdn.steamstatic.com/ten.jpg");
    assert_eq!(text_of(&s, "SteamAPI-News.current_game_news_title"), "News, for Dota");
    assert_eq!(text_of(&s, "SteamAPI-News.library-news").lines().count(), 2);
    assert_eq!(text_of(&s, "status"), "ok");
    // The key went to Steam in the query, and nowhere else.
    assert!(f.hits().iter().filter(|h| !h.contains("GetNewsForApp")).all(|h| h.contains(&format!("key={KEY}"))));
    assert!(!f.hits().iter().any(|h| h.contains("GetNewsForApp") && h.contains("key=")), "the news takes no key");
    let said = format!("{}{}", json!(*s.readings()), s.status());
    assert!(!said.contains(KEY) && !said.to_lowercase().contains(&KEY.to_lowercase()), "{said}");
    // The schema is kept in studio.db: the next achievements round asks Steam for the player's, not the schema again.
    let kept: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM steam_app_schema").fetch_one(db.pool()).await.unwrap();
    assert_eq!(kept, 1);
    round(&s, now + 61_000).await;
    assert_eq!((f.count("GetPlayerAchievements"), f.count("GetSchemaForGame")), (2, 1));
    // The owned games are kept 10 minutes; the level 15.
    assert_eq!((f.count("GetOwnedGames"), f.count("GetSteamLevel")), (1, 1));
    // Quitting the game: the last one shows, as the plugin's "Last Played Game".
    *game.lock().unwrap() = None;
    round(&s, now + 120_000).await;
    assert_eq!(text_of(&s, "SteamAPI-Profile.game-status-text"), "Last Played Game");
    assert_eq!(text_of(&s, "SteamAPI-Session.current-game"), "Dota 2");
}

#[tokio::test]
async fn a_private_profile_says_so_once_and_is_asked_again_only_every_ten_minutes() {
    let f = fake(Arc::new(|line: &str, _: &str| {
        if line.contains("GetPlayerSummaries") {
            return (200, me_body(None));
        }
        if line.contains("GetFriendList") {
            return (401, "<html>Unauthorized</html>".into());
        }
        if line.contains("GetOwnedGames") || line.contains("GetRecentlyPlayedGames") {
            return (200, json!({ "response": {} }).to_string());
        }
        (200, "{}".into())
    }))
    .await;
    let s = source(&f, None, on(), on());
    let now = now_ms();
    round(&s, now).await;
    assert_eq!(text_of(&s, "private"), "friends,games");
    assert_eq!(text_of(&s, "status"), "ok", "private is not an error");
    assert!(!s.readings().contains_key("steam.error"));
    assert!(!s.readings().keys().any(|k| k.contains("SteamAPI-Social.") || k.contains("total-games")));
    for t in [15_000, 45_000, 5 * MIN] {
        round(&s, now + t).await;
    }
    assert_eq!((f.count("GetFriendList"), f.count("GetOwnedGames")), (1, 1), "not every tick");
    round(&s, now + PRIVATE_EVERY).await;
    assert_eq!(f.count("GetFriendList"), 2);
}

#[tokio::test]
async fn a_429_backs_every_call_off_and_keeps_the_readings() {
    let limited = Arc::new(AtomicBool::new(false));
    let l = Arc::clone(&limited);
    let base = public(Arc::new(Mutex::new(None)));
    let f =
        fake(Arc::new(move |line: &str, body: &str| if l.load(Ordering::SeqCst) { (429, "{}".into()) } else { base(line, body) })).await;
    let s = source(&f, None, on(), on());
    let now = now_ms();
    round(&s, now).await;
    assert_eq!(text_of(&s, "SteamAPI-Profile.player-name"), "Player One");
    limited.store(true, Ordering::SeqCst);
    round(&s, now + 3_000).await;
    let after = f.hits().len();
    assert_eq!(text_of(&s, "status"), "limited");
    assert_eq!(text_of(&s, "SteamAPI-Profile.player-name"), "Player One", "the readings held stay");
    // Steam asked for 120 s (Retry-After): nothing goes before that.
    for t in [6_000, 60_000, 122_000] {
        round(&s, now + t).await;
    }
    assert_eq!(f.hits().len(), after, "no call while backing off");
    limited.store(false, Ordering::SeqCst);
    round(&s, now + 3_000 + 120_001).await;
    assert_eq!(text_of(&s, "status"), "ok");
}

#[tokio::test]
async fn a_refused_key_is_an_error_asked_about_again_after_ten_minutes() {
    let f = fake(Arc::new(|_: &str, _: &str| (403, "<html>Forbidden</html>".into()))).await;
    let s = source(&f, None, on(), on());
    let now = now_ms();
    round(&s, now).await;
    assert_eq!(text_of(&s, "status"), "error");
    assert!(text_of(&s, "error").contains("refused the Web API key"));
    round(&s, now + 5 * MIN).await;
    assert_eq!(f.hits().len(), 1);
    round(&s, now + REFUSED_RETRY).await;
    assert_eq!(f.hits().len(), 2);
}

#[tokio::test]
async fn nothing_is_read_while_no_placement_reads_steam_or_it_isnt_connected() {
    let f = fake(public(Arc::new(Mutex::new(None)))).await;
    let (connected, wanted) = (on(), Arc::new(AtomicBool::new(false)));
    let s = source(&f, None, Arc::clone(&connected), Arc::clone(&wanted));
    round(&s, now_ms()).await;
    assert!(f.hits().is_empty());
    wanted.store(true, Ordering::SeqCst);
    round(&s, now_ms()).await;
    assert!(!f.hits().is_empty());
    // Disconnected: the set is empty, so the widgets fall back to the plugin.
    connected.store(false, Ordering::SeqCst);
    round(&s, now_ms()).await;
    assert!(s.readings().is_empty());
}

#[tokio::test]
async fn a_custom_url_name_resolves_with_the_key_and_an_id_needs_no_call() {
    let f = fake(Arc::new(|line: &str, _: &str| {
        if line.contains("vanityurl=gaben") {
            return (200, json!({ "response": { "steamid": ME, "success": 1 } }).to_string());
        }
        (200, json!({ "response": { "success": 42 } }).to_string())
    }))
    .await;
    let s = source(&f, None, on(), on());
    assert_eq!(s.resolve(&format!("https://steamcommunity.com/profiles/{ME}"), None).await.as_deref(), Ok(ME));
    assert!(f.hits().is_empty());
    assert_eq!(s.resolve("https://steamcommunity.com/id/gaben/", None).await.as_deref(), Ok(ME));
    assert!(f.hits()[0].contains(&format!("key={KEY}")), "the saved key");
    assert_eq!(s.resolve("nobody", None).await.unwrap_err().0, 404);
    assert_eq!(s.resolve("two words", None).await.unwrap_err().0, 400);
    // Not connected and no key given: no call, a clear answer.
    let none = Steam::new(Options { credentials: Box::new(|| None), ..options_on(&f) });
    assert_eq!(none.resolve("gaben", None).await.unwrap_err().0, 400);
    assert_eq!(none.resolve("gaben", Some(KEY)).await.as_deref(), Ok(ME));
}

fn options_on(f: &Fake) -> Options {
    Options {
        enabled: true,
        endpoints: Endpoints::at(&f.base).unwrap(),
        spacing: Duration::ZERO,
        credentials: Box::new(|| Some(creds())),
        wanted: Box::new(|| true),
        detect: Box::new(steamid::Detected::default),
        db: None,
    }
}

/// Steam's answer to a sign-in, as the browser brings it back.
fn assertion(s: &Steam, url: &url::Url, claimed: &str) -> Vec<(String, String)> {
    let q: HashMap<String, String> = url.query_pairs().into_owned().collect();
    let return_to = q["openid.return_to"].clone();
    let state = url::Url::parse(&return_to).unwrap().query_pairs().find(|(k, _)| k == "state").unwrap().1.into_owned();
    [
        ("state", state.as_str()),
        ("openid.ns", "http://specs.openid.net/auth/2.0"),
        ("openid.mode", "id_res"),
        ("openid.op_endpoint", s.endpoints().openid.as_str()),
        ("openid.claimed_id", claimed),
        ("openid.identity", claimed),
        ("openid.return_to", return_to.as_str()),
        ("openid.response_nonce", "2026-12-02T10:00:00Z0"),
        ("openid.sig", "sig"),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_string(), v.to_string()))
    .collect()
}

#[tokio::test]
async fn a_sign_in_is_trusted_only_when_steam_confirms_it_and_its_state_is_used_once() {
    let valid = Arc::new(AtomicBool::new(false));
    let asked = Arc::new(AtomicUsize::new(0));
    let (v, a) = (Arc::clone(&valid), Arc::clone(&asked));
    let f = fake(Arc::new(move |line: &str, body: &str| {
        if line.starts_with("POST /openid/login") {
            a.fetch_add(1, Ordering::SeqCst);
            assert!(body.contains("openid.mode=check_authentication") && body.contains("openid.sig=sig"));
            return (200, format!("ns:http://specs.openid.net/auth/2.0\nis_valid:{}\n", v.load(Ordering::SeqCst)));
        }
        (404, String::new())
    }))
    .await;
    let s = Steam::new(options_on(&f));
    let claimed = format!("https://steamcommunity.com/openid/id/{ME}");
    // A forged assertion: Steam says it isn't its own.
    let url = s.signin(3922, 0);
    assert!(url.as_str().contains("openid.return_to=http%3A%2F%2F127.0.0.1%3A3922%2Fapi%2Fsteam%2Fcallback%3Fstate%3D"));
    let forged = assertion(&s, &url, &claimed);
    assert!(s.callback(&forged, 1).await.unwrap_err().contains("didn't confirm"));
    // The state is spent: the same answer again is refused before Steam is asked.
    valid.store(true, Ordering::SeqCst);
    assert!(s.callback(&forged, 2).await.unwrap_err().contains("isn't valid"));
    assert_eq!(asked.load(Ordering::SeqCst), 1);
    // A real one, for a fresh state.
    let url = s.signin(3922, 0);
    assert_eq!(s.callback(&assertion(&s, &url, &claimed), 3).await.as_deref(), Ok(ME));
    // An expired state, or a claimed id that isn't a Steam account, never reaches Steam.
    let url = s.signin(3922, 0);
    assert!(s.callback(&assertion(&s, &url, &claimed), openid::PENDING_MS + 1).await.is_err());
    let url = s.signin(3922, 0);
    assert!(s.callback(&assertion(&s, &url, "https://evil.example/openid/id/1"), 4).await.unwrap_err().contains("doesn't match"));
    assert_eq!(asked.load(Ordering::SeqCst), 2);
}

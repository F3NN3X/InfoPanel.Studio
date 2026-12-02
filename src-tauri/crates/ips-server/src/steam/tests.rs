// Steam: which config reads it, the queue's backoff, the readings of each group, private profiles, the session log with a
// clock the test holds, the sign-in through Steam and the key kept out of everything the server says. Every call goes to a
// local fake Steam (`Fake`); nothing here reaches the network or reads this PC's Steam client.

use std::collections::HashMap;
use std::sync::atomic::AtomicUsize;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use super::api::{Game, Post};
use super::readings::{readings, Snapshot};
use super::sessions::{Derived, Session, RESUME};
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
    // "not like this" answers back their group off on the same schedule
    assert_eq!([gate.strike(0), gate.strike(0), gate.strike(1)], [30_000, 60_000, 30_000]);
}

#[tokio::test]
async fn each_call_books_its_own_slot_so_two_callers_never_go_together() {
    let mut gate = Gate::default();
    let start = tokio::time::Instant::now();
    let first = gate.book(SPACING);
    let (second, third) = (gate.book(SPACING), gate.book(SPACING));
    assert!(first <= start + Duration::from_millis(50), "the first call never waits");
    assert_eq!((second - first, third - second), (SPACING, SPACING), "booked back to back, each a spacing apart");
    // Two calls at once on one source (the poller and a lookup): the second goes a spacing after the first.
    let f = fake(public(Arc::new(Mutex::new(None)))).await;
    let s = Steam::new(Options { spacing: Duration::from_millis(300), ..options_on(&f) });
    let began = tokio::time::Instant::now();
    let query = [("key", KEY), ("steamids", ME)];
    let (a, b) = tokio::join!(
        s.call("GetPlayerSummaries", "ISteamUser/GetPlayerSummaries/v2/", &query, 0),
        s.call("GetPlayerSummaries", "ISteamUser/GetPlayerSummaries/v2/", &query, 0)
    );
    assert!(a.is_ok() && b.is_ok());
    assert!(began.elapsed() >= Duration::from_millis(300));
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
    // Not seen for longer than `RESUME`: the session ended when last seen (too short here, so dropped), and a new one starts.
    log.observe(Some((440, "TF2")), 61 * MIN).await;
    log.observe(Some((440, "TF2")), 61 * MIN + RESUME + 1).await;
    let s = log.sessions();
    assert_eq!(s.len(), 2);
    assert_eq!((s[1].started_at, s[1].ended_at), (61 * MIN + RESUME + 1, None));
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
    let said = format!("{}{}", json!(*s.readings()), s.status(true));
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
    backs_off_on(429).await;
}

#[tokio::test]
async fn a_server_error_backs_every_call_off_and_keeps_the_readings() {
    backs_off_on(503).await;
}

async fn backs_off_on(status: u16) {
    let limited = Arc::new(AtomicBool::new(false));
    let l = Arc::clone(&limited);
    let base = public(Arc::new(Mutex::new(None)));
    let f =
        fake(Arc::new(move |line: &str, body: &str| if l.load(Ordering::SeqCst) { (status, "{}".into()) } else { base(line, body) })).await;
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
    // the wait counts from when the refused call came back: a moment after it was sent
    round(&s, now + 3_000 + 121_000).await;
    assert_eq!(text_of(&s, "status"), "ok");
}

#[tokio::test]
async fn a_refused_key_is_an_error_asked_about_again_on_the_backoff_and_clears_what_was_read() {
    let refused = Arc::new(AtomicBool::new(false));
    let r = Arc::clone(&refused);
    let base = public(Arc::new(Mutex::new(Some((570, "Dota 2")))));
    let f = fake(Arc::new(
        move |line: &str, body: &str| {
            if r.load(Ordering::SeqCst) {
                (403, "<html>Forbidden</html>".into())
            } else {
                base(line, body)
            }
        },
    ))
    .await;
    let s = source(&f, None, on(), on());
    let now = now_ms();
    round(&s, now).await;
    assert_eq!(text_of(&s, "SteamAPI-Profile.player-name"), "Player One");
    refused.store(true, Ordering::SeqCst);
    let before = f.hits().len();
    round(&s, now + 3_000).await;
    assert_eq!(text_of(&s, "status"), "error");
    assert!(s.status(true)["error"].as_str().is_some_and(|e| e.contains("refused the Web API key")));
    assert!(!s.readings().contains_key("steam.error"), "the words stay off the stream every LAN device reads");
    assert!(!s.readings().keys().any(|k| k.contains("SteamAPI-")), "nothing read with the refused key is shown");
    assert_eq!(f.hits().len(), before + 1, "every group stopped");
    for (t, calls) in [(3_000 + 29_000, 1), (3_000 + 30_000, 2), (3_000 + 30_000 + 59_000, 2), (3_000 + 30_000 + 60_000, 3)] {
        round(&s, now + t).await;
        assert_eq!(f.hits().len(), before + calls, "at {t}");
    }
    assert_eq!(s.status(true)["status"], "error");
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
        ("openid.assoc_handle", "1234567890"),
        ("openid.signed", "signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle"),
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

#[test]
fn service_health_and_an_fps_monitor_sending_to_the_island_read_steam() {
    assert!(referenced(&json!({ "profiles": [{ "placements": [{ "module": "ServiceHealth" }] }] })));
    let fps =
        |island: Value| json!({ "profiles": [{ "pinned": { "items": [{ "module": "FpsMonitor", "settings": { "island": island } }] } }] });
    assert!(referenced(&fps(json!(true))));
    assert!(!referenced(&fps(json!(false))), "its island off, an FPS Monitor reads no Steam");
    assert!(!referenced(&json!({ "profiles": [{ "placements": [{ "module": "FpsMonitor" }] }] })));
}

/// A source whose account and key the test changes as it goes.
fn switchable(f: &Fake, creds: Arc<Mutex<Credentials>>) -> Arc<Steam> {
    Steam::new(Options { credentials: Box::new(move || Some(creds.lock().unwrap().clone())), ..options_on(f) })
}

#[tokio::test]
async fn a_settings_save_keeps_the_backoff_and_only_a_new_key_lifts_a_refused_ones_wait() {
    let answer = Arc::new(Mutex::new(429_u16));
    let a = Arc::clone(&answer);
    let f = fake(Arc::new(move |_: &str, _: &str| (*a.lock().unwrap(), "{}".into()))).await;
    let account = Arc::new(Mutex::new(creds()));
    let s = switchable(&f, Arc::clone(&account));
    let now = now_ms();
    round(&s, now).await;
    assert_eq!(f.hits().len(), 1);
    // Another account saved while Steam asked to wait 120 s: the wait stands, and the new account's log opens.
    account.lock().unwrap().steam_id = FRIEND.into();
    s.reconfigure();
    round(&s, now + 1_000).await;
    assert_eq!(f.hits().len(), 1, "a save is no way around the backoff");
    assert_eq!(s.log.lock().await.as_ref().map(|l| l.steam_id().to_string()).as_deref(), Some(FRIEND));
    // Past it, the key is refused: another account with the same key waits too, a new key is asked about at once.
    *answer.lock().unwrap() = 403;
    round(&s, now + 121_000).await;
    assert_eq!((f.hits().len(), text_of(&s, "status")), (2, "error".into()));
    account.lock().unwrap().steam_id = ME.into();
    round(&s, now + 122_000).await;
    assert_eq!(f.hits().len(), 2, "the same refused key waits out its backoff");
    account.lock().unwrap().key = "FEDCBA9876543210FEDCBA9876543210".into();
    round(&s, now + 123_000).await;
    assert_eq!(f.hits().len(), 3, "a new key is tried now");
    assert!(f.hits()[2].contains("key=FEDCBA9876543210FEDCBA9876543210"));
}

#[tokio::test]
async fn a_player_summary_that_says_not_like_this_backs_off_instead_of_asking_every_tick() {
    let bodies: [(u16, &str); 3] = [(404, "{}"), (200, "<html>maintenance</html>"), (200, r#"{ "response": { "players": [] } }"#)];
    for (status, body) in bodies {
        let f = fake(Arc::new(move |line: &str, _: &str| {
            if line.contains("GetPlayerSummaries") {
                return (status, body.to_string());
            }
            (200, json!({ "response": {} }).to_string())
        }))
        .await;
        let s = source(&f, None, on(), on());
        let now = now_ms();
        round(&s, now).await;
        assert_eq!(text_of(&s, "status"), "error", "{status} {body}");
        for (t, calls) in [(3_000, 1), (29_000, 1), (30_000, 2), (89_000, 2), (90_000, 3)] {
            round(&s, now + t).await;
            assert_eq!(f.count("GetPlayerSummaries"), calls, "{status} {body} at {t}");
        }
    }
}

#[tokio::test]
async fn friends_and_library_answers_that_say_not_like_this_back_their_group_off() {
    let f = fake(Arc::new(|line: &str, _: &str| {
        if line.contains("GetPlayerSummaries") {
            return (200, me_body(None));
        }
        if line.contains("GetFriendList") {
            return (400, "{}".into());
        }
        if line.contains("GetOwnedGames") {
            return (200, "not json".into());
        }
        (200, json!({ "response": {} }).to_string())
    }))
    .await;
    let s = source(&f, None, on(), on());
    let now = now_ms();
    round(&s, now).await;
    round(&s, now + 15_000).await;
    assert_eq!((f.count("GetFriendList"), f.count("GetOwnedGames")), (1, 1), "not on their own cadence");
    round(&s, now + 30_000).await;
    assert_eq!((f.count("GetFriendList"), f.count("GetOwnedGames")), (2, 2));
    round(&s, now + 30_000 + 59_000).await;
    assert_eq!((f.count("GetFriendList"), f.count("GetOwnedGames")), (2, 2), "doubling");
    assert_eq!(text_of(&s, "status"), "ok", "the player summary still reads");
}

#[tokio::test]
async fn achievements_without_json_back_off_and_keep_nothing_stale() {
    let f = fake(Arc::new(|line: &str, body: &str| {
        if line.contains("GetPlayerAchievements") {
            return (200, "<html></html>".into());
        }
        public(Arc::new(Mutex::new(Some((570, "Dota 2")))))(line, body)
    }))
    .await;
    let s = source(&f, None, on(), on());
    let now = now_ms();
    round(&s, now).await;
    assert!(!s.readings().contains_key("steam.SteamAPI-Achievements.achievements-unlocked"), "nothing for the game shown");
    for (t, calls) in [(29_000, 1), (30_000, 2), (89_000, 2), (90_000, 3)] {
        round(&s, now + t).await;
        assert_eq!(f.count("GetPlayerAchievements"), calls, "at {t}");
    }
}

#[tokio::test]
async fn a_schema_is_kept_in_studio_db_for_a_week_and_in_memory_for_the_last_32_games() {
    let f = fake(public(Arc::new(Mutex::new(Some((570, "Dota 2")))))).await;
    let (_dir, db) = db().await;
    let now = now_ms();
    round(&source(&f, Some(Arc::clone(&db)), on(), on()), now).await;
    assert_eq!(f.count("GetSchemaForGame"), 1);
    // A new run (nothing in memory) reads studio.db's.
    let again = source(&f, Some(Arc::clone(&db)), on(), on());
    round(&again, now + 60_000).await;
    assert_eq!(f.count("GetSchemaForGame"), 1, "read back from studio.db");
    assert_eq!(text_of(&again, "SteamAPI-Achievements.latest-achievement"), "Ten Wins");
    // A week on, it is asked for again.
    assert!(sessions::cached_schema(&db, 570, now + sessions::SCHEMA_KEEP - 1).await.is_some());
    assert!(sessions::cached_schema(&db, 570, now + sessions::SCHEMA_KEEP + 1).await.is_none());
    round(&source(&f, Some(Arc::clone(&db)), on(), on()), now + sessions::SCHEMA_KEEP + 1).await;
    assert_eq!(f.count("GetSchemaForGame"), 2);
    // In memory: the last used last, 32 at most.
    for app in 1..=40 {
        again.hold_schema(app, now, json!({ "app": app }));
    }
    again.hold_schema(10, now, json!({ "app": 10 }));
    let held: Vec<u32> = lock(&again.state).schemas.iter().map(|(app, _, _)| *app).collect();
    assert_eq!(held.len(), 32);
    assert_eq!((held[0], held[31]), (9, 10), "the least used went first; a game used again moves last");
}

#[tokio::test]
async fn a_session_goes_on_through_a_gap_our_polling_left_and_splits_after_a_long_one() {
    let mut log = SessionLog::open(None, ME, 0).await;
    play(&mut log, Some((570, "Dota 2")), 0, 10).await;
    // 20 minutes unseen (a backoff, the PC asleep): its time stands still and it doesn't show as running.
    let d = log.derived(25 * MIN, 0);
    assert_eq!((d.session_minutes, d.running, d.today_minutes), (Some(10), false, 10));
    // The same game again within `RESUME`: the same session.
    play(&mut log, Some((570, "Dota 2")), 30, 40).await;
    assert_eq!(log.sessions().len(), 1);
    assert_eq!(log.derived(40 * MIN, 0).session_minutes, Some(40));
    // Unseen for longer than `RESUME`: it ended when last seen, and the same game again is a new session.
    log.observe(Some((570, "Dota 2")), 40 * MIN + RESUME + 1).await;
    let s = log.sessions();
    assert_eq!(s.iter().map(|s| (s.started_at, s.ended_at)).collect::<Vec<_>>(), [(0, Some(40 * MIN)), (40 * MIN + RESUME + 1, None)]);
    // Another game after a short gap: the first ended when last seen, not when the other was seen.
    let mut log = SessionLog::open(None, ME, 0).await;
    play(&mut log, Some((570, "Dota 2")), 0, 10).await;
    log.observe(Some((440, "TF2")), 20 * MIN).await;
    assert_eq!(log.sessions()[0].ended_at, Some(10 * MIN));
}

#[tokio::test]
async fn a_clock_stepped_back_neither_deletes_a_session_nor_moves_it_back() {
    let (_dir, db) = db().await;
    let mut log = SessionLog::open(Some(Arc::clone(&db)), ME, 0).await;
    play(&mut log, Some((570, "Dota 2")), 100, 110).await;
    // An hour back, still playing: nothing moves.
    log.observe(Some((570, "Dota 2")), 50 * MIN).await;
    assert_eq!(log.sessions()[0].last_seen, 110 * MIN);
    // Quitting with the clock still behind: it ends when last seen, not before it began, and is kept.
    log.observe(None, 51 * MIN).await;
    assert_eq!(
        log.sessions(),
        [Session { app_id: 570, name: "Dota 2".into(), started_at: 100 * MIN, last_seen: 110 * MIN, ended_at: Some(110 * MIN) }]
    );
    let kept: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM steam_sessions").fetch_one(db.pool()).await.unwrap();
    assert_eq!(kept, 1);
    assert_eq!(log.derived(52 * MIN, 0).session_minutes, Some(10));
}

#[test]
fn today_starts_at_local_midnight_through_a_daylight_saving_change() {
    let tz = jiff::tz::TimeZone::get("Europe/Oslo").unwrap();
    let ms = |at: &str| at.parse::<jiff::Timestamp>().unwrap().as_millisecond();
    // 29 March 2026 has 23 hours in Oslo: it starts at 23:00 UTC (CET) and the next day at 22:00 UTC (CEST).
    assert_eq!(readings::midnight(ms("2026-03-29T12:00:00Z"), &tz), ms("2026-03-28T23:00:00Z"));
    assert_eq!(readings::midnight(ms("2026-03-29T21:59:59Z"), &tz), ms("2026-03-28T23:00:00Z"));
    assert_eq!(readings::midnight(ms("2026-03-29T22:00:00Z"), &tz), ms("2026-03-29T22:00:00Z"));
    // and back: 25 October 2026 has 25 hours
    assert_eq!(readings::midnight(ms("2026-10-25T23:30:00Z"), &tz), ms("2026-10-25T23:00:00Z"));
    assert_eq!(readings::midnight(ms("2026-10-25T22:59:00Z"), &tz), ms("2026-10-24T22:00:00Z"));
}

#[tokio::test]
async fn todays_play_counts_from_local_midnight_when_a_session_runs_across_it() {
    let tz = jiff::tz::TimeZone::get("Europe/Oslo").unwrap();
    let start = "2026-03-29T21:30:00Z".parse::<jiff::Timestamp>().unwrap().as_millisecond() / MIN;
    let mut log = SessionLog::open(None, ME, 0).await;
    play(&mut log, Some((570, "Dota 2")), start, start + 60).await;
    let now = (start + 60) * MIN;
    let d = log.derived(now, readings::midnight(now, &tz));
    assert_eq!((d.session_minutes, d.today_minutes), (Some(60), 30), "the half hour after midnight is today's");
}

#[tokio::test]
async fn nothing_reading_steam_pauses_the_readings_and_a_restart_after_a_long_pause_starts_a_new_session() {
    let f = fake(public(Arc::new(Mutex::new(Some((570, "Dota 2")))))).await;
    let wanted = on();
    let s = source(&f, None, on(), Arc::clone(&wanted));
    let now = now_ms();
    round(&s, now).await;
    round(&s, now + 3_000).await;
    assert_eq!(text_of(&s, "status"), "ok");
    wanted.store(false, Ordering::SeqCst);
    round(&s, now + 6_000).await;
    assert_eq!(s.readings().keys().collect::<Vec<_>>(), ["steam.status"]);
    assert_eq!((text_of(&s, "status"), s.status(true)["status"].clone()), ("paused".into(), json!("paused")));
    let calls = f.hits().len();
    round(&s, now + 30 * MIN).await;
    assert_eq!(f.hits().len(), calls, "nothing is asked while paused");
    // An hour on, read again: everything is asked for at once, and the game still on is a new session.
    wanted.store(true, Ordering::SeqCst);
    round(&s, now + 60 * MIN).await;
    assert_eq!(text_of(&s, "status"), "ok");
    assert!(f.count("GetFriendList") >= 2 && f.count("GetOwnedGames") >= 2);
    let log = s.log.lock().await;
    let sessions = log.as_ref().unwrap().sessions();
    assert_eq!(sessions.iter().map(|x| (x.started_at - now, x.ended_at.map(|e| e - now))).collect::<Vec<_>>(), [(60 * MIN, None)]);
}

#[tokio::test]
async fn a_long_friends_round_lets_the_player_summary_in_so_its_cadence_holds() {
    let base = public(Arc::new(Mutex::new(None)));
    let f = fake(Arc::new(move |line: &str, body: &str| {
        if line.contains("GetFriendList") {
            let friends: Vec<Value> = (0..500_u64).map(|i| json!({ "steamid": (76_561_197_960_300_000 + i).to_string() })).collect();
            return (200, json!({ "friendslist": { "friends": friends } }).to_string());
        }
        base(line, body)
    }))
    .await;
    let s = Steam::new(Options { spacing: Duration::from_millis(700), ..options_on(&f) });
    let now = now_ms();
    s.refresh(now).await;
    s.poll_player(&creds(), now).await;
    s.poll_social(&creds(), now).await;
    // the round takes about 5 s at this spacing: one player summary or more went between the friends' calls
    assert!(f.count(&format!("steamids={ME}&")) >= 2, "the player summary went between the friends' calls");
    s.publish(now).await;
    assert_eq!(value_of(&s, "SteamAPI-Social.total-friends"), 500.0);
}

#[tokio::test]
async fn a_custom_url_lookup_goes_one_at_a_time_and_not_in_a_loop() {
    let f = fake(Arc::new(|_: &str, _: &str| (200, json!({ "response": { "steamid": ME, "success": 1 } }).to_string()))).await;
    let s = Steam::new(Options { spacing: Duration::from_millis(200), ..options_on(&f) });
    let (a, b) = tokio::join!(s.resolve("gaben", None), s.resolve("gaben", None));
    assert_eq!([a.is_ok(), b.is_ok()].iter().filter(|ok| **ok).count(), 1, "one at a time");
    assert_eq!(s.resolve("gaben", None).await.unwrap_err().0, 429, "and not right after another");
    assert_eq!(f.hits().len(), 1);
    // a pasted SteamID64 needs no lookup, so no wait
    assert_eq!(s.resolve(ME, None).await.as_deref(), Ok(ME));
}

#[tokio::test]
async fn the_account_and_the_last_error_are_said_only_to_this_computer() {
    let f = fake(Arc::new(|_: &str, _: &str| (403, "{}".into()))).await;
    let s = source(&f, None, on(), on());
    round(&s, now_ms()).await;
    let lan = s.status(false);
    assert!(lan.get("steamId").is_none() && lan.get("error").is_none() && lan.get("player").is_none(), "{lan}");
    assert_eq!(lan["status"], "error");
    let here = s.status(true);
    assert_eq!(here["steamId"], ME);
    assert!(here["error"].as_str().is_some_and(|e| e.contains("refused")));
}

#[tokio::test]
async fn a_key_refused_in_the_middle_of_a_round_stops_it_and_nothing_fills_in_again() {
    let summaries = Arc::new(AtomicUsize::new(0));
    let n = Arc::clone(&summaries);
    let base = public(Arc::new(Mutex::new(None)));
    let f = fake(Arc::new(move |line: &str, body: &str| {
        if line.contains("GetFriendList") {
            let friends: Vec<Value> = (0..500_u64).map(|i| json!({ "steamid": (76_561_197_960_300_000 + i).to_string() })).collect();
            return (200, json!({ "friendslist": { "friends": friends } }).to_string());
        }
        // the player's first summary answers, the next one (between the friends' calls) is refused
        if line.contains(&format!("steamids={ME}&")) && n.fetch_add(1, Ordering::SeqCst) > 0 {
            return (403, "{}".into());
        }
        base(line, body)
    }))
    .await;
    let s = Steam::new(Options { spacing: Duration::from_millis(700), ..options_on(&f) });
    let now = now_ms();
    s.refresh(now).await;
    s.poll_player(&creds(), now).await;
    s.poll_social(&creds(), now).await;
    s.publish(now).await;
    assert_eq!(summaries.load(Ordering::SeqCst), 2, "refused between the friends' calls");
    assert!(f.count("GetPlayerSummaries") < 2 + 5, "the friends' calls after the refusal never went");
    assert!(!s.readings().keys().any(|k| k.contains("SteamAPI-")), "{:?}", s.readings().keys().collect::<Vec<_>>());
    assert_eq!(text_of(&s, "status"), "error");
    // a lookup with another key still goes
    assert_eq!(s.resolve("gaben", Some("FEDCBA9876543210FEDCBA9876543210")).await.unwrap_err().0, 502, "asked, and the fake has no answer");
    assert_eq!(f.count("ResolveVanityURL"), 1);
}

#[tokio::test]
async fn one_odd_answer_after_good_ones_keeps_what_is_held_on_the_stream() {
    let odd = Arc::new(AtomicBool::new(false));
    let o = Arc::clone(&odd);
    let base = public(Arc::new(Mutex::new(Some((570, "Dota 2")))));
    let f = fake(Arc::new(move |line: &str, body: &str| {
        if o.load(Ordering::SeqCst) && line.contains(&format!("steamids={ME}&")) {
            return (404, "{}".into());
        }
        base(line, body)
    }))
    .await;
    let s = source(&f, None, on(), on());
    let now = now_ms();
    round(&s, now).await;
    odd.store(true, Ordering::SeqCst);
    round(&s, now + 3_000).await;
    assert_eq!(text_of(&s, "status"), "error");
    assert_eq!(text_of(&s, "SteamAPI-Profile.player-name"), "Player One", "the widgets keep Studio's readings");
    assert!(!s.readings().contains_key("steam.error"));
}

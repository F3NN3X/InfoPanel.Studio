// Steam, fetched here: the InfoPanel SteamAPI plugin's readings without the plugin. The user connects Steam once in Settings ›
// Connections (a Web API key, sealed by the vault, and an account: detected from the Steam client, signed in through Steam, or
// pasted), and the server polls the Web API for it; the widgets read `steam.` first and the plugin's keys after
// (src/widgets/shared/steam-data.ts). SteamGridDB and the plugin's local image server are not ported: the images are Steam's CDN
// addresses, which the page loads through /api/image-proxy like any other.
//
// One task, one queue: every call books its slot `SPACING` (1.1 s, the plugin's) after the one before (`Gate::book`, under the
// lock, so the poller and a lookup never share one), so the groups never burst together. The groups and how often (the plugin's
// cadences): the player summary every 3 s (and the Steam level every 15 min), friends every 15 s, the library every 45 s (the
// owned games every 10 min), the achievements of the game shown every 60 s, the news of the games played lately every 30 min or
// when the games change. A long round (hundreds of friends, five games' news) lets the player summary in between its calls, so
// its 3 s holds. A 429, a 5xx or no answer at all backs every call off from `BACKOFF_FIRST`, doubling to `BACKOFF_MAX` (or
// Steam's Retry-After); the readings already held stay. An answer that says "not like this" (a refused key, a 400 or 404, no
// JSON, no such profile) backs its group off on the same schedule; a refused key stops every group and clears the readings
// until a new key is saved or the wait is over. What the key may not see (a private library or friends list) is the reading
// `steam.private`, asked about again every `PRIVATE_EVERY`, never an error a tick. The queue's clock outlives a settings save.
//
// Which readings: only while a stored placement reads Steam (one of `READERS`, an FPS Monitor sending to the island, or a key
// under `steam.`; the config is read again after every save, as weather's places are) and Steam is connected. Not connected,
// the set is empty and the widgets fall back to the plugin; connected but read by nothing, only `steam.status` (`paused`).
// Sessions (steam/sessions.rs) go to studio.db when there is one.
//
// The key: in the `key=` query only, to Steam's hosts only (`guarded_net::check_listed`). A URL is never logged, never put in an
// error (guarded_net's `describe` leaves it out) and never answered; the studio sees `hasKey`.
//
// GET  /api/steam            the source's state: connected, status, what is private, the calls made; the account, the
//                            player's name and the last error to this computer only (or with remote editing on)
// GET  /api/steam/accounts   the Steam client's accounts on this PC (this computer only, or with remote editing on)
// POST /api/steam/resolve    `{ input, key? }` → `{ steamId }`: a pasted profile address, SteamID64 or custom URL name
// POST /api/steam/signin     `{ authUrl }`: "Sign in through Steam" (OpenID, steam/openid.rs)
// GET  /api/steam/callback   where Steam sends the browser back (this computer only)
// GET  /events/steam?prefix= the readings
//
// The switch: `STEAM=off` (or `0`) fetches nothing. A debug build reads `STEAM_BASE_URL` (a local fake Steam for the tests).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use jiff::tz::TimeZone;
use serde_json::{json, Value};
use tokio::sync::{watch, Notify};
use tokio::task::JoinHandle;

use crate::config::now_ms;
use crate::db::Db;
use crate::supervisor;
use crate::weather::Readings;

pub mod api;
pub mod openid;
pub mod readings;
pub mod routes;
pub mod sessions;
pub mod settings;
pub mod steamid;

pub use api::Endpoints;
use api::{AchievementsAnswer, Player};
use readings::{AchievementsView, Snapshot};
use sessions::SessionLog;

/// The readings' namespace.
pub const NAMESPACE: &str = "steam.";
/// The built-in widgets that read Steam: a stored placement of one keeps the poller running. tests/widgets/steam-readers.test.ts
/// checks the list against the widgets that read `steam.`.
pub const READERS: &[&str] = &[
    "Achievements",
    "GameSpotlight",
    "PlaytimeShare",
    "ServiceHealth",
    "SteamFriends",
    "SteamGame",
    "SteamLibrary",
    "SteamNews",
    "SteamProfile",
];
/// The widgets whose island source reads Steam (the game's name): a placement of one with "Send to island" on keeps it running.
/// The same test checks it against the island sources that read `steam.`.
pub const ISLAND_READERS: &[&str] = &["FpsMonitor"];

/// The least time between two calls, any kind (the plugin's 1.1 s).
pub const SPACING: Duration = Duration::from_millis(1100);
const PLAYER_EVERY: i64 = 3_000;
const SOCIAL_EVERY: i64 = 15_000;
const LIBRARY_EVERY: i64 = 45_000;
const ACHIEVEMENTS_EVERY: i64 = 60_000;
const NEWS_EVERY: i64 = 30 * 60_000;
/// How long the Steam level and the owned games are kept before they are asked for again.
const LEVEL_KEEP: i64 = 15 * 60_000;
const OWNED_KEEP: i64 = 10 * 60_000;
/// A private library or friends list is asked about again this often.
pub const PRIVATE_EVERY: i64 = 10 * 60_000;
/// The first wait after a 429, a server error, no answer or an answer that says "not like this", doubling to the last.
pub const BACKOFF_FIRST: i64 = 30_000;
pub const BACKOFF_MAX: i64 = 15 * 60_000;
/// The connection and whether Steam is read are checked again this often (and after every save).
const RECHECK: Duration = Duration::from_secs(60);
const FETCH_TIMEOUT: Duration = Duration::from_secs(15);
/// The largest answer read: a big library or a schema with hundreds of achievements is a few hundred KB.
const ANSWER_MAX_BYTES: usize = 4 * 1024 * 1024;
/// Friends' summaries per call (Steam's limit), and the most friends read.
const FRIENDS_PER_CALL: usize = 100;
const FRIENDS_MAX: usize = 500;
/// The recently played games whose news is read.
const NEWS_GAMES: usize = 5;
/// The achievement schemas held in memory (studio.db keeps every one).
const SCHEMAS_HELD: usize = 32;
/// A custom URL name is looked up one at a time, and at most once in this many of the queue's slots.
const RESOLVE_SLOTS: u32 = 3;

/// The account and its key, as the poller uses them. Never printed with the key.
#[derive(Clone, PartialEq)]
pub struct Credentials {
    pub steam_id: String,
    pub key: String,
}

impl std::fmt::Debug for Credentials {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Credentials").field("steam_id", &self.steam_id).finish_non_exhaustive()
    }
}

/// The connection the stored settings make: an account and a key that opens, or none.
pub fn credentials_of(s: &settings::SteamSettings) -> Option<Credentials> {
    let key = s.key()?;
    steamid::is_steam_id64(&s.steam_id).then(|| Credentials { steam_id: s.steam_id.clone(), key })
}

/// Whether the stored config reads Steam: a placement of one of `READERS`, or any value naming a key under `steam.` (a sensor
/// an InfoPanel item or a panel is bound to).
pub fn referenced(config: &Value) -> bool {
    let mut stack = vec![config];
    while let Some(v) = stack.pop() {
        match v {
            Value::Array(items) => stack.extend(items.iter()),
            Value::Object(o) => {
                let module = o.get("module").and_then(Value::as_str).unwrap_or("");
                if READERS.contains(&module) {
                    return true;
                }
                if ISLAND_READERS.contains(&module) && o.get("settings").and_then(|s| s.get("island")) == Some(&Value::Bool(true)) {
                    return true;
                }
                stack.extend(o.values());
            }
            Value::String(s) if s.starts_with(NAMESPACE) => return true,
            _ => {}
        }
    }
    false
}

/// The wait after `failures` refused or failed calls in a row (ms).
pub fn backoff(failures: u32) -> i64 {
    BACKOFF_FIRST.saturating_mul(1 << failures.saturating_sub(1).min(16)).min(BACKOFF_MAX)
}

/// The queue's clock: the slot the last call booked (monotonic, for the spacing), until when every call waits (ms, after a
/// 429, a server error or no answer), the "not like this" answers in a row by group, and until when a refused key waits.
#[derive(Debug, Default)]
pub struct Gate {
    last: Option<tokio::time::Instant>,
    pub blocked_until: i64,
    pub failures: u32,
    pub strikes: [u32; 5],
    pub refused_until: i64,
}

impl Gate {
    /// Books the next call's slot: `spacing` after the last one booked, or now. Called under the state's lock, so two callers
    /// never book the same slot.
    pub fn book(&mut self, spacing: Duration) -> tokio::time::Instant {
        let now = tokio::time::Instant::now();
        let slot = self.last.map_or(now, |at| (at + spacing).max(now));
        self.last = Some(slot);
        slot
    }

    /// Until when nothing is asked (ms).
    pub fn closed_until(&self) -> i64 {
        self.blocked_until.max(self.refused_until)
    }

    /// Group `i` was answered "not like this" once more: how long it waits before asking again (ms).
    pub fn strike(&mut self, i: usize) -> i64 {
        self.strikes[i] = self.strikes[i].saturating_add(1);
        backoff(self.strikes[i])
    }

    /// Steam answered: the backoff is over.
    pub fn answered(&mut self) {
        self.failures = 0;
        self.blocked_until = 0;
    }

    /// Steam refused (429), failed (5xx) or did not answer at `now`: every call waits, longer each time, and at least as long
    /// as Steam asked.
    pub fn refused(&mut self, now: i64, retry_after: Option<Duration>) {
        self.failures += 1;
        let asked = retry_after.map_or(0, |d| (d.as_millis() as i64).min(BACKOFF_MAX));
        self.blocked_until = now + backoff(self.failures).max(asked);
    }
}

/// Why a call has no answer to read.
#[derive(Debug, PartialEq)]
pub enum CallError {
    /// Backing off (a 429, a 5xx, no answer): the readings held stay.
    Limited(String),
    /// Steam refused the key: the round stops, so nothing fills in again what the refusal cleared.
    Refused,
}

/// The groups, in the order a tie is broken.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Group {
    Player,
    Social,
    Library,
    Achievements,
    News,
}

const GROUPS: [Group; 5] = [Group::Player, Group::Social, Group::Library, Group::Achievements, Group::News];

impl Group {
    /// Its place in `GROUPS` (and in `State::due`, `Gate::strikes`).
    fn index(self) -> usize {
        GROUPS.iter().position(|g| *g == self).unwrap_or(0)
    }
}

struct State {
    creds: Option<Credentials>,
    wanted: bool,
    snapshot: Snapshot,
    /// When each group is next due (ms), in `GROUPS` order.
    due: [i64; 5],
    level_at: Option<i64>,
    owned_at: Option<i64>,
    /// The game shown and the recent games the news was read for.
    news_for: Option<(Option<u32>, Vec<u32>)>,
    /// Schemas fetched this run: app id, when (ms), the schema; the last used last, `SCHEMAS_HELD` at most.
    schemas: Vec<(u32, i64, Value)>,
    gate: Gate,
    calls: u64,
    /// The last error logged, so a lasting one is logged once.
    logged: Option<String>,
}

impl State {
    fn new() -> Self {
        Self {
            creds: None,
            wanted: false,
            snapshot: Snapshot { status: "waiting", ..Snapshot::default() },
            due: [0; 5],
            level_at: None,
            owned_at: None,
            news_for: None,
            schemas: Vec::new(),
            gate: Gate::default(),
            calls: 0,
            logged: None,
        }
    }

    fn due_in(&mut self, group: Group, at: i64) {
        self.due[group.index()] = at;
    }

    /// Group `group` was answered "not like this": it asks again after its backoff.
    fn strike(&mut self, group: Group, now: i64) {
        let wait = self.gate.strike(group.index());
        self.due_in(group, now + wait);
    }

    /// Steam refused the key: nothing is asked until the backoff is over or a new key is saved, and nothing held is shown (the
    /// sessions stop counting with the player summary).
    fn refused(&mut self, now: i64, error: String) {
        let wait = self.gate.strike(Group::Player.index());
        self.gate.refused_until = now + wait;
        self.due = [now + wait; 5];
        self.snapshot = Snapshot { status: "error", error: Some(error), ..Snapshot::default() };
        (self.level_at, self.owned_at, self.news_for) = (None, None, None);
    }

    fn set_private(&mut self, what: &'static str, private: bool) {
        self.snapshot.private.retain(|p| *p != what);
        if private {
            self.snapshot.private.push(what);
            self.snapshot.private.sort_unstable();
        }
    }
}

/// How the source is built: the tests swap the endpoints, the spacing, the settings, the config and the detection.
pub struct Options {
    pub enabled: bool,
    pub endpoints: Endpoints,
    pub spacing: Duration,
    pub credentials: Box<dyn Fn() -> Option<Credentials> + Send + Sync>,
    pub wanted: Box<dyn Fn() -> bool + Send + Sync>,
    pub detect: Box<dyn Fn() -> steamid::Detected + Send + Sync>,
    pub db: Option<Arc<Db>>,
}

pub struct Steam {
    options: Options,
    tz: TimeZone,
    state: Mutex<State>,
    log: tokio::sync::Mutex<Option<SessionLog>>,
    pending: Mutex<Option<openid::Pending>>,
    /// A custom URL name lookup under way, and when the last began: one at a time, `RESOLVE_SLOTS` slots apart.
    lookup: tokio::sync::Semaphore,
    looked_up: Mutex<Option<tokio::time::Instant>>,
    map: watch::Sender<Arc<Readings>>,
    dirty: AtomicBool,
    wake: Notify,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Steam's Retry-After, in seconds.
fn retry_after(headers: &reqwest::header::HeaderMap) -> Option<Duration> {
    headers.get("retry-after")?.to_str().ok()?.trim().parse::<u64>().ok().map(Duration::from_secs)
}

impl Steam {
    pub fn new(options: Options) -> Arc<Self> {
        Arc::new(Self {
            options,
            tz: TimeZone::system(),
            state: Mutex::new(State::new()),
            log: tokio::sync::Mutex::new(None),
            pending: Mutex::new(None),
            lookup: tokio::sync::Semaphore::new(1),
            looked_up: Mutex::new(None),
            map: watch::channel(Arc::new(Readings::new())).0,
            dirty: AtomicBool::new(true),
            wake: Notify::new(),
        })
    }

    /// `STEAM=off` (or `0`) is the switch.
    pub fn enabled_from_env() -> bool {
        !matches!(std::env::var("STEAM").ok().as_deref(), Some("off" | "0"))
    }

    pub fn enabled(&self) -> bool {
        self.options.enabled
    }

    pub fn endpoints(&self) -> &Endpoints {
        &self.options.endpoints
    }

    /// The settings or the config were saved: read them again now.
    pub fn reconfigure(&self) {
        self.dirty.store(true, Ordering::SeqCst);
        self.wake.notify_one();
    }

    /// The readings now.
    pub fn readings(&self) -> Arc<Readings> {
        self.map.borrow().clone()
    }

    pub(crate) fn subscribe(&self) -> watch::Receiver<Arc<Readings>> {
        self.map.subscribe()
    }

    /// The Steam client's accounts on this PC.
    pub fn detect(&self) -> steamid::Detected {
        (self.options.detect)()
    }

    /// Reads the connection and the config again. A new account or key starts over: nothing held is kept, and the session log
    /// is the new account's (the old one's running session closed). The queue's clock stays (a save is no way around a
    /// backoff); a new key lifts a refused key's wait.
    pub async fn refresh(&self, now: i64) {
        let creds = if self.options.enabled { (self.options.credentials)() } else { None };
        let wanted = creds.is_some() && (self.options.wanted)();
        let account_changed = {
            let mut st = lock(&self.state);
            let account_changed = st.creds.as_ref().map(|c| &c.steam_id) != creds.as_ref().map(|c| &c.steam_id);
            if st.creds != creds {
                let new_key = st.creds.as_ref().map(|c| &c.key) != creds.as_ref().map(|c| &c.key);
                let (calls, mut gate) = (st.calls, std::mem::take(&mut st.gate));
                if new_key {
                    gate.refused_until = 0;
                }
                *st = State { calls, gate, ..State::new() };
                st.due = [now.max(st.gate.refused_until); 5];
            }
            st.creds = creds.clone();
            st.wanted = wanted;
            account_changed
        };
        if account_changed {
            let mut log = self.log.lock().await;
            if let Some(old) = log.as_mut() {
                old.observe(None, now).await;
            }
            *log = match &creds {
                Some(c) => Some(SessionLog::open(self.options.db.clone(), &c.steam_id, now).await),
                None => None,
            };
        }
    }

    /// Runs the group that is due, if any, and says how long until the next one is (zero: another is due now).
    pub async fn step(&self, now: i64) -> Duration {
        let (group, creds) = {
            let st = lock(&self.state);
            let Some(creds) = st.creds.clone().filter(|_| st.wanted) else { return RECHECK };
            if st.gate.closed_until() > now {
                return Duration::from_millis((st.gate.closed_until() - now) as u64);
            }
            let (i, at) = st.due.iter().enumerate().min_by_key(|(_, at)| **at).map_or((0, now), |(i, at)| (i, *at));
            if at > now {
                return Duration::from_millis((at - now) as u64);
            }
            (GROUPS[i], creds)
        };
        match group {
            Group::Player => self.poll_player(&creds, now).await,
            Group::Social => self.poll_social(&creds, now).await,
            Group::Library => self.poll_library(&creds, now).await,
            Group::Achievements => self.poll_achievements(&creds, now).await,
            Group::News => self.poll_news(&creds, now).await,
        }
        Duration::ZERO
    }

    /// One call to the Web API: in the slot it books, unless the queue is backing off by then or the key was refused (any
    /// call but one carrying another key, a lookup's). Any status but a 429 or a 5xx is the caller's to read, with the answer's JSON (null when it is not JSON). `method` names it in an error; the URL never
    /// does. `now` is when the caller began; the time spent waiting and asking is added to it.
    async fn call(&self, method: &str, path: &str, query: &[(&str, &str)], now: i64) -> Result<(u16, Value), CallError> {
        let began = tokio::time::Instant::now();
        let slot = lock(&self.state).gate.book(self.options.spacing);
        tokio::time::sleep_until(slot).await;
        {
            let mut st = lock(&self.state);
            let at = now + began.elapsed().as_millis() as i64;
            let other_key = query.iter().any(|(k, v)| *k == "key" && st.creds.as_ref().is_none_or(|c| c.key != *v));
            if st.gate.refused_until > at && !other_key {
                return Err(CallError::Refused);
            }
            if st.gate.blocked_until > at {
                return Err(CallError::Limited(format!("{method}: waiting after Steam asked to slow down")));
            }
            st.calls += 1;
        }
        let url = self.options.endpoints.method(path, query);
        let ua = format!("InfoPanel-Studio/{}", crate::env::version());
        let fetch = async {
            self.options.endpoints.client.check_listed(&url, &self.options.endpoints.hosts).await?;
            self.options.endpoints.client.get(&url, &[("Accept", "application/json"), ("User-Agent", &ua)], ANSWER_MAX_BYTES).await
        };
        let fetched = tokio::time::timeout(FETCH_TIMEOUT, fetch).await.unwrap_or_else(|_| Err("timed out".into()));
        let now = now + began.elapsed().as_millis() as i64;
        let mut st = lock(&self.state);
        match fetched {
            Ok(f) if f.status == 429 || f.status >= 500 => {
                st.gate.refused(now, retry_after(&f.headers));
                Err(CallError::Limited(if f.status == 429 {
                    format!("{method}: Steam asked to slow down (HTTP 429)")
                } else {
                    format!("{method}: Steam answered HTTP {}", f.status)
                }))
            }
            Ok(f) => {
                st.gate.answered();
                Ok((f.status, serde_json::from_slice(&f.body).unwrap_or(Value::Null)))
            }
            Err(message) => {
                st.gate.refused(now, None);
                Err(CallError::Limited(format!("{method}: {message}")))
            }
        }
    }

    /// A call that went unanswered: backing off is the status; a refused key has said so already.
    fn failed(&self, e: CallError) {
        if let CallError::Limited(why) = e {
            self.report("limited", Some(why));
        }
    }

    /// The status and error the readings carry (the player's poll and the queue's backoff set them); a new error is logged.
    fn report(&self, status: &'static str, error: Option<String>) {
        let error = error.map(|e| self.scrub(e));
        if let Some(e) = &error {
            self.note(e.clone());
        }
        let mut st = lock(&self.state);
        st.snapshot.status = status;
        st.snapshot.error = error;
    }

    /// Logs an error once: the same one again (a lasting failure, every few seconds) is not logged again.
    fn note(&self, error: String) {
        let error = self.scrub(error);
        let mut st = lock(&self.state);
        if st.logged.as_ref() != Some(&error) {
            log::warn!(target: "server", "Steam: {error}");
            st.logged = Some(error);
        }
    }

    /// Belt and braces: nothing Steam sent back may carry the key out (no message is built from an answer's body, nor a URL).
    fn scrub(&self, text: String) -> String {
        match lock(&self.state).creds.as_ref().map(|c| c.key.clone()).filter(|k| !k.is_empty()) {
            Some(key) => text.replace(&key, "***"),
            None => text,
        }
    }

    /// The player summary (and the level when it is due): the profile, the game being played, the session.
    async fn poll_player(&self, creds: &Credentials, now: i64) {
        lock(&self.state).due_in(Group::Player, now + PLAYER_EVERY);
        let query = [("key", creds.key.as_str()), ("steamids", creds.steam_id.as_str())];
        let refusal = match self.call("GetPlayerSummaries", "ISteamUser/GetPlayerSummaries/v2/", &query, now).await {
            Err(e) => return self.failed(e),
            Ok((401 | 403, _)) => {
                let why = "Steam refused the Web API key. Check it at steamcommunity.com/dev/apikey and save it again.".to_string();
                self.note(why.clone());
                return lock(&self.state).refused(now, why);
            }
            Ok((status, _)) if !(200..300).contains(&status) => format!("GetPlayerSummaries: Steam answered HTTP {status}"),
            Ok((_, Value::Null)) => "GetPlayerSummaries: Steam's answer wasn't JSON".to_string(),
            Ok((_, body)) => match api::parse_players(&body).into_iter().find(|p| p.steam_id == creds.steam_id) {
                Some(player) => return self.player_seen(creds, player, now).await,
                None => "Steam has no profile for this SteamID.".to_string(),
            },
        };
        lock(&self.state).strike(Group::Player, now);
        self.report("error", Some(refusal));
    }

    /// The player summary answered: the session log sees the game, and the level is asked for when it is due.
    async fn player_seen(&self, creds: &Credentials, player: Player, now: i64) {
        let playing = player.game.clone();
        {
            let mut log = self.log.lock().await;
            if let Some(log) = log.as_mut() {
                log.observe(playing.as_ref().map(|(app, name)| (*app, name.as_str())), now).await;
            }
        }
        let level_due = {
            let mut st = lock(&self.state);
            st.gate.strikes[Group::Player.index()] = 0;
            let was = st.snapshot.player.as_ref().and_then(|p| p.game.as_ref().map(|g| g.0));
            if was != playing.as_ref().map(|g| g.0) {
                // another game: its achievements and news now
                st.due_in(Group::Achievements, now);
                st.due_in(Group::News, now);
            }
            st.snapshot.player = Some(player);
            st.level_at.is_none_or(|at| now - at >= LEVEL_KEEP)
        };
        self.report("ok", None);
        if level_due {
            let query = [("key", creds.key.as_str()), ("steamid", creds.steam_id.as_str())];
            if let Ok((200, body)) = self.call("GetSteamLevel", "IPlayerService/GetSteamLevel/v1/", &query, now).await {
                let mut st = lock(&self.state);
                st.snapshot.level = api::parse_level(&body).or(st.snapshot.level);
                st.level_at = Some(now);
            }
        }
    }

    /// Between the calls of a long round (`began`: when it started, wall clock and monotonic): the player summary when it is
    /// due, so its 3 s holds. The time now.
    async fn between(&self, creds: &Credentials, began: (i64, tokio::time::Instant)) -> i64 {
        let now = began.0 + began.1.elapsed().as_millis() as i64;
        let due = {
            let st = lock(&self.state);
            st.due[Group::Player.index()] <= now && st.gate.closed_until() <= now
        };
        if due {
            self.poll_player(creds, now).await;
        }
        now
    }

    /// Group `group` was answered "not like this": noted, and asked again after its backoff.
    fn strike(&self, group: Group, now: i64, why: String) {
        lock(&self.state).strike(group, now);
        self.note(why);
    }

    /// The friends list and the friends' summaries; a private list is `steam.private` `friends`.
    async fn poll_social(&self, creds: &Credentials, now: i64) {
        let began = (now, tokio::time::Instant::now());
        lock(&self.state).due_in(Group::Social, now + SOCIAL_EVERY);
        let query = [("key", creds.key.as_str()), ("steamid", creds.steam_id.as_str()), ("relationship", "friend")];
        let ids = match self.call("GetFriendList", "ISteamUser/GetFriendList/v1/", &query, now).await {
            Err(e) => return self.failed(e),
            Ok((401 | 403, _)) => {
                let mut st = lock(&self.state);
                st.set_private("friends", true);
                st.snapshot.friends = None;
                st.due_in(Group::Social, now + PRIVATE_EVERY);
                return;
            }
            Ok((200, Value::Null)) => return self.strike(Group::Social, now, "GetFriendList: Steam's answer wasn't JSON".into()),
            Ok((200, body)) => api::parse_friend_ids(&body),
            Ok((status, _)) => return self.strike(Group::Social, now, format!("GetFriendList: Steam answered HTTP {status}")),
        };
        let total = ids.len();
        let mut friends: Vec<Player> = Vec::new();
        for chunk in ids.chunks(FRIENDS_PER_CALL).take(FRIENDS_MAX / FRIENDS_PER_CALL) {
            let now = self.between(creds, began).await;
            let list = chunk.join(",");
            let query = [("key", creds.key.as_str()), ("steamids", list.as_str())];
            match self.call("GetPlayerSummaries", "ISteamUser/GetPlayerSummaries/v2/", &query, now).await {
                Ok((200, Value::Null)) => return self.strike(Group::Social, now, "GetPlayerSummaries: Steam's answer wasn't JSON".into()),
                Ok((200, body)) => friends.extend(api::parse_players(&body)),
                Ok((status, _)) => return self.strike(Group::Social, now, format!("GetPlayerSummaries: Steam answered HTTP {status}")),
                Err(e) => return self.failed(e),
            }
        }
        let mut st = lock(&self.state);
        st.gate.strikes[Group::Social.index()] = 0;
        st.set_private("friends", false);
        st.snapshot.friends = Some((friends, total));
    }

    /// The owned games (every `OWNED_KEEP`) and the ones played in the last two weeks; a private library is `steam.private`
    /// `games`.
    async fn poll_library(&self, creds: &Credentials, now: i64) {
        let began = (now, tokio::time::Instant::now());
        lock(&self.state).due_in(Group::Library, now + LIBRARY_EVERY);
        let owned_due = lock(&self.state).owned_at.is_none_or(|at| now - at >= OWNED_KEEP);
        let mut private = false;
        if owned_due {
            let query = [
                ("key", creds.key.as_str()),
                ("steamid", creds.steam_id.as_str()),
                ("include_appinfo", "1"),
                ("include_played_free_games", "1"),
            ];
            match self.call("GetOwnedGames", "IPlayerService/GetOwnedGames/v1/", &query, now).await {
                Err(e) => return self.failed(e),
                Ok((200, Value::Null)) => return self.strike(Group::Library, now, "GetOwnedGames: Steam's answer wasn't JSON".into()),
                Ok((200, body)) => {
                    let games = api::parse_games(&body);
                    private = games.is_none();
                    let mut st = lock(&self.state);
                    st.snapshot.owned = games;
                    st.owned_at = Some(now);
                }
                Ok((401 | 403, _)) => private = true,
                Ok((status, _)) => return self.strike(Group::Library, now, format!("GetOwnedGames: Steam answered HTTP {status}")),
            }
        }
        let now = self.between(creds, began).await;
        let query = [("key", creds.key.as_str()), ("steamid", creds.steam_id.as_str())];
        match self.call("GetRecentlyPlayedGames", "IPlayerService/GetRecentlyPlayedGames/v1/", &query, now).await {
            Err(e) => return self.failed(e),
            Ok((200, Value::Null)) => return self.strike(Group::Library, now, "GetRecentlyPlayedGames: Steam's answer wasn't JSON".into()),
            Ok((200, body)) => {
                let recent = api::parse_games(&body).or_else(|| api::recent_is_empty_public(&body).then(Vec::new));
                private |= recent.is_none();
                let mut st = lock(&self.state);
                st.snapshot.recent = recent;
                self.news_if_changed(&mut st, now);
            }
            Ok((401 | 403, _)) => private = true,
            Ok((status, _)) => return self.strike(Group::Library, now, format!("GetRecentlyPlayedGames: Steam answered HTTP {status}")),
        }
        let mut st = lock(&self.state);
        st.gate.strikes[Group::Library.index()] = 0;
        st.set_private("games", private);
        if private {
            st.snapshot.owned = None;
            st.snapshot.recent = None;
            st.due_in(Group::Library, now + PRIVATE_EVERY);
        }
    }

    /// The game the readings show (being played, else the last played) and the session log's numbers at `now`.
    async fn shown_app(&self, now: i64) -> Option<u32> {
        let derived = self.log.lock().await.as_ref().map(|l| l.derived(now, readings::midnight(now, &self.tz))).unwrap_or_default();
        let st = lock(&self.state);
        st.snapshot
            .player
            .as_ref()
            .and_then(|p| p.game.as_ref().map(|g| g.0))
            .or(derived.last_game.map(|g| g.0))
            .or_else(|| st.snapshot.recent.as_ref().and_then(|r| r.first()).map(|g| g.app_id))
    }

    /// The news is due now when the recent games differ from the ones it was read for (a new game played is the player's poll's).
    fn news_if_changed(&self, st: &mut State, now: i64) {
        let recent: Vec<u32> = st.snapshot.recent.iter().flatten().take(NEWS_GAMES).map(|g| g.app_id).collect();
        if st.news_for.as_ref().is_some_and(|(_, r)| *r != recent) {
            st.due_in(Group::News, now);
        }
    }

    /// The achievements of the game shown, with the newest unlock's name and icon from the game's schema.
    async fn poll_achievements(&self, creds: &Credentials, now: i64) {
        lock(&self.state).due_in(Group::Achievements, now + ACHIEVEMENTS_EVERY);
        let Some(app) = self.shown_app(now).await else {
            lock(&self.state).snapshot.achievements = None;
            return;
        };
        let app_text = app.to_string();
        let query = [("key", creds.key.as_str()), ("steamid", creds.steam_id.as_str()), ("appid", app_text.as_str()), ("l", "english")];
        let answer = match self.call("GetPlayerAchievements", "ISteamUserStats/GetPlayerAchievements/v1/", &query, now).await {
            Err(e) => return self.failed(e),
            Ok((status, Value::Null)) => {
                return self.strike(Group::Achievements, now, format!("GetPlayerAchievements: Steam answered HTTP {status} without JSON"))
            }
            Ok((_, body)) => api::parse_achievements(app, &body),
        };
        lock(&self.state).gate.strikes[Group::Achievements.index()] = 0;
        let view = match answer {
            AchievementsAnswer::Private => {
                lock(&self.state).snapshot.achievements = None;
                return;
            }
            AchievementsAnswer::NoStats => AchievementsView { app_id: app, ..AchievementsView::default() },
            AchievementsAnswer::Some(a) => {
                let mut view = AchievementsView { app_id: app, total: a.total, unlocked: a.unlocked, latest: None, latest_icon: None };
                if let Some((api_name, name, _)) = a.latest {
                    let entry = self.schema(app, &creds.key, now).await.and_then(|s| api::schema_entry(&s, &api_name));
                    let (display, icon) = entry.unwrap_or_default();
                    view.latest = Some(if display.is_empty() { name } else { display });
                    view.latest_icon = (!icon.is_empty()).then_some(icon);
                }
                view
            }
        };
        lock(&self.state).snapshot.achievements = Some(view);
    }

    /// Holds a game's schema in memory, the last used last: past `SCHEMAS_HELD` the least used goes (studio.db keeps it).
    fn hold_schema(&self, app: u32, at: i64, schema: Value) {
        let mut st = lock(&self.state);
        st.schemas.retain(|(id, _, _)| *id != app);
        st.schemas.push((app, at, schema));
        if st.schemas.len() > SCHEMAS_HELD {
            st.schemas.remove(0);
        }
    }

    /// A game's achievement schema: held this run, else studio.db's (a week at most), else asked of Steam and kept.
    async fn schema(&self, app: u32, key: &str, now: i64) -> Option<Value> {
        let held = {
            let st = lock(&self.state);
            st.schemas.iter().find(|(id, at, _)| *id == app && now - at < sessions::SCHEMA_KEEP).map(|(_, at, s)| (*at, s.clone()))
        };
        if let Some((at, schema)) = held {
            self.hold_schema(app, at, schema.clone());
            return Some(schema);
        }
        if let Some(db) = &self.options.db {
            if let Some(schema) = sessions::cached_schema(db, app, now).await {
                self.hold_schema(app, now, schema.clone());
                return Some(schema);
            }
        }
        let app_text = app.to_string();
        let query = [("key", key), ("appid", app_text.as_str()), ("l", "english")];
        let Ok((200, schema)) = self.call("GetSchemaForGame", "ISteamUserStats/GetSchemaForGame/v2/", &query, now).await else {
            return None;
        };
        if schema.is_null() {
            return None;
        }
        if let Some(db) = &self.options.db {
            sessions::store_schema(db, app, &schema, now).await;
        }
        self.hold_schema(app, now, schema.clone());
        Some(schema)
    }

    /// The newest post of the game shown and of each of the games played lately (keyless).
    async fn poll_news(&self, creds: &Credentials, now: i64) {
        let began = (now, tokio::time::Instant::now());
        lock(&self.state).due_in(Group::News, now + NEWS_EVERY);
        let shown = self.shown_app(now).await;
        let mut recent: Vec<(u32, String)> = {
            let st = lock(&self.state);
            let mut games = st.snapshot.recent.clone().unwrap_or_default();
            games.sort_by_key(|g| std::cmp::Reverse(g.two_weeks_min));
            games.into_iter().take(NEWS_GAMES).map(|g| (g.app_id, g.name)).collect()
        };
        let newest = |app: u32| async move {
            let now = self.between(creds, began).await;
            let app_text = app.to_string();
            let query = [("appid", app_text.as_str()), ("count", "1"), ("maxlength", "300")];
            match self.call("GetNewsForApp", "ISteamNews/GetNewsForApp/v2/", &query, now).await {
                Ok((200, body)) => Ok(api::parse_news(&body).into_iter().next()),
                Ok(_) => Ok(None),
                Err(e) => Err(e),
            }
        };
        let title = match shown {
            Some(app) => match newest(app).await {
                Ok(post) => post.map(|p| p.title),
                Err(e) => return self.failed(e),
            },
            None => None,
        };
        let mut posts = Vec::new();
        for (app, name) in recent.drain(..) {
            match newest(app).await {
                Ok(Some(post)) => posts.push((if name.is_empty() { format!("App {app}") } else { name }, post)),
                Ok(None) => {}
                Err(e) => return self.failed(e),
            }
        }
        posts.sort_by_key(|p| std::cmp::Reverse(p.1.date));
        let mut st = lock(&self.state);
        let ids: Vec<u32> = st.snapshot.recent.iter().flatten().take(NEWS_GAMES).map(|g| g.app_id).collect();
        st.news_for = Some((shown, ids));
        st.snapshot.news_title = Some(title.unwrap_or_default());
        st.snapshot.library_news = Some(posts);
    }

    /// The readings now, sent to the streams when they changed: none while Steam isn't connected, only `steam.status`
    /// (`paused`) while nothing reads it, so a widget never shows what was read before the pause as current.
    pub async fn publish(&self, now: i64) {
        let snapshot = {
            let st = lock(&self.state);
            let paused = || Snapshot { status: "paused", ..Snapshot::default() };
            st.creds.is_some().then(|| if st.wanted { st.snapshot.clone() } else { paused() })
        };
        let all = match snapshot {
            None => Readings::new(),
            Some(snapshot) => {
                let derived = self.log.lock().await.as_ref().map(|l| l.derived(now, readings::midnight(now, &self.tz))).unwrap_or_default();
                readings::readings(&snapshot, &derived, now, &self.tz)
            }
        };
        self.map.send_if_modified(|map| {
            if **map == all {
                return false;
            }
            *map = Arc::new(all);
            true
        });
    }

    /// The source's state for GET /api/steam: never the key; the account, the player's name and the last error only when
    /// `trusted` (this computer, or remote editing on).
    pub fn status(&self, trusted: bool) -> Value {
        let st = lock(&self.state);
        let status = match (&st.creds, st.wanted) {
            (None, _) => "off",
            (Some(_), false) => "paused",
            (Some(_), true) => st.snapshot.status,
        };
        let mut out = json!({
            "enabled": self.options.enabled,
            "connected": st.creds.is_some(),
            "polling": st.creds.is_some() && st.wanted,
            "status": status,
            "private": st.snapshot.private,
            "history": self.options.db.is_some(),
            "calls": st.calls,
        });
        if trusted {
            out["steamId"] = json!(st.creds.as_ref().map(|c| c.steam_id.clone()));
            out["error"] = json!(st.snapshot.error);
            out["player"] = json!(st.snapshot.player.as_ref().map(|p| p.name.clone()));
        }
        out
    }

    /// A pasted account as a SteamID64: as is, or a custom URL name resolved with `key` (the one given, else the saved one).
    /// `Err((status, why))`: 400 not an account, 404 no such name, 429 another lookup under way or just made, 502 Steam failed.
    pub async fn resolve(&self, input: &str, key: Option<&str>) -> Result<String, (u16, String)> {
        let name = match steamid::parse_input(input) {
            Some(steamid::Input::Id(id)) => return Ok(id),
            Some(steamid::Input::Vanity(name)) => name,
            None => return Err((400, "Paste a profile address, a SteamID64 or a custom URL name.".into())),
        };
        let saved = lock(&self.state).creds.as_ref().map(|c| c.key.clone()).or_else(|| (self.options.credentials)().map(|c| c.key));
        let Some(key) = key.filter(|k| steamid::is_api_key(k)).map(str::to_string).or(saved) else {
            return Err((400, "A custom URL name is looked up with your Web API key: enter the key first.".into()));
        };
        // one at a time and `RESOLVE_SLOTS` apart: each lookup takes a slot in the poller's queue
        let busy = || Err((429, "Another Steam lookup is under way: try again in a moment.".to_string()));
        let Ok(_turn) = self.lookup.try_acquire() else { return busy() };
        {
            let mut at = lock(&self.looked_up);
            if at.is_some_and(|t| t.elapsed() < self.options.spacing * RESOLVE_SLOTS) {
                return busy();
            }
            *at = Some(tokio::time::Instant::now());
        }
        let query = [("key", key.as_str()), ("vanityurl", name.as_str())];
        match self.call("ResolveVanityURL", "ISteamUser/ResolveVanityURL/v1/", &query, now_ms()).await {
            Ok((200, body)) => api::parse_vanity(&body).ok_or((404, format!("No Steam profile has the custom URL name \"{name}\"."))),
            Ok((401 | 403, _)) => Err((400, "Steam refused the Web API key.".into())),
            Ok((status, _)) => Err((502, format!("Steam answered HTTP {status}."))),
            Err(CallError::Limited(why)) => Err((502, why)),
            Err(CallError::Refused) => Err((400, "Steam refused the Web API key.".into())),
        }
    }

    /// Starts "Sign in through Steam" for a server on `port`: the address to open. A new sign-in replaces one under way.
    pub fn signin(&self, port: u16, now: i64) -> url::Url {
        let state = crate::youtube::auth::random_token(32);
        let origin = format!("http://127.0.0.1:{port}");
        let return_to = format!("{origin}/api/steam/callback?state={state}");
        let url = openid::auth_url(&self.options.endpoints.openid, &return_to, &format!("{origin}/"));
        *lock(&self.pending) = Some(openid::Pending { state, return_to, expires_at: now + openid::PENDING_MS });
        url
    }

    /// Steam's answer to a sign-in: the account, once the state is the one issued (used up here, whatever follows) and Steam has
    /// confirmed the assertion. `Err(why)` for the page.
    pub async fn callback(&self, params: &[(String, String)], now: i64) -> Result<String, String> {
        let state = params.iter().find(|(k, _)| k == "state").map(|(_, v)| v.as_str()).unwrap_or("");
        let pending = {
            let mut pending = lock(&self.pending);
            match pending.as_ref() {
                Some(p) if p.expires_at > now && crate::youtube::auth::same_secret(&p.state, state) => pending.take(),
                _ => None,
            }
        };
        let Some(pending) = pending else { return Err("This sign-in link isn't valid any more. Start it again from Settings.".into()) };
        let endpoint = self.options.endpoints.openid.as_str().to_string();
        let account = match openid::assertion_account(params, &pending, &endpoint) {
            Ok(account) => account,
            Err(openid::Refused::Cancelled) => return Err("The sign-in was cancelled on Steam.".into()),
            Err(openid::Refused::NotOurs) => return Err("Steam's answer doesn't match this sign-in.".into()),
        };
        let form = openid::verification_form(params);
        let pairs: Vec<(&str, &str)> = form.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
        let url = &self.options.endpoints.openid;
        let ask = async {
            self.options.endpoints.client.check_listed(url, &self.options.endpoints.hosts).await?;
            self.options.endpoints.client.post_form(url, &[("Accept", "text/plain")], &pairs, 64 * 1024).await
        };
        match tokio::time::timeout(FETCH_TIMEOUT, ask).await.unwrap_or_else(|_| Err("timed out".into())) {
            Ok(f) if f.status == 200 && openid::is_valid(&String::from_utf8_lossy(&f.body)) => Ok(account),
            Ok(_) => Err("Steam didn't confirm the sign-in.".into()),
            Err(e) => Err(format!("Steam couldn't be asked to confirm the sign-in: {e}")),
        }
    }

    /// Reads at once, then whenever a group is due, the settings change or `RECHECK` passes. Never returns.
    pub async fn run(&self) {
        let mut checked: Option<i64> = None;
        loop {
            let now = now_ms();
            if self.dirty.swap(false, Ordering::SeqCst) || checked.is_none_or(|at| now - at >= RECHECK.as_millis() as i64) {
                self.refresh(now).await;
                checked = Some(now);
            }
            let wait = self.step(now).await;
            self.publish(now_ms()).await;
            if wait.is_zero() {
                continue;
            }
            tokio::select! {
                _ = tokio::time::sleep(wait.min(RECHECK)) => {}
                _ = self.wake.notified() => {}
            }
        }
    }

    /// Starts the supervised task (none when the source is off).
    pub fn start(self: &Arc<Self>, shutdown: &watch::Receiver<bool>) -> Option<JoinHandle<()>> {
        let me = Arc::clone(self);
        self.options.enabled.then(|| {
            supervisor::spawn("steam", shutdown.clone(), move || {
                let me = Arc::clone(&me);
                async move { me.run().await }
            })
        })
    }
}

#[cfg(test)]
mod tests;

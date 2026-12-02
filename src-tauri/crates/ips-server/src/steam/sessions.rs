// Game sessions, the plugin's 1,026-line session tracker replaced by a table (`steam_sessions`, migrations/0002_steam.sql). A
// session opens when the player summary first shows a game, and closes when it shows another or none. A gap in what we saw
// (a backoff, Steam offline, the poller paused, the PC asleep) is not the game's: the same game seen again within `RESUME`
// goes on as the same session; after longer, or another game or none, the session ended when it was last seen. On start
// every session left open is closed at its `last_seen`. A session under `MIN_SESSION` is dropped, as the plugin did. A
// clock stepped back moves nothing backwards: `last_seen` only grows and no session ends before it began.
//
// A running session counts up to when it was last seen, not to now: while the player summary isn't read (a refused key,
// nothing reading Steam), its time stands still, and after `GAP` unseen it no longer shows as running.
//
// The derived readings (this session's length and start, the average over 7 days, the count over 14, today's play) are worked
// out here from the sessions of the last 14 days, kept in memory and written through to studio.db. Without a database
// (`App::db` None) the same log runs in memory only: the numbers start from this run.
//
// The schema cache (`steam_app_schema`): GetSchemaForGame's answer per game, fetched again after `SCHEMA_KEEP`.

use std::sync::Arc;

use serde_json::Value;
use sqlx::Row;

use crate::db::Db;

/// A session not seen for this long no longer shows as running, and one shown otherwise after it ended when last seen (ms).
pub const GAP: i64 = 2 * 60 * 1000;
/// The same game seen again within this of when it was last seen is the same session (ms): a gap our polling left.
pub const RESUME: i64 = 30 * 60 * 1000;
/// Sessions shorter than this are not kept (ms).
pub const MIN_SESSION: i64 = 30 * 1000;
/// `last_seen` is written at most this often while a session runs (ms); in memory it is every poll.
const SEEN_WRITE_EVERY: i64 = 30 * 1000;
/// The sessions kept in memory: the derived readings look back 14 days at most.
const KEEP: i64 = 14 * 24 * 60 * 60 * 1000;
const DAY: i64 = 24 * 60 * 60 * 1000;
/// A game's achievement schema is fetched again after this (ms).
pub const SCHEMA_KEEP: i64 = 7 * DAY;

#[derive(Debug, Clone, PartialEq)]
pub struct Session {
    pub app_id: u32,
    pub name: String,
    pub started_at: i64,
    pub last_seen: i64,
    pub ended_at: Option<i64>,
}

impl Session {
    /// When it ended, or when it was last seen while it runs.
    fn end(&self) -> i64 {
        self.ended_at.unwrap_or(self.last_seen)
    }

    fn minutes(&self) -> i64 {
        (self.end() - self.started_at).max(0) / 60_000
    }
}

/// What the session readings say (`readings.rs` formats them).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Derived {
    /// The session running now, else the last one: its length in minutes and its start (ms).
    pub session_minutes: Option<i64>,
    pub session_start: Option<i64>,
    pub running: bool,
    /// Over the ended sessions of the last 7 days, minutes.
    pub average_minutes: f64,
    /// Ended sessions in the last 14 days.
    pub recent_sessions: usize,
    /// Played since local midnight, the running session included, minutes.
    pub today_minutes: i64,
    /// The game last played: app id and name.
    pub last_game: Option<(u32, String)>,
}

/// One account's sessions: the recent ones in memory, studio.db behind them when there is one.
pub struct SessionLog {
    db: Option<Arc<Db>>,
    steam_id: String,
    sessions: Vec<Session>,
    /// When the open session's `last_seen` was last written (ms).
    seen_written: i64,
}

impl SessionLog {
    /// Closes every session a stop or a crash left open (at its last-seen time), then reads `steam_id`'s recent sessions.
    pub async fn open(db: Option<Arc<Db>>, steam_id: &str, now: i64) -> Self {
        let mut log = Self { db, steam_id: steam_id.to_string(), sessions: Vec::new(), seen_written: 0 };
        if let Some(db) = log.db.clone() {
            let closed = sqlx::query("UPDATE steam_sessions SET ended_at = last_seen WHERE ended_at IS NULL").execute(db.pool()).await;
            let dropped =
                sqlx::query("DELETE FROM steam_sessions WHERE ended_at - started_at < ?").bind(MIN_SESSION).execute(db.pool()).await;
            let rows = sqlx::query(
                "SELECT app_id, name, started_at, last_seen, ended_at FROM steam_sessions WHERE steam_id = ? AND started_at >= ? ORDER BY started_at",
            )
            .bind(steam_id)
            .bind(now - KEEP)
            .fetch_all(db.pool())
            .await;
            // the last session ever, for the last game played, when none is recent
            let last = sqlx::query("SELECT app_id, name, started_at, last_seen, ended_at FROM steam_sessions WHERE steam_id = ? ORDER BY started_at DESC LIMIT 1")
                .bind(steam_id)
                .fetch_optional(db.pool())
                .await;
            match (closed, dropped, rows, last) {
                (Ok(_), Ok(_), Ok(rows), Ok(last)) => {
                    log.sessions = rows.iter().map(row_session).collect();
                    if log.sessions.is_empty() {
                        log.sessions.extend(last.as_ref().map(row_session));
                    }
                }
                (Err(e), ..) | (_, Err(e), ..) | (_, _, Err(e), _) | (.., Err(e)) => {
                    db.check(&e);
                    log::warn!(target: "server", "Steam sessions could not be read: {e}");
                }
            }
        }
        log
    }

    pub fn steam_id(&self) -> &str {
        &self.steam_id
    }

    /// The sessions held, oldest first.
    pub fn sessions(&self) -> &[Session] {
        &self.sessions
    }

    /// What the player summary shows at `now`: the game being played, or none. Opens, extends, closes or switches the session.
    pub async fn observe(&mut self, playing: Option<(u32, &str)>, now: i64) {
        if let Some(i) = self.sessions.iter().position(|s| s.ended_at.is_none()) {
            let (same, seen, started) = {
                let s = &self.sessions[i];
                (playing.is_some_and(|(app, _)| app == s.app_id), s.last_seen, s.started_at)
            };
            // a clock stepped back is no gap, and moves nothing back
            let (gap, at) = ((now - seen).max(0), now.max(seen));
            if same && gap <= RESUME {
                self.sessions[i].last_seen = at;
                if at - self.seen_written >= SEEN_WRITE_EVERY || gap > GAP {
                    self.seen_written = at;
                    self.run(
                        sqlx::query("UPDATE steam_sessions SET last_seen = ? WHERE steam_id = ? AND started_at = ?")
                            .bind(at)
                            .bind(&self.steam_id)
                            .bind(started),
                    )
                    .await;
                }
                return;
            }
            // ended: now when it was seen a moment ago, else when it was last seen
            self.close(i, if gap <= GAP { at } else { seen }).await;
        }
        if let Some((app_id, name)) = playing {
            self.seen_written = now;
            self.run(
                sqlx::query("INSERT INTO steam_sessions (steam_id, app_id, name, started_at, last_seen) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
                    .bind(&self.steam_id)
                    .bind(i64::from(app_id))
                    .bind(name)
                    .bind(now)
                    .bind(now),
            )
            .await;
            self.sessions.push(Session { app_id, name: name.to_string(), started_at: now, last_seen: now, ended_at: None });
        }
        // the last session stays, however old: it names the game last played
        let newest = self.sessions.iter().map(|s| s.started_at).max().unwrap_or(0);
        self.sessions.retain(|s| s.started_at == newest || s.ended_at.is_none_or(|end| now - end <= KEEP));
    }

    /// Ends session `i` at `end` (never before it began); one too short to count is dropped.
    async fn close(&mut self, i: usize, end: i64) {
        let started = self.sessions[i].started_at;
        let end = end.max(started);
        if end - started < MIN_SESSION {
            self.sessions.remove(i);
            self.run(sqlx::query("DELETE FROM steam_sessions WHERE steam_id = ? AND started_at = ?").bind(&self.steam_id).bind(started))
                .await;
            return;
        }
        self.sessions[i].ended_at = Some(end);
        self.sessions[i].last_seen = end;
        self.run(
            sqlx::query("UPDATE steam_sessions SET ended_at = ?, last_seen = ? WHERE steam_id = ? AND started_at = ?")
                .bind(end)
                .bind(end)
                .bind(&self.steam_id)
                .bind(started),
        )
        .await;
    }

    /// One write to studio.db, when there is one; a failure is logged and the memory goes on.
    async fn run(&self, query: sqlx::query::Query<'_, sqlx::Sqlite, sqlx::sqlite::SqliteArguments>) {
        let Some(db) = &self.db else { return };
        if let Err(e) = query.execute(db.pool()).await {
            db.check(&e);
            log::warn!(target: "server", "Steam sessions could not be written: {e}");
        }
    }

    /// The session readings at `now`; `midnight` is the start of today in the local zone (ms). An open session counts to when
    /// it was last seen, and is running while that was within `GAP`.
    pub fn derived(&self, now: i64, midnight: i64) -> Derived {
        let open = self.sessions.iter().find(|s| s.ended_at.is_none());
        let shown = open.or_else(|| self.sessions.iter().filter(|s| s.ended_at.is_some()).max_by_key(|s| s.started_at));
        let ended = |days: i64| self.sessions.iter().filter(move |s| s.ended_at.is_some() && s.started_at >= now - days * DAY);
        let week: Vec<i64> = ended(7).map(Session::minutes).collect();
        let today_ms: i64 = self.sessions.iter().map(|s| (s.end().min(now) - s.started_at.max(midnight)).max(0)).sum();
        Derived {
            session_minutes: shown.map(Session::minutes),
            session_start: shown.map(|s| s.started_at),
            running: open.is_some_and(|s| now - s.last_seen <= GAP),
            average_minutes: if week.is_empty() { 0.0 } else { week.iter().sum::<i64>() as f64 / week.len() as f64 },
            recent_sessions: ended(14).count(),
            today_minutes: today_ms / 60_000,
            last_game: self.sessions.iter().max_by_key(|s| s.started_at).map(|s| (s.app_id, s.name.clone())),
        }
    }
}

fn row_session(row: &sqlx::sqlite::SqliteRow) -> Session {
    Session {
        app_id: row.try_get::<i64, _>("app_id").unwrap_or(0).clamp(0, i64::from(u32::MAX)) as u32,
        name: row.try_get("name").unwrap_or_default(),
        started_at: row.try_get("started_at").unwrap_or(0),
        last_seen: row.try_get("last_seen").unwrap_or(0),
        ended_at: row.try_get("ended_at").ok().flatten(),
    }
}

/// A game's cached achievement schema, when it was fetched within `SCHEMA_KEEP`.
pub async fn cached_schema(db: &Db, app_id: u32, now: i64) -> Option<Value> {
    let row = sqlx::query("SELECT json FROM steam_app_schema WHERE app_id = ? AND fetched_at >= ?")
        .bind(i64::from(app_id))
        .bind(now - SCHEMA_KEEP)
        .fetch_optional(db.pool())
        .await
        .map_err(|e| db.check(&e))
        .ok()??;
    serde_json::from_str(&row.try_get::<String, _>("json").ok()?).ok()
}

/// Keeps a game's schema, replacing an older one.
pub async fn store_schema(db: &Db, app_id: u32, json: &Value, now: i64) {
    let result = sqlx::query("INSERT INTO steam_app_schema (app_id, fetched_at, json) VALUES (?, ?, ?) ON CONFLICT (app_id) DO UPDATE SET fetched_at = excluded.fetched_at, json = excluded.json")
        .bind(i64::from(app_id))
        .bind(now)
        .bind(json.to_string())
        .execute(db.pool())
        .await;
    if let Err(e) = result {
        db.check(&e);
        log::warn!(target: "server", "a Steam schema could not be kept: {e}");
    }
}

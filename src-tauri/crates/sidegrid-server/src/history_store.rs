// Sensor history in studio.db (migrations/0001_history.sql): the writes, the roll-ups, retention and the reads behind
// GET /api/history. history.rs decides what is recorded and when.
//
// Three tiers, each kept as long as one constant says. `history_raw` holds a key's reading when its value changed, or every
// `FLAT_EVERY` while it holds, for `RAW_KEEP`; `history_1m` the minutes rolled up from it for `MINUTE_KEEP`; `history_1h` the
// hours rolled up from the minutes, kept. A reading holds from its time until the next one, but never longer than `HOLD`
// (a stopped source leaves a gap, not a line), across minute edges. A minute's `avg` weighs each reading by how long it held
// within the minute, so a value that held 50 s counts 50 times one that held a second; `min` and `max` are those of the
// readings that held in it, `n` counts the minute's own readings (0 for a minute a reading only held into) and `ms` is the
// time they cover, the weight when minutes roll up into hours or a read joins buckets. A raw read draws a flat line the same
// way: a bucket without a reading of its own takes the one still holding. A read from a rolled tier ends with the raw
// readings after the roll-up's mark, so its line runs up to now.
//
// A roll-up takes only whole buckets that have ended, at most `MINUTE_CHUNK` / `HOUR_CHUNK` of them per transaction, and
// remembers how far it ran (`history_rollup`). Retention never drops a row its roll-up has not taken, so a server that was
// off for a while loses nothing it had written. A clock that jumps: a mark ahead of the clock is pulled back to it, and a
// batch written before the mark (the clock went back) lowers it, so those buckets roll up again from all their readings; a
// reading already older than half `RAW_KEEP` when written is not rolled up again. The space retention frees goes back to the
// disk (incremental vacuum, then a passive checkpoint) after each pass. One writer at a time: the key ids, the batches, each
// roll-up chunk, retention and a clear all hold `ids`.
//
// The cost, measured: a raw row is 25.4 B on disk and a minute row 48.4 B (before the `ms` column, which adds a few). Per key
// that is at most 3 600 raw rows an hour (a value that changes every second; one that holds writes 120), 1 440 minute rows a
// day and 24 hour rows a day. For 200 keys that change every second: about 110 MB of raw rows (6 h), 100 MB of minutes
// (7 days) and 90 MB of hours a year.
//
// Every statement is per key on the (key_id, ts) primary key, so none scans a table, and portable: integer division on
// epoch-ms integers, buckets grouped in a subquery, upserts as ON CONFLICT. The SQL built with `format!` (AssertSqlSafe) only
// ever takes a tier's table name and fixed aggregate expressions; every value is bound.

use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

use serde_json::{json, Map, Value};
use sqlx::{AssertSqlSafe, QueryBuilder, Sqlite, SqliteConnection};
use tokio::sync::Mutex;

use crate::db::Db;

pub const SECOND: i64 = 1000;
pub const MINUTE: i64 = 60 * SECOND;
pub const HOUR: i64 = 60 * MINUTE;
pub const DAY: i64 = 24 * HOUR;
/// How long raw readings and minutes are kept; hours are kept.
pub const RAW_KEEP: i64 = 6 * HOUR;
pub const MINUTE_KEEP: i64 = 7 * DAY;
/// A value that holds is written again this often.
pub const FLAT_EVERY: i64 = 30 * SECOND;
/// The longest a reading holds: the next one of a held value is due by then (a few seconds of slack for a late tick).
pub const HOLD: i64 = FLAT_EVERY + 5 * SECOND;
/// The most a read spans.
pub const SPAN_MAX: i64 = 366 * DAY;
/// Rows per INSERT (3 parameters each, well under SQLite's limit).
const ROWS_PER_INSERT: usize = 300;
/// How much a catch-up roll-up takes per transaction.
const MINUTE_CHUNK: i64 = HOUR;
const HOUR_CHUNK: i64 = DAY;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Tier {
    Raw,
    Minute,
    Hour,
}

/// Finest first.
pub const TIERS: [Tier; 3] = [Tier::Raw, Tier::Minute, Tier::Hour];

impl Tier {
    /// The name /api/history answers with.
    pub fn name(self) -> &'static str {
        match self {
            Tier::Raw => "raw",
            Tier::Minute => "1m",
            Tier::Hour => "1h",
        }
    }

    fn table(self) -> &'static str {
        match self {
            Tier::Raw => "history_raw",
            Tier::Minute => "history_1m",
            Tier::Hour => "history_1h",
        }
    }

    /// The time one row covers.
    pub fn step(self) -> i64 {
        match self {
            Tier::Raw => SECOND,
            Tier::Minute => MINUTE,
            Tier::Hour => HOUR,
        }
    }

    /// How far back the tier holds rows; None: all of them.
    pub fn keep(self) -> Option<i64> {
        match self {
            Tier::Raw => Some(RAW_KEEP),
            Tier::Minute => Some(MINUTE_KEEP),
            Tier::Hour => None,
        }
    }
}

/// The tier a read of `from..=to` in about `points` points comes from: of the tiers that still hold `from`, the coarsest whose
/// rows fit in one point, or the finest of them when none does. A rolled tier holds only ended buckets, so its newest row is up
/// to a step (and a minute's maintenance) old.
pub fn tier_for(from: i64, to: i64, points: i64, now: i64) -> Tier {
    let bucket = to.saturating_sub(from).max(1) / points.max(1);
    let holding: Vec<Tier> = TIERS.into_iter().filter(|t| t.keep().is_none_or(|keep| now.saturating_sub(from) <= keep)).collect();
    holding.iter().rev().find(|t| t.step() <= bucket).or(holding.first()).copied().unwrap_or(Tier::Hour)
}

/// The width of one point for a read of `from..=to` in about `points` points from `tier`: never under the tier's step.
pub fn bucket_for(tier: Tier, from: i64, to: i64, points: i64) -> i64 {
    let span = to.saturating_sub(from).max(1);
    let points = points.max(1);
    (span / points + i64::from(span % points != 0)).max(tier.step())
}

/// One bucket's time-weighted figures.
#[derive(Clone, Debug, PartialEq)]
pub struct Figures {
    pub ts: i64,
    pub avg: f64,
    pub min: f64,
    pub max: f64,
    /// The readings taken in the bucket.
    pub n: i64,
    /// The time the readings cover in it.
    pub ms: i64,
}

/// `rows` (oldest first) in buckets of `bucket` ms laid from `origin`, counted from `start` to `end` (exclusive). A reading
/// counts from its time until the next one, `HOLD` after it or `end`, whichever is first, across bucket edges: a reading at
/// :50 that holds counts in the next minute too, and one before `start` counts from `start` on. That is how a flat line draws
/// and why a minute holds what the raw readings show. `n` counts only a bucket's own readings, so a minute a reading held into
/// has `n` 0. Buckets nothing covers are left out.
pub fn weigh(rows: &[(i64, f64)], origin: i64, start: i64, end: i64, bucket: i64) -> Vec<Figures> {
    struct Acc {
        sum: f64,
        ms: i64,
        min: f64,
        max: f64,
        n: i64,
    }
    let bucket = bucket.max(1);
    let index = |t: i64| t.saturating_sub(origin) / bucket;
    let edge_of = |k: i64| origin.saturating_add(k.saturating_add(1).saturating_mul(bucket));
    let mut acc: BTreeMap<i64, Acc> = BTreeMap::new();
    fn touch(acc: &mut BTreeMap<i64, Acc>, k: i64, v: f64) -> &mut Acc {
        let a = acc.entry(k).or_insert(Acc { sum: 0.0, ms: 0, min: v, max: v, n: 0 });
        a.min = a.min.min(v);
        a.max = a.max.max(v);
        a
    }
    for (i, &(ts, v)) in rows.iter().enumerate() {
        if ts >= end {
            break;
        }
        let next = rows.get(i + 1).map_or(end, |r| r.0);
        let stop = next.min(ts.saturating_add(HOLD)).min(end);
        if ts >= start {
            touch(&mut acc, index(ts), v).n += 1;
        }
        let mut from = ts.max(start);
        while from < stop {
            let k = index(from);
            let to = edge_of(k).min(stop);
            if to <= from {
                break;
            }
            let a = touch(&mut acc, k, v);
            a.sum += v * (to - from) as f64;
            a.ms += to - from;
            from = to;
        }
    }
    acc.into_iter()
        .filter(|(_, a)| a.ms > 0)
        .map(|(k, a)| Figures {
            ts: origin.saturating_add(k.saturating_mul(bucket)),
            avg: a.sum / a.ms as f64,
            min: a.min,
            max: a.max,
            n: a.n,
            ms: a.ms,
        })
        .collect()
}

/// One reading to write.
#[derive(Clone, Debug, PartialEq)]
pub struct Sample {
    pub key: String,
    pub ts: i64,
    pub value: f64,
}

/// What a read answers: the tier, the point width and each key's points (`[ts, value]` raw, `[ts, avg, min, max]` rolled),
/// oldest first; a key with nothing recorded has none.
#[derive(Debug, PartialEq)]
pub struct Answer {
    pub tier: Tier,
    pub bucket: i64,
    pub series: Map<String, Value>,
}

impl Answer {
    pub fn to_json(&self) -> Value {
        json!({ "enabled": true, "tier": self.tier.name(), "step": self.bucket, "series": self.series })
    }
}

pub struct Store {
    db: Arc<Db>,
    /// The key ids as written (None: read them again), and the one writer's lock.
    ids: Mutex<Option<HashMap<String, i64>>>,
}

async fn load_ids(conn: &mut SqliteConnection) -> Result<HashMap<String, i64>, sqlx::Error> {
    let rows: Vec<(i64, String)> = sqlx::query_as("SELECT id, key FROM history_keys").fetch_all(conn).await?;
    Ok(rows.into_iter().map(|(id, key)| (key, id)).collect())
}

async fn key_ids(conn: &mut SqliteConnection) -> Result<Vec<i64>, sqlx::Error> {
    sqlx::query_scalar("SELECT id FROM history_keys").fetch_all(conn).await
}

/// How far `tier`'s roll-up has run; None before its first.
async fn done_until(conn: &mut SqliteConnection, tier: Tier) -> Result<Option<i64>, sqlx::Error> {
    sqlx::query_scalar("SELECT done_until FROM history_rollup WHERE tier = ?").bind(tier.name()).fetch_optional(conn).await
}

async fn set_done_until(conn: &mut SqliteConnection, tier: Tier, until: i64) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO history_rollup (tier, done_until) VALUES (?, ?) ON CONFLICT (tier) DO UPDATE SET done_until = excluded.done_until",
    )
    .bind(tier.name())
    .bind(until)
    .execute(conn)
    .await?;
    Ok(())
}

/// The oldest row of `tier` at or after `from`, over every key; None when there is none.
async fn next_row(conn: &mut SqliteConnection, tier: Tier, keys: &[i64], from: i64) -> Result<Option<i64>, sqlx::Error> {
    let sql = format!("SELECT MIN(ts) FROM {} WHERE key_id = ? AND ts >= ?", tier.table());
    let mut first: Option<i64> = None;
    for &id in keys {
        let ts: Option<i64> = sqlx::query_scalar(AssertSqlSafe(sql.as_str())).bind(id).bind(from).fetch_one(&mut *conn).await?;
        first = match (first, ts) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        };
    }
    Ok(first)
}

const UPSERT_ROLLED: &str = " ON CONFLICT (key_id, ts) DO UPDATE SET avg = excluded.avg, min = excluded.min, max = excluded.max, \
                              n = excluded.n, ms = excluded.ms";

/// A key's raw readings of `[start, until)`, and those from `HOLD` before it that may still hold at `start`.
async fn raw_rows(conn: &mut SqliteConnection, key_id: i64, start: i64, until: i64) -> Result<Vec<(i64, f64)>, sqlx::Error> {
    sqlx::query_as("SELECT ts, value FROM history_raw WHERE key_id = ? AND ts >= ? AND ts < ? ORDER BY ts")
        .bind(key_id)
        .bind(start.saturating_sub(HOLD))
        .bind(until)
        .fetch_all(conn)
        .await
}

/// Rolls a key's raw readings of `[start, until)` into its minutes, time-weighted (`weigh`); a minute rolled before is replaced.
async fn roll_minutes(conn: &mut SqliteConnection, key_id: i64, start: i64, until: i64) -> Result<(), sqlx::Error> {
    let rows = raw_rows(conn, key_id, start, until).await?;
    let minutes = weigh(&rows, start, start, until, MINUTE);
    for chunk in minutes.chunks(ROWS_PER_INSERT / 2) {
        let mut insert = QueryBuilder::<Sqlite>::new("INSERT INTO history_1m (key_id, ts, avg, min, max, n, ms) ");
        insert.push_values(chunk, |mut row, f| {
            row.push_bind(key_id).push_bind(f.ts).push_bind(f.avg).push_bind(f.min).push_bind(f.max).push_bind(f.n).push_bind(f.ms);
        });
        insert.push(UPSERT_ROLLED);
        insert.build().execute(&mut *conn).await?;
    }
    Ok(())
}

/// Rolls a key's minutes of `[start, until)` into its hours, each minute weighted by the time it covers.
async fn roll_hours(conn: &mut SqliteConnection, key_id: i64, start: i64, until: i64) -> Result<(), sqlx::Error> {
    let sql = format!(
        "INSERT INTO history_1h (key_id, ts, avg, min, max, n, ms) \
         SELECT key_id, b * ?, SUM(avg * ms) / SUM(ms), MIN(min), MAX(max), SUM(n), SUM(ms) \
         FROM (SELECT *, ts / ? AS b FROM history_1m WHERE key_id = ? AND ts >= ? AND ts < ?) AS r \
         WHERE true GROUP BY key_id, b{UPSERT_ROLLED}"
    );
    sqlx::query(AssertSqlSafe(sql)).bind(HOUR).bind(HOUR).bind(key_id).bind(start).bind(until).execute(conn).await?;
    Ok(())
}

impl Store {
    pub fn new(db: Arc<Db>) -> Self {
        Self { db, ids: Mutex::new(None) }
    }

    pub fn db(&self) -> &Db {
        &self.db
    }

    /// `result`, its error noted (a damaged file is marked for the next start).
    fn noted<T>(&self, result: Result<T, sqlx::Error>) -> Result<T, sqlx::Error> {
        if let Err(e) = &result {
            self.db.check(e);
        }
        result
    }

    /// Writes `samples` in one transaction, as if at the newest one's time (a test's batch).
    pub async fn insert(&self, samples: &[Sample]) -> Result<usize, sqlx::Error> {
        let now = samples.iter().map(|s| s.ts).max().unwrap_or(0);
        self.write(now, || samples.to_vec()).await
    }

    /// Takes the batch with `take` under the writer's lock (so a clear can't fall between taking and writing it) and writes it
    /// in one transaction at `now`, giving new keys their ids; how many readings it wrote.
    pub async fn write(&self, now: i64, take: impl FnOnce() -> Vec<Sample> + Send) -> Result<usize, sqlx::Error> {
        let mut ids = self.ids.lock().await;
        let batch = take();
        if batch.is_empty() {
            return Ok(0);
        }
        // On a failure the ids are read again next time: the rolled-back ones were never written.
        let result = self.write_with(ids.take(), now, &batch).await;
        self.noted(result).map(|written| {
            *ids = Some(written);
            batch.len()
        })
    }

    async fn write_with(
        &self,
        known: Option<HashMap<String, i64>>,
        now: i64,
        samples: &[Sample],
    ) -> Result<HashMap<String, i64>, sqlx::Error> {
        // A write from its first statement: one that reads first is refused at once, without the busy wait, while another writer (Steam's
        // sessions, a server that still stops) has the file, and its readings are dropped.
        let mut tx = self.db.pool().begin_with("BEGIN IMMEDIATE").await?;
        let mut ids = match known {
            Some(ids) => ids,
            None => load_ids(&mut tx).await?,
        };
        for sample in samples {
            if ids.contains_key(&sample.key) {
                continue;
            }
            let next: i64 = sqlx::query_scalar("SELECT COALESCE(MAX(id), 0) + 1 FROM history_keys").fetch_one(&mut *tx).await?;
            sqlx::query("INSERT INTO history_keys (id, key) VALUES (?, ?)").bind(next).bind(&sample.key).execute(&mut *tx).await?;
            ids.insert(sample.key.clone(), next);
        }
        for chunk in samples.chunks(ROWS_PER_INSERT) {
            let mut insert = QueryBuilder::<Sqlite>::new("INSERT INTO history_raw (key_id, ts, value) ");
            insert.push_values(chunk, |mut row, s| {
                row.push_bind(ids[&s.key]).push_bind(s.ts).push_bind(s.value);
            });
            insert.push(" ON CONFLICT (key_id, ts) DO UPDATE SET value = excluded.value");
            insert.build().execute(&mut *tx).await?;
        }
        // Readings before the minutes' mark (the clock went back): those minutes roll up again.
        let oldest = samples.iter().map(|s| s.ts).min().unwrap_or(now);
        let lowered = oldest.div_euclid(MINUTE) * MINUTE;
        if done_until(&mut tx, Tier::Minute).await?.is_some_and(|done| lowered < done) && oldest >= now.saturating_sub(RAW_KEEP / 2) {
            set_done_until(&mut tx, Tier::Minute, lowered).await?;
        }
        tx.commit().await?;
        Ok(ids)
    }

    /// The roll-ups up to `now`'s ended minute and hour, a chunk per transaction, then retention and the space back to the disk.
    pub async fn maintain(&self, now: i64) -> Result<(), sqlx::Error> {
        for (from, into) in [(Tier::Raw, Tier::Minute), (Tier::Minute, Tier::Hour)] {
            loop {
                let _writer = self.ids.lock().await;
                let result = self.roll_chunk(from, into, now).await;
                if !self.noted(result)? {
                    break;
                }
            }
        }
        let _writer = self.ids.lock().await;
        let result = self.prune(now).await;
        self.noted(result)?;
        let result = self.give_back().await;
        self.noted(result)
    }

    /// One transaction of `into`'s roll-up from `from`; whether there is more to roll.
    async fn roll_chunk(&self, from: Tier, into: Tier, now: i64) -> Result<bool, sqlx::Error> {
        let mut tx = self.db.pool().begin().await?;
        let keys = key_ids(&mut tx).await?;
        let until = now.div_euclid(into.step()) * into.step();
        // A mark ahead of the clock (it went back) is pulled back to it.
        let done = done_until(&mut tx, into).await?.map(|d| d.min(until));
        // Skip what has no rows: the first run starts at the oldest row, a server that was off for days at its next.
        let next = next_row(&mut tx, from, &keys, done.unwrap_or(i64::MIN)).await?;
        let start = next.map_or(until, |ts| ts.div_euclid(into.step()) * into.step()).min(until);
        let start = done.map_or(start, |d| start.max(d));
        let end = start.saturating_add(if into == Tier::Minute { MINUTE_CHUNK } else { HOUR_CHUNK }).min(until);
        if start < end {
            for &id in &keys {
                match into {
                    Tier::Minute => roll_minutes(&mut tx, id, start, end).await?,
                    _ => roll_hours(&mut tx, id, start, end).await?,
                }
            }
            // Minutes rolled again under an hour already rolled: that hour rolls again too.
            if into == Tier::Minute {
                if let Some(hours) = done_until(&mut tx, Tier::Hour).await?.filter(|h| start < *h) {
                    set_done_until(&mut tx, Tier::Hour, (start.div_euclid(HOUR) * HOUR).min(hours)).await?;
                }
            }
        }
        set_done_until(&mut tx, into, end.max(start)).await?;
        tx.commit().await?;
        Ok(end < until)
    }

    /// Retention: a row goes once it is past its tier's keep and its roll-up has taken it.
    async fn prune(&self, now: i64) -> Result<(), sqlx::Error> {
        let mut tx = self.db.pool().begin().await?;
        let keys = key_ids(&mut tx).await?;
        for (tier, rolled_into) in [(Tier::Raw, Tier::Minute), (Tier::Minute, Tier::Hour)] {
            let keep = tier.keep().unwrap_or(i64::MAX);
            let Some(done) = done_until(&mut tx, rolled_into).await? else { continue };
            let cutoff = now.saturating_sub(keep).min(done);
            let sql = format!("DELETE FROM {} WHERE key_id = ? AND ts < ?", tier.table());
            for &id in &keys {
                sqlx::query(AssertSqlSafe(sql.as_str())).bind(id).bind(cutoff).execute(&mut *tx).await?;
            }
        }
        tx.commit().await
    }

    /// The freed pages back to the disk: SQLite's own upkeep, not a query. Passive: it never waits for a reader.
    async fn give_back(&self) -> Result<(), sqlx::Error> {
        sqlx::query("PRAGMA incremental_vacuum").execute(self.db.pool()).await?;
        sqlx::query("PRAGMA wal_checkpoint(PASSIVE)").execute(self.db.pool()).await?;
        Ok(())
    }

    /// `keys`' points in `from..=to`, about `points` of them, from the tier `tier_for` picks; nothing after `now`.
    pub async fn read(&self, keys: &[String], from: i64, to: i64, points: i64, now: i64) -> Result<Answer, sqlx::Error> {
        let tier = tier_for(from, to, points, now);
        let bucket = bucket_for(tier, from, to, points);
        let result = self.read_tier(tier, bucket, keys, from, to, now).await;
        self.noted(result).map(|series| Answer { tier, bucket, series })
    }

    async fn read_tier(
        &self,
        tier: Tier,
        bucket: i64,
        keys: &[String],
        from: i64,
        to: i64,
        now: i64,
    ) -> Result<Map<String, Value>, sqlx::Error> {
        let pool = self.db.pool();
        let mut conn = pool.acquire().await?;
        let rolled = format!(
            "SELECT b, SUM(avg * ms), SUM(ms), MIN(min), MAX(max)              FROM (SELECT avg, min, max, ms, (ts - ?) / ? AS b FROM {} WHERE key_id = ? AND ts >= ? AND ts <= ? AND ts < ?) AS r              GROUP BY b ORDER BY b",
            tier.table()
        );
        let end = to.saturating_add(1).min(now);
        let mut series = Map::new();
        for key in keys {
            let id: Option<i64> =
                sqlx::query_scalar("SELECT id FROM history_keys WHERE key = ?").bind(key).fetch_optional(&mut *conn).await?;
            let points: Vec<Value> = match (id, tier) {
                (None, _) => Vec::new(),
                (Some(id), Tier::Raw) => {
                    // From a HOLD before `from`: the reading still holding at the start draws the first buckets.
                    let rows = raw_rows(&mut conn, id, from, end).await?;
                    weigh(&rows, from, from, end, bucket).into_iter().map(|f| json!([f.ts, f.avg])).collect()
                }
                (Some(id), _) => {
                    // What the roll-up has taken, then the raw readings after its mark, so the line runs on to `to` (or now)
                    // instead of stopping at the last whole minute or hour.
                    let done = done_until(&mut conn, tier).await?.unwrap_or(i64::MIN);
                    let rows: Vec<(i64, f64, i64, f64, f64)> = sqlx::query_as(AssertSqlSafe(rolled.as_str()))
                        .bind(from)
                        .bind(bucket)
                        .bind(id)
                        .bind(from)
                        .bind(to)
                        .bind(done)
                        .fetch_all(&mut *conn)
                        .await?;
                    let mut buckets: BTreeMap<i64, (f64, i64, f64, f64)> =
                        rows.into_iter().map(|(b, sum, ms, min, max)| (b, (sum, ms, min, max))).collect();
                    let tail = done.max(from);
                    if tail < end {
                        let raw = raw_rows(&mut conn, id, tail, end).await?;
                        for f in weigh(&raw, from, tail, end, bucket) {
                            let b = buckets.entry(f.ts.saturating_sub(from) / bucket).or_insert((0.0, 0, f.min, f.max));
                            *b = (b.0 + f.avg * f.ms as f64, b.1 + f.ms, b.2.min(f.min), b.3.max(f.max));
                        }
                    }
                    buckets
                        .into_iter()
                        .filter(|(_, b)| b.1 > 0)
                        .map(|(k, (sum, ms, min, max))| json!([from.saturating_add(k.saturating_mul(bucket)), sum / ms as f64, min, max]))
                        .collect()
                }
            };
            series.insert(key.clone(), Value::Array(points));
        }
        Ok(series)
    }

    /// Runs `before` (the recorder dropping what it has not written) under the writer's lock, then deletes every reading and
    /// key and gives the space back to the disk.
    pub async fn clear(&self, before: impl FnOnce() + Send) -> Result<(), sqlx::Error> {
        let mut ids = self.ids.lock().await;
        before();
        *ids = None;
        let result = self.clear_with().await;
        self.noted(result)?;
        let result = self.give_back().await;
        self.noted(result)
    }

    async fn clear_with(&self) -> Result<(), sqlx::Error> {
        let mut tx = self.db.pool().begin().await?;
        for table in ["history_raw", "history_1m", "history_1h", "history_keys", "history_rollup"] {
            sqlx::query(AssertSqlSafe(format!("DELETE FROM {table}"))).execute(&mut *tx).await?;
        }
        tx.commit().await
    }

    /// How many keys have readings.
    pub async fn key_count(&self) -> Result<i64, sqlx::Error> {
        let result = sqlx::query_scalar("SELECT COUNT(*) FROM history_keys").fetch_one(self.db.pool()).await;
        self.noted(result)
    }
}

#[cfg(test)]
#[path = "history_store_tests.rs"]
mod tests;

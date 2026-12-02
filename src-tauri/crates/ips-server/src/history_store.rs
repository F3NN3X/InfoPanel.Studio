// Sensor history in studio.db (migrations/0001_history.sql): the writes, the roll-ups, retention and the reads behind
// GET /api/history. history.rs decides what is recorded and when.
//
// Three tiers. `history_raw` holds a reading per key per second for a day; `history_1m` the minutes rolled up from it (avg,
// min, max, n) for 30 days; `history_1h` the hours rolled up from the minutes, kept. A roll-up takes only whole buckets that
// have ended and remembers how far it ran (`history_rollup`), and retention never drops a row its roll-up has not taken, so a
// server that was off for a while loses nothing it had written. One writer at a time: the key ids, the batches, the
// maintenance and a clear all hold `ids`.
//
// The write cost: a full dashboard records 50 to 200 keys, one row each per second, in one transaction every few seconds;
// a row is about 20 bytes (the key is an id), so 200 keys keep roughly 350 MB of raw rows and 25 MB a month of minutes.
//
// Every statement is per key on the (key_id, ts) primary key, so none scans a table, and portable: integer division on
// epoch-ms integers, buckets grouped in a subquery, upserts as ON CONFLICT. The SQL built with `format!` (AssertSqlSafe) only
// ever takes a tier's table name and fixed aggregate expressions; every value is bound.

use std::collections::HashMap;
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
pub const RAW_KEEP: i64 = DAY;
pub const MINUTE_KEEP: i64 = 30 * DAY;
/// Rows per INSERT (3 parameters each, well under SQLite's limit).
const ROWS_PER_INSERT: usize = 300;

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
    let bucket = (to - from).max(1) / points.max(1);
    let holding: Vec<Tier> = TIERS.into_iter().filter(|t| t.keep().is_none_or(|keep| now - from <= keep)).collect();
    holding.iter().rev().find(|t| t.step() <= bucket).or(holding.first()).copied().unwrap_or(Tier::Hour)
}

/// The width of one point for a read of `from..=to` in about `points` points from `tier`: never under the tier's step.
pub fn bucket_for(tier: Tier, from: i64, to: i64, points: i64) -> i64 {
    let span = (to - from).max(1);
    let points = points.max(1);
    ((span + points - 1) / points).max(tier.step())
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

/// How far `tier`'s roll-up has run; 0 before its first.
async fn done_until(conn: &mut SqliteConnection, tier: Tier) -> Result<i64, sqlx::Error> {
    let done: Option<i64> =
        sqlx::query_scalar("SELECT done_until FROM history_rollup WHERE tier = ?").bind(tier.name()).fetch_optional(conn).await?;
    Ok(done.unwrap_or(0))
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

/// Rolls `from`'s rows of `[start, until)` into `into`'s buckets: averages weighted by their counts, so a minute of 60 readings
/// counts 60 times one of 30.
async fn roll_up(conn: &mut SqliteConnection, from: Tier, into: Tier, key_id: i64, start: i64, until: i64) -> Result<(), sqlx::Error> {
    let (avg, min, max, n) = match from {
        Tier::Raw => ("AVG(value)", "MIN(value)", "MAX(value)", "COUNT(*)"),
        _ => ("SUM(avg * n) / SUM(n)", "MIN(min)", "MAX(max)", "SUM(n)"),
    };
    let sql = format!(
        "INSERT INTO {into_table} (key_id, ts, avg, min, max, n) \
         SELECT key_id, b * ?, {avg}, {min}, {max}, {n} \
         FROM (SELECT *, ts / ? AS b FROM {from_table} WHERE key_id = ? AND ts >= ? AND ts < ?) AS r \
         WHERE true GROUP BY key_id, b \
         ON CONFLICT (key_id, ts) DO NOTHING",
        into_table = into.table(),
        from_table = from.table(),
    );
    sqlx::query(AssertSqlSafe(sql)).bind(into.step()).bind(into.step()).bind(key_id).bind(start).bind(until).execute(conn).await?;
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

    /// Writes `samples` in one transaction, giving new keys their ids.
    pub async fn insert(&self, samples: &[Sample]) -> Result<(), sqlx::Error> {
        if samples.is_empty() {
            return Ok(());
        }
        let mut ids = self.ids.lock().await;
        // On a failure the ids are read again next time: the rolled-back ones were never written.
        let result = self.insert_with(ids.take(), samples).await;
        self.noted(result).map(|written| *ids = Some(written))
    }

    async fn insert_with(&self, known: Option<HashMap<String, i64>>, samples: &[Sample]) -> Result<HashMap<String, i64>, sqlx::Error> {
        let mut tx = self.db.pool().begin().await?;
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
            insert.push(" ON CONFLICT (key_id, ts) DO NOTHING");
            insert.build().execute(&mut *tx).await?;
        }
        tx.commit().await?;
        Ok(ids)
    }

    /// The roll-ups up to `now`'s ended minute and hour, then retention, in one transaction.
    pub async fn maintain(&self, now: i64) -> Result<(), sqlx::Error> {
        let _writer = self.ids.lock().await;
        let result = self.maintain_with(now).await;
        self.noted(result)
    }

    async fn maintain_with(&self, now: i64) -> Result<(), sqlx::Error> {
        let mut tx = self.db.pool().begin().await?;
        let key_ids: Vec<i64> = sqlx::query_scalar("SELECT id FROM history_keys").fetch_all(&mut *tx).await?;
        let mut done = HashMap::new();
        for (from, into) in [(Tier::Raw, Tier::Minute), (Tier::Minute, Tier::Hour)] {
            let start = done_until(&mut tx, into).await?;
            let until = now.div_euclid(into.step()) * into.step();
            if until > start {
                for &id in &key_ids {
                    roll_up(&mut tx, from, into, id, start, until).await?;
                }
                set_done_until(&mut tx, into, until).await?;
            }
            done.insert(into, until.max(start));
        }
        // A row goes once it is past its tier's keep and its roll-up has taken it.
        for (tier, rolled_into) in [(Tier::Raw, Tier::Minute), (Tier::Minute, Tier::Hour)] {
            let keep = tier.keep().unwrap_or(i64::MAX);
            let cutoff = (now - keep).min(done[&rolled_into]);
            let sql = format!("DELETE FROM {} WHERE key_id = ? AND ts < ?", tier.table());
            for &id in &key_ids {
                sqlx::query(AssertSqlSafe(sql.as_str())).bind(id).bind(cutoff).execute(&mut *tx).await?;
            }
        }
        tx.commit().await
    }

    /// `keys`' points in `from..=to`, about `points` of them, from the tier `tier_for` picks.
    pub async fn read(&self, keys: &[String], from: i64, to: i64, points: i64, now: i64) -> Result<Answer, sqlx::Error> {
        let tier = tier_for(from, to, points, now);
        let bucket = bucket_for(tier, from, to, points);
        let result = self.read_tier(tier, bucket, keys, from, to).await;
        self.noted(result).map(|series| Answer { tier, bucket, series })
    }

    async fn read_tier(&self, tier: Tier, bucket: i64, keys: &[String], from: i64, to: i64) -> Result<Map<String, Value>, sqlx::Error> {
        let pool = self.db.pool();
        let sql = match tier {
            Tier::Raw => format!(
                "SELECT MIN(ts), AVG(value), MIN(value), MAX(value) \
                 FROM (SELECT ts, value, (ts - ?) / ? AS b FROM {} WHERE key_id = ? AND ts >= ? AND ts <= ?) AS r \
                 GROUP BY b ORDER BY b",
                tier.table()
            ),
            _ => format!(
                "SELECT MIN(ts), SUM(avg * n) / SUM(n), MIN(min), MAX(max) \
                 FROM (SELECT ts, avg, min, max, n, (ts - ?) / ? AS b FROM {} WHERE key_id = ? AND ts >= ? AND ts <= ?) AS r \
                 GROUP BY b ORDER BY b",
                tier.table()
            ),
        };
        let mut series = Map::new();
        for key in keys {
            let id: Option<i64> = sqlx::query_scalar("SELECT id FROM history_keys WHERE key = ?").bind(key).fetch_optional(pool).await?;
            let rows: Vec<(i64, f64, f64, f64)> = match id {
                Some(id) => {
                    sqlx::query_as(AssertSqlSafe(sql.as_str())).bind(from).bind(bucket).bind(id).bind(from).bind(to).fetch_all(pool).await?
                }
                None => Vec::new(),
            };
            let points = rows
                .into_iter()
                .map(|(ts, avg, min, max)| if tier == Tier::Raw { json!([ts, avg]) } else { json!([ts, avg, min, max]) })
                .collect();
            series.insert(key.clone(), Value::Array(points));
        }
        Ok(series)
    }

    /// Deletes every reading and key, then gives the space back to the disk.
    pub async fn clear(&self) -> Result<(), sqlx::Error> {
        let mut ids = self.ids.lock().await;
        *ids = None;
        let result = self.clear_with().await;
        self.noted(result)
    }

    async fn clear_with(&self) -> Result<(), sqlx::Error> {
        let mut tx = self.db.pool().begin().await?;
        for table in ["history_raw", "history_1m", "history_1h", "history_keys", "history_rollup"] {
            sqlx::query(AssertSqlSafe(format!("DELETE FROM {table}"))).execute(&mut *tx).await?;
        }
        tx.commit().await?;
        // SQLite's own upkeep, not a query: the file shrinks only after a VACUUM and the WAL after a checkpoint.
        sqlx::query("VACUUM").execute(self.db.pool()).await?;
        sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)").execute(self.db.pool()).await?;
        Ok(())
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

// Sensor history, recorded by the server so a graph opens with its past instead of empty: the keys the stored graphs and the
// alert rules read (history_keys.rs), sampled once a second while they have a number, written to studio.db
// (history_store.rs) every few seconds in one transaction, rolled up and pruned every minute.
//
// Where the numbers come from: the Data API's keys over one stream per key prefix (the alert engine's reader, alerts.rs
// `sse_connect`), the server's own namespaces (`weather.`, `battery.`, `ping.`) from their sources directly. A Data API key
// is recorded while its stream was heard from in the last `STALE`, so a stopped InfoPanel leaves a gap, not a flat line;
// every second is recorded, a steady value too, so a flat line still draws and the roll-ups' averages stay true.
//
// GET /api/history?key=&key=&from=&to=&points=  the keys' points (history_store.rs `Answer`), any device, like the readings
// GET /api/history/status                      `{ enabled, bytes, keys }` for Settings
// DELETE /api/history                          clears it: this computer only, with X-Dashboard-Control
//
// Without a database (db.rs could not open one) nothing is recorded and a read answers `{ enabled: false }`.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::Duration;

use axum::body::Body;
use axum::http::{Method, Response};
use serde_json::{json, Value};
use tokio::sync::watch;
use tokio::time::{interval_at, Instant, MissedTickBehavior};

use crate::alerts::{Connector, OnMessage, StreamHandle};
use crate::history_keys::{referenced_keys, streams_of, KEYS_MAX};
use crate::history_store::{Sample, Store, HOUR};
use crate::http::{self, Req};
use crate::request_guard::control_write_refusal;
use crate::weather::Readings;
use crate::{supervisor, App};

const TICK: Duration = Duration::from_secs(1);
/// Ticks between writes, and between roll-ups.
const FLUSH_EVERY: u64 = 5;
const MAINTAIN_EVERY: u64 = 60;
/// How long a Data API stream may stay silent before its keys stop being recorded (ms).
const STALE: i64 = 10_000;
const POINTS_DEFAULT: i64 = 120;
/// An InfoPanel graph keeps 4096 samples (src/lib/infopanel/render/scene.ts `GRAPH_HISTORY`).
const POINTS_MAX: i64 = 4096;
const KEYS_PER_READ: usize = 32;

/// One of the server's own namespaces and its readings now.
pub type Source = Box<dyn Fn() -> Arc<Readings> + Send + Sync>;
/// A canvas file's JSON by id (canvases.rs).
pub type CanvasOf = Box<dyn Fn(&str) -> Option<Value> + Send + Sync>;

/// How the recorder is built: tests swap the config, the clock and the streams.
pub struct Options {
    pub read_config: Box<dyn Fn() -> Option<Value> + Send + Sync>,
    pub canvas_of: CanvasOf,
    pub sources: Vec<(&'static str, Source)>,
    pub connect: Connector,
    pub now: Box<dyn Fn() -> i64 + Send + Sync>,
}

#[derive(Default)]
struct Inner {
    keys: Vec<String>,
    /// Each Data API key's stream.
    stream_of: HashMap<String, String>,
    /// Each Data API key's newest number.
    latest: HashMap<String, f64>,
    /// When each stream last sent anything.
    heard: HashMap<String, i64>,
    streams: Vec<(String, StreamHandle)>,
    pending: Vec<Sample>,
}

pub struct History {
    store: Option<Store>,
    options: Options,
    /// The keys are read again on the next tick (a config save).
    dirty: AtomicBool,
    me: Weak<History>,
    inner: Mutex<Inner>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The number a reading holds, as a graph reads it: its finite `value`.
fn number(reading: &Value) -> Option<f64> {
    reading.get("value").and_then(Value::as_f64).filter(|v| v.is_finite())
}

impl History {
    pub fn new(store: Option<Store>, options: Options) -> Arc<Self> {
        Arc::new_cyclic(|me| Self { store, options, dirty: AtomicBool::new(true), me: me.clone(), inner: Mutex::new(Inner::default()) })
    }

    pub fn enabled(&self) -> bool {
        self.store.is_some()
    }

    /// The config was saved: read the keys again on the next tick.
    pub fn reconfigure(&self) {
        self.dirty.store(true, Ordering::SeqCst);
    }

    /// The keys being recorded.
    pub fn keys(&self) -> Vec<String> {
        lock(&self.inner).keys.clone()
    }

    /// Reads the keys from the config and opens the streams they need, closing the rest; only changed streams reconnect.
    fn refresh(&self) {
        let config = (self.options.read_config)().unwrap_or(Value::Null);
        let keys = referenced_keys(&config, &*self.options.canvas_of, KEYS_MAX);
        let stream_of: HashMap<String, String> = streams_of(&config, &keys).into_iter().collect();
        let mut inner = lock(&self.inner);
        inner.streams.retain(|(url, _)| stream_of.values().any(|u| u == url));
        inner.latest.retain(|key, _| stream_of.contains_key(key));
        inner.heard.retain(|url, _| stream_of.values().any(|u| u == url));
        let mut wanted: Vec<&String> = stream_of.values().collect();
        wanted.sort();
        wanted.dedup();
        for url in wanted {
            if inner.streams.iter().any(|(open, _)| open == url) {
                continue;
            }
            let (me, from) = (self.me.clone(), url.clone());
            let on_message: OnMessage = Arc::new(move |message| {
                if let Some(history) = me.upgrade() {
                    history.feed(&from, &message);
                }
            });
            let handle = (self.options.connect)(url, on_message);
            inner.streams.push((url.clone(), handle));
        }
        inner.keys = keys;
        inner.stream_of = stream_of;
    }

    /// A message from the stream at `url`: the new numbers of the keys it carries for us, the removed keys gone.
    pub fn feed(&self, url: &str, message: &Value) {
        let now = (self.options.now)();
        let mut guard = lock(&self.inner);
        let inner = &mut *guard;
        inner.heard.insert(url.to_string(), now);
        for (key, reading) in message.get("sensors").and_then(Value::as_object).into_iter().flatten() {
            if inner.stream_of.get(key).is_none_or(|u| u != url) {
                continue;
            }
            match number(reading) {
                Some(v) => inner.latest.insert(key.clone(), v),
                None => inner.latest.remove(key),
            };
        }
        for key in message.get("removed").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str) {
            inner.latest.remove(key);
        }
    }

    /// One reading of every key that has a number now, kept for the next write.
    pub fn sample(&self, now: i64) {
        let own: Vec<(&str, Arc<Readings>)> = self.options.sources.iter().map(|(ns, read)| (*ns, read())).collect();
        let mut inner = lock(&self.inner);
        let taken: Vec<Sample> = inner
            .keys
            .iter()
            .filter_map(|key| {
                let value = match own.iter().find(|(ns, _)| key.starts_with(ns)) {
                    Some((_, readings)) => readings.get(key).and_then(number),
                    None => {
                        let url = inner.stream_of.get(key)?;
                        let fresh = inner.heard.get(url).is_some_and(|at| now - at <= STALE);
                        inner.latest.get(key).copied().filter(|_| fresh)
                    }
                }?;
                Some(Sample { key: key.clone(), ts: now, value })
            })
            .collect();
        inner.pending.extend(taken);
    }

    /// The readings taken since the last write.
    pub fn pending(&self) -> Vec<Sample> {
        lock(&self.inner).pending.clone()
    }

    /// Writes the readings taken; a failed write drops them (logged), so nothing piles up while the file is unwritable.
    pub async fn flush(&self) {
        let batch = std::mem::take(&mut lock(&self.inner).pending);
        if let (Some(store), false) = (&self.store, batch.is_empty()) {
            if let Err(e) = store.insert(&batch).await {
                log::error!(target: "server", "history: {} readings not written: {e}", batch.len());
            }
        }
    }

    /// One second of the recorder; `n` counts the ticks.
    pub async fn tick(&self, n: u64) {
        if self.dirty.swap(false, Ordering::SeqCst) {
            self.refresh();
        }
        let now = (self.options.now)();
        self.sample(now);
        if n.is_multiple_of(FLUSH_EVERY) || n.is_multiple_of(MAINTAIN_EVERY) {
            self.flush().await;
        }
        if let (Some(store), true) = (&self.store, n.is_multiple_of(MAINTAIN_EVERY)) {
            if let Err(e) = store.maintain(now).await {
                log::error!(target: "server", "history: the roll-up failed: {e}");
            }
        }
    }

    /// The recorder, until `shutdown`; nothing without a database.
    pub fn start(self: &Arc<Self>, shutdown: &watch::Receiver<bool>) {
        if !self.enabled() {
            return;
        }
        let history = Arc::clone(self);
        supervisor::spawn("history recorder", shutdown.clone(), move || {
            let history = Arc::clone(&history);
            async move {
                let mut ticks = interval_at(Instant::now() + TICK, TICK);
                ticks.set_missed_tick_behavior(MissedTickBehavior::Skip);
                let mut n: u64 = 0;
                loop {
                    ticks.tick().await;
                    n += 1;
                    history.tick(n).await;
                }
            }
        });
    }
}

/* ---------------- routes ---------------- */

/// What a read asks for.
#[derive(Debug, PartialEq)]
pub struct ReadQuery {
    pub keys: Vec<String>,
    pub from: i64,
    pub to: i64,
    pub points: i64,
}

/// A read's query (`?key=&key=&from=&to=&points=`, times in epoch ms): 1 to 32 keys, `to` now and `from` an hour before it
/// unless given, `from` before `to`, `points` 120 unless given, at most 4096.
pub fn parse_read(search: &str, now: i64) -> Result<ReadQuery, &'static str> {
    let pairs: Vec<(String, String)> =
        url::form_urlencoded::parse(search.trim_start_matches('?').as_bytes()).map(|(k, v)| (k.into_owned(), v.into_owned())).collect();
    let mut keys: Vec<String> = Vec::new();
    for (_, key) in pairs.iter().filter(|(k, _)| k == "key") {
        let key = key.trim();
        if !key.is_empty() && !keys.iter().any(|k| k == key) {
            keys.push(key.to_string());
        }
    }
    if keys.is_empty() || keys.len() > KEYS_PER_READ {
        return Err("send 1 to 32 keys as key=<sensor key>");
    }
    let int = |name: &str| -> Result<Option<i64>, &'static str> {
        match pairs.iter().find(|(k, _)| k == name) {
            None => Ok(None),
            Some((_, v)) => v.trim().parse::<i64>().map(Some).map_err(|_| "from, to and points are whole numbers"),
        }
    };
    let to = int("to")?.unwrap_or(now);
    let from = int("from")?.unwrap_or(to - HOUR);
    if from >= to {
        return Err("from is before to");
    }
    let points = int("points")?.unwrap_or(POINTS_DEFAULT).clamp(1, POINTS_MAX);
    Ok(ReadQuery { keys, from, to, points })
}

async fn read(app: &App, search: &str) -> Response<Body> {
    let history = &app.history;
    let now = (history.options.now)();
    let query = match parse_read(search, now) {
        Ok(query) => query,
        Err(error) => return http::text(400, error),
    };
    let Some(store) = &history.store else {
        return http::json(200, &json!({ "enabled": false, "series": {} }));
    };
    match store.read(&query.keys, query.from, query.to, query.points, now).await {
        Ok(answer) => http::json(200, &answer.to_json()),
        Err(e) => {
            log::error!(target: "server", "history: a read failed: {e}");
            http::text(500, "the history could not be read")
        }
    }
}

async fn status(app: &App) -> Response<Body> {
    let Some(store) = &app.history.store else {
        return http::json(200, &json!({ "enabled": false, "bytes": 0, "keys": 0 }));
    };
    let keys = store.key_count().await.unwrap_or(0);
    http::json(200, &json!({ "enabled": true, "bytes": store.db().size(), "keys": keys }))
}

/// Why a clear is refused: from another computer, or without the control write headers.
fn clear_refusal(req: &Req) -> Option<Response<Body>> {
    if !req.is_loopback() {
        return Some(http::text(403, "history is cleared on this computer only"));
    }
    let refusal = control_write_refusal(req.header("content-type").as_deref(), req.header("x-dashboard-control").as_deref())?;
    Some(http::text(refusal.status, refusal.message))
}

async fn clear(app: &App) -> Response<Body> {
    let Some(store) = &app.history.store else {
        return http::text(503, "there is no history database");
    };
    lock(&app.history.inner).pending.clear();
    match store.clear().await {
        Ok(()) => http::json(200, &json!({ "enabled": true, "bytes": store.db().size(), "keys": 0 })),
        Err(e) => {
            log::error!(target: "server", "history: clearing failed: {e}");
            http::text(500, "the history could not be cleared")
        }
    }
}

/// /api/history and /api/history/status.
pub async fn handle(app: &App, req: Req) -> std::io::Result<Response<Body>> {
    Ok(match req.path.as_str() {
        "/api/history" if req.method == Method::GET => read(app, &req.search).await,
        "/api/history" if req.method == Method::DELETE => match clear_refusal(&req) {
            Some(refusal) => refusal,
            None => clear(app).await,
        },
        "/api/history/status" if req.method == Method::GET => status(app).await,
        "/api/history" | "/api/history/status" => http::empty(405),
        _ => http::empty(404),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicI64;

    struct Fake {
        history: Arc<History>,
        opened: Arc<Mutex<Vec<String>>>,
        clock: Arc<AtomicI64>,
    }

    fn fake(read_config: impl Fn() -> Option<Value> + Send + Sync + 'static, ping: Readings) -> Fake {
        let opened = Arc::new(Mutex::new(Vec::new()));
        let clock = Arc::new(AtomicI64::new(1_000_000));
        let ping = Arc::new(ping);
        let history = History::new(
            None,
            Options {
                read_config: Box::new(read_config),
                canvas_of: Box::new(|_| None),
                sources: vec![("ping.", Box::new(move || Arc::clone(&ping)))],
                connect: Arc::new({
                    let opened = Arc::clone(&opened);
                    move |url, _| {
                        lock(&opened).push(url.to_string());
                        StreamHandle::none()
                    }
                }),
                now: Box::new({
                    let clock = Arc::clone(&clock);
                    move || clock.load(Ordering::SeqCst)
                }),
            },
        );
        Fake { history, opened, clock }
    }

    fn values(samples: &[Sample]) -> Vec<(&str, f64)> {
        samples.iter().map(|s| (s.key.as_str(), s.value)).collect()
    }

    #[tokio::test]
    async fn the_recorder_samples_its_keys_while_their_source_is_live() {
        let config = json!({ "profiles": [{ "placements": [{ "panel": { "widgets": [
            { "kind": "sparkline", "sensor": "gpu.load" },
            { "kind": "sparkline", "sensor": "gpu.name" },
            { "kind": "sparkline", "sensor": "ping.host.ms" },
        ] } }] }] });
        let ping = Readings::from([("ping.host.ms".to_string(), json!({ "value": 12.5, "unit": "ms" }))]);
        let f = fake(move || Some(config.clone()), ping);
        f.history.tick(1).await;
        assert_eq!(*lock(&f.opened), ["http://127.0.0.1:3921/events?prefix=gpu.&interval=1000"], "one stream, none for ping.");
        assert_eq!(values(&f.history.pending()), [("ping.host.ms", 12.5)], "no Data API number yet");

        let url = "http://127.0.0.1:3921/events?prefix=gpu.&interval=1000";
        f.history
            .feed(url, &json!({ "sensors": { "gpu.load": { "value": 40 }, "gpu.name": { "text": "RTX" }, "gpu.temp": { "value": 60 } } }));
        f.history.flush().await;
        f.history.sample(f.clock.load(Ordering::SeqCst));
        // A steady value is taken every second: the graph's flat line.
        f.history.sample(f.clock.load(Ordering::SeqCst) + 1000);
        assert_eq!(values(&f.history.pending()), [("gpu.load", 40.0), ("ping.host.ms", 12.5), ("gpu.load", 40.0), ("ping.host.ms", 12.5)]);

        // A stream silent past STALE stops its keys; a removed key stops at once.
        f.history.flush().await;
        f.history.sample(f.clock.load(Ordering::SeqCst) + STALE + 1);
        assert_eq!(values(&f.history.pending()), [("ping.host.ms", 12.5)]);
        f.history.flush().await;
        f.history.feed(url, &json!({ "sensors": {}, "removed": ["gpu.load"] }));
        f.history.sample(f.clock.load(Ordering::SeqCst));
        assert_eq!(values(&f.history.pending()), [("ping.host.ms", 12.5)]);
    }

    #[tokio::test]
    async fn a_config_save_reopens_only_the_streams_that_changed() {
        let config =
            Arc::new(Mutex::new(json!({ "alerts": { "rules": [{ "id": "a", "source": { "kind": "sensor", "key": "cpu.temp" } }] } })));
        let f = {
            let config = Arc::clone(&config);
            fake(move || Some(lock(&config).clone()), Readings::new())
        };
        f.history.tick(1).await;
        f.history.tick(2).await;
        assert_eq!(lock(&f.opened).len(), 1, "no save, no new stream");
        *lock(&config) = json!({ "alerts": { "rules": [
            { "id": "a", "source": { "kind": "sensor", "key": "cpu.temp" } },
            { "id": "b", "source": { "kind": "sensor", "key": "libre.fan" } },
        ] } });
        f.history.reconfigure();
        f.history.tick(3).await;
        assert_eq!(f.history.keys(), ["cpu.temp", "libre.fan"]);
        assert_eq!(
            *lock(&f.opened),
            ["http://127.0.0.1:3921/events?prefix=cpu.&interval=1000", "http://127.0.0.1:3921/events?prefix=libre.&interval=1000"]
        );
    }

    #[test]
    fn a_read_query_takes_its_keys_and_span_with_defaults() {
        let now = 10 * HOUR;
        assert_eq!(
            parse_read("?key=a.b&key=c&key=a.b&key=%20", now),
            Ok(ReadQuery { keys: vec!["a.b".into(), "c".into()], from: 9 * HOUR, to: now, points: 120 })
        );
        assert_eq!(parse_read("key=a&from=5&to=9&points=99999", now).map(|q| (q.from, q.to, q.points)), Ok((5, 9, 4096)));
        assert!(parse_read("from=1", now).is_err());
        assert!(parse_read("key=a&from=9&to=9", now).is_err());
        assert!(parse_read("key=a&points=lots", now).is_err());
        let many: String = (0..33).map(|i| format!("key=k{i}&")).collect();
        assert!(parse_read(&many, now).is_err());
    }
}

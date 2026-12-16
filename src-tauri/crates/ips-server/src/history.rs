// Sensor history, recorded by the server so a graph opens with its past instead of empty: the keys the stored graphs and the
// alert rules read (history_keys.rs), sampled once a second while they have a number, written to studio.db
// (history_store.rs) every few seconds in one transaction, rolled up and pruned every minute. Sampling and writing are two
// tasks: a slow write or a long catch-up never holds up the next second's sample.
//
// Where the numbers come from: the Data API's keys over one stream per key prefix (the alert engine's reader, alerts.rs
// `sse_connect`; a prefix both read is streamed twice for now, a shared stream being the follow-up), the server's own
// namespaces (`weather.`, `battery.`, `ping.`, `steam.`) from their sources directly. A Data API key is recorded while its stream was
// heard from in the last `STALE`, so a stopped InfoPanel leaves a gap, not a flat line. A reading is written when its value
// changed, when the key comes back after a gap, or every `FLAT_EVERY` while it holds: a read draws the held value in between,
// and the roll-ups weigh it by how long it held.
//
// GET /api/history?key=&key=&from=&to=&points=  the keys' points (history_store.rs `Answer`), any device, like the readings
// GET /api/history/status                      `{ enabled, bytes, keys, recording, keep }` for Settings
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

use crate::alerts::{Connector, OnEvent, StreamEvent, StreamHandle};
use crate::history_keys::{referenced_keys, streams_of, KEYS_MAX};
use crate::history_store::{Sample, Store, FLAT_EVERY, HOUR, MINUTE_KEEP, RAW_KEEP, SPAN_MAX};
use crate::http::{self, Req};
use crate::request_guard::control_write_refusal;
use crate::stopping::Stopping;
use crate::weather::Readings;
use crate::{supervisor, App};

const TICK: Duration = Duration::from_secs(1);
/// How often the writer runs, and every how many runs it rolls up and prunes.
const WRITE_EVERY: Duration = Duration::from_secs(5);
const MAINTAIN_EVERY: u64 = 12;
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
    /// Each key's last reading taken (its time and value), while it has one.
    last: HashMap<String, (i64, f64)>,
    pending: Vec<Sample>,
    /// The batch a write has taken and not finished: what `stop` writes again when the shutdown cut that write short.
    in_flight: Vec<Sample>,
}

pub struct History {
    store: Option<Store>,
    options: Options,
    /// The keys are read again on the next tick (a config or canvas save, or a config that could not be read).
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

    /// The config or a canvas was saved: read the keys again on the next tick.
    pub fn reconfigure(&self) {
        self.dirty.store(true, Ordering::SeqCst);
    }

    /// The keys being recorded.
    pub fn keys(&self) -> Vec<String> {
        lock(&self.inner).keys.clone()
    }

    /// Reads the keys from the config and opens the streams they need, closing the rest; only changed streams reconnect. A
    /// config that can't be read (mid-write, say) keeps the keys as they are and is read again on the next tick.
    fn refresh(&self) {
        let Some(config) = (self.options.read_config)() else {
            self.dirty.store(true, Ordering::SeqCst);
            return;
        };
        let keys = referenced_keys(&config, &*self.options.canvas_of, KEYS_MAX);
        let stream_of: HashMap<String, String> = streams_of(&config, &keys).into_iter().collect();
        let mut inner = lock(&self.inner);
        inner.streams.retain(|(url, _)| stream_of.values().any(|u| u == url));
        inner.latest.retain(|key, _| stream_of.contains_key(key));
        inner.heard.retain(|url, _| stream_of.values().any(|u| u == url));
        inner.last.retain(|key, _| keys.contains(key));
        let mut wanted: Vec<&String> = stream_of.values().collect();
        wanted.sort();
        wanted.dedup();
        for url in wanted {
            if inner.streams.iter().any(|(open, _)| open == url) {
                continue;
            }
            let (me, from) = (self.me.clone(), url.clone());
            let on_event: OnEvent = Arc::new(move |event| {
                if let (StreamEvent::Message(message), Some(history)) = (event, me.upgrade()) {
                    history.feed(&from, &message);
                }
            });
            let handle = (self.options.connect)(url, on_event);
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

    /// One reading of every key that has a number now, kept for the next write when it changed, came back, or is due again.
    pub fn sample(&self, now: i64) {
        let own: Vec<(&str, Arc<Readings>)> = self.options.sources.iter().map(|(ns, read)| (*ns, read())).collect();
        let mut guard = lock(&self.inner);
        let inner = &mut *guard;
        let readings: Vec<(String, Option<f64>)> = inner
            .keys
            .iter()
            .map(|key| {
                let value = match own.iter().find(|(ns, _)| key.starts_with(ns)) {
                    Some((_, readings)) => readings.get(key).and_then(number),
                    None => inner.stream_of.get(key).and_then(|url| {
                        let fresh = inner.heard.get(url).is_some_and(|at| now - at <= STALE);
                        inner.latest.get(key).copied().filter(|_| fresh)
                    }),
                };
                (key.clone(), value)
            })
            .collect();
        for (key, value) in readings {
            let Some(value) = value else {
                // Gone: its next reading is written whatever it is.
                inner.last.remove(&key);
                continue;
            };
            let due = inner.last.get(&key).is_none_or(|&(at, was)| was != value || now - at >= FLAT_EVERY);
            if due {
                inner.last.insert(key.clone(), (now, value));
                inner.pending.push(Sample { key, ts: now, value });
            }
        }
    }

    /// The readings taken since the last write.
    pub fn pending(&self) -> Vec<Sample> {
        lock(&self.inner).pending.clone()
    }

    /// Writes the readings taken, taken under the writer's lock so a clear can't fall between. A failed write drops them
    /// (logged), so nothing piles up while the file is unwritable, and forgets them as taken: their keys' next readings are
    /// taken whatever they are, so a value that changed in a dropped batch is not missing for up to `FLAT_EVERY`.
    pub async fn flush(&self) {
        let Some(store) = &self.store else {
            lock(&self.inner).pending.clear();
            return;
        };
        let now = (self.options.now)();
        let written = store
            .write(now, || {
                let mut inner = lock(&self.inner);
                let batch = std::mem::take(&mut inner.pending);
                inner.in_flight = batch.clone();
                batch
            })
            .await;
        let mut inner = lock(&self.inner);
        let batch = std::mem::take(&mut inner.in_flight);
        if let Err(e) = written {
            log::error!(target: "server", "history: {} readings not written: {e}", batch.len());
            for sample in &batch {
                inner.last.remove(&sample.key);
            }
        }
    }

    /// Deletes every reading, with what was taken and not written yet.
    pub async fn clear(&self) -> Result<(), sqlx::Error> {
        let Some(store) = &self.store else { return Ok(()) };
        store
            .clear(|| {
                let mut inner = lock(&self.inner);
                inner.pending.clear();
                inner.last.clear();
            })
            .await
    }

    /// One second of the sampler.
    pub fn sample_tick(&self) {
        if self.dirty.swap(false, Ordering::SeqCst) {
            self.refresh();
        }
        self.sample((self.options.now)());
    }

    /// One run of the writer; `n` counts the runs. The roll-up goes after the write, so it sees every reading before its time.
    pub async fn write_tick(&self, n: u64) {
        self.flush().await;
        if let (Some(store), true) = (&self.store, n.is_multiple_of(MAINTAIN_EVERY)) {
            if let Err(e) = store.maintain((self.options.now)()).await {
                log::error!(target: "server", "history: the roll-up failed: {e}");
            }
        }
    }

    /// The sampler and the writer, until `shutdown`; nothing without a database.
    pub fn start(self: &Arc<Self>, shutdown: &watch::Receiver<bool>) {
        if !self.enabled() {
            return;
        }
        let history = Arc::clone(self);
        supervisor::spawn("history sampler", shutdown.clone(), move || {
            let history = Arc::clone(&history);
            async move {
                let mut ticks = interval_at(Instant::now() + TICK, TICK);
                ticks.set_missed_tick_behavior(MissedTickBehavior::Skip);
                loop {
                    ticks.tick().await;
                    history.sample_tick();
                }
            }
        });
        let history = Arc::clone(self);
        supervisor::spawn("history writer", shutdown.clone(), move || {
            let history = Arc::clone(&history);
            async move {
                let mut ticks = interval_at(Instant::now() + WRITE_EVERY, WRITE_EVERY);
                ticks.set_missed_tick_behavior(MissedTickBehavior::Delay);
                let mut n: u64 = 0;
                loop {
                    ticks.tick().await;
                    n += 1;
                    history.write_tick(n).await;
                }
            }
        });
    }

    /// `flush`, with the batch of a write that was cut short first: only once the shutdown has ended the writer.
    pub async fn flush_all(&self) {
        {
            let mut inner = lock(&self.inner);
            let mut again = std::mem::take(&mut inner.in_flight);
            again.append(&mut inner.pending);
            inner.pending = again;
        }
        self.flush().await;
    }

    /// The server is stopping: what was taken is written, the WAL checkpointed and the file closed. The shutdown aborts the
    /// writer task, so a write it had under way may never have committed: its batch goes again, first. A batch written twice
    /// is harmless, a reading's (key, time) row being replaced. Each step is a stage of `stopping`.
    pub async fn stop(&self, stopping: &Stopping) {
        stopping.during("history flush", self.flush_all()).await;
        if let Some(store) = &self.store {
            stopping.during("WAL checkpoint", store.db().checkpoint()).await;
            stopping.during("studio.db close", store.db().pool().close()).await;
        }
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
/// unless given, `from` before `to` and at most `SPAN_MAX` before it (an earlier one is moved up), `points` 120 unless given,
/// 1 to 4096.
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
    let from = int("from")?.unwrap_or(to.saturating_sub(HOUR));
    if from >= to {
        return Err("from is before to");
    }
    let from = from.max(to.saturating_sub(SPAN_MAX));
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

/// What Settings shows: the file's size, the keys with readings and those recorded now, and how long each tier keeps them.
async fn status(app: &App) -> Response<Body> {
    let keep = json!({ "raw": RAW_KEEP, "minute": MINUTE_KEEP });
    let Some(store) = &app.history.store else {
        return http::json(200, &json!({ "enabled": false, "bytes": 0, "keys": 0, "recording": 0, "keep": keep }));
    };
    let keys = store.key_count().await.unwrap_or(0);
    let recording = app.history.keys().len();
    http::json(200, &json!({ "enabled": true, "bytes": store.db().size(), "keys": keys, "recording": recording, "keep": keep }))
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
    match app.history.clear().await {
        Ok(()) => {
            let keep = json!({ "raw": RAW_KEEP, "minute": MINUTE_KEEP });
            let recording = app.history.keys().len();
            http::json(200, &json!({ "enabled": true, "bytes": store.db().size(), "keys": 0, "recording": recording, "keep": keep }))
        }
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
    use crate::db::Db;
    use std::sync::atomic::AtomicI64;

    struct Fake {
        history: Arc<History>,
        opened: Arc<Mutex<Vec<String>>>,
        clock: Arc<AtomicI64>,
    }

    fn fake_with(store: Option<Store>, read_config: impl Fn() -> Option<Value> + Send + Sync + 'static, ping: Readings) -> Fake {
        let opened = Arc::new(Mutex::new(Vec::new()));
        let clock = Arc::new(AtomicI64::new(1_000_000));
        let ping = Arc::new(ping);
        let history = History::new(
            store,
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

    fn fake(read_config: impl Fn() -> Option<Value> + Send + Sync + 'static, ping: Readings) -> Fake {
        fake_with(None, read_config, ping)
    }

    fn values(samples: &[Sample]) -> Vec<(&str, f64)> {
        samples.iter().map(|s| (s.key.as_str(), s.value)).collect()
    }

    fn sparklines(keys: &[&str]) -> Value {
        let widgets: Vec<Value> = keys.iter().map(|k| json!({ "kind": "sparkline", "sensor": k })).collect();
        json!({ "profiles": [{ "placements": [{ "panel": { "widgets": widgets } }] }] })
    }

    #[tokio::test]
    async fn the_recorder_takes_a_reading_when_it_changes_comes_back_or_is_due() {
        let config = sparklines(&["gpu.load", "gpu.name", "ping.host.ms"]);
        let ping = Readings::from([("ping.host.ms".to_string(), json!({ "value": 12.5, "unit": "ms" }))]);
        let f = fake(move || Some(config.clone()), ping);
        let t0 = f.clock.load(Ordering::SeqCst);
        let at = |t: i64| f.clock.store(t, Ordering::SeqCst);
        let url = "http://127.0.0.1:3921/events?prefix=gpu.&interval=1000";
        f.history.sample_tick();
        assert_eq!(*lock(&f.opened), [url], "one stream, none for ping.");
        assert_eq!(values(&f.history.pending()), [("ping.host.ms", 12.5)], "no Data API number yet");
        f.history.flush().await;

        f.history
            .feed(url, &json!({ "sensors": { "gpu.load": { "value": 40 }, "gpu.name": { "text": "RTX" }, "gpu.temp": { "value": 60 } } }));
        f.history.sample(t0 + 1000);
        // A value that holds is not taken again until it is due; a changed one is taken at once.
        f.history.sample(t0 + 2000);
        at(t0 + 2500);
        f.history.feed(url, &json!({ "sensors": { "gpu.load": { "value": 41 } } }));
        f.history.sample(t0 + 3000);
        assert_eq!(values(&f.history.pending()), [("gpu.load", 40.0), ("gpu.load", 41.0)]);
        f.history.flush().await;
        at(t0 + FLAT_EVERY);
        f.history.feed(url, &json!({ "sensors": {} }));
        f.history.sample(t0 + FLAT_EVERY);
        assert_eq!(values(&f.history.pending()), [("ping.host.ms", 12.5)], "the ping held 30 s, the load 27 s");
        f.history.flush().await;

        // A stream silent past STALE stops its keys; when it speaks again the held value is taken at once.
        f.history.sample(t0 + FLAT_EVERY + STALE + 1);
        assert!(f.history.pending().is_empty());
        at(t0 + FLAT_EVERY + STALE + 2);
        f.history.feed(url, &json!({ "sensors": {} }));
        f.history.sample(t0 + FLAT_EVERY + STALE + 2);
        assert_eq!(values(&f.history.pending()), [("gpu.load", 41.0)]);
        f.history.flush().await;
        f.history.feed(url, &json!({ "sensors": {}, "removed": ["gpu.load"] }));
        f.history.sample(t0 + FLAT_EVERY + STALE + 3);
        assert!(f.history.pending().is_empty());
    }

    #[tokio::test]
    async fn a_config_save_reopens_only_the_streams_that_changed() {
        let config =
            Arc::new(Mutex::new(json!({ "alerts": { "rules": [{ "id": "a", "source": { "kind": "sensor", "key": "cpu.temp" } }] } })));
        let f = {
            let config = Arc::clone(&config);
            fake(move || Some(lock(&config).clone()), Readings::new())
        };
        f.history.sample_tick();
        f.history.sample_tick();
        assert_eq!(lock(&f.opened).len(), 1, "no save, no new stream");
        *lock(&config) = json!({ "alerts": { "rules": [
            { "id": "a", "source": { "kind": "sensor", "key": "cpu.temp" } },
            { "id": "b", "source": { "kind": "sensor", "key": "libre.fan" } },
        ] } });
        f.history.reconfigure();
        f.history.sample_tick();
        assert_eq!(f.history.keys(), ["cpu.temp", "libre.fan"]);
        assert_eq!(
            *lock(&f.opened),
            ["http://127.0.0.1:3921/events?prefix=cpu.&interval=1000", "http://127.0.0.1:3921/events?prefix=libre.&interval=1000"]
        );
    }

    #[tokio::test]
    async fn a_config_that_cannot_be_read_keeps_the_keys_and_is_read_again() {
        let config = Arc::new(Mutex::new(Some(sparklines(&["gpu.load"]))));
        let f = {
            let config = Arc::clone(&config);
            fake(move || lock(&config).clone(), Readings::new())
        };
        f.history.sample_tick();
        assert_eq!(f.history.keys(), ["gpu.load"]);
        // Mid-write: unreadable. The keys stay, and every tick tries again until it reads.
        *lock(&config) = None;
        f.history.reconfigure();
        f.history.sample_tick();
        f.history.sample_tick();
        assert_eq!(f.history.keys(), ["gpu.load"]);
        assert_eq!(lock(&f.opened).len(), 1, "its stream stays open");
        *lock(&config) = Some(sparklines(&["gpu.load", "cpu.load"]));
        f.history.sample_tick();
        assert_eq!(f.history.keys(), ["gpu.load", "cpu.load"]);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_clear_racing_a_flush_never_leaves_a_reading_behind() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(Arc::new(Db::open(dir.path()).await.unwrap()));
        let ping = Readings::from([("ping.host.ms".to_string(), json!({ "value": 1 }))]);
        let f = fake_with(Some(store), || Some(sparklines(&["ping.host.ms"])), ping);
        f.history.sample_tick();
        for round in 0..30 {
            f.history.sample(1_000_000 + (round + 1) * FLAT_EVERY);
            let (flusher, clearer) = (Arc::clone(&f.history), Arc::clone(&f.history));
            let flush = tokio::spawn(async move { flusher.flush().await });
            let clear = tokio::spawn(async move { clearer.clear().await.unwrap() });
            let _ = tokio::join!(flush, clear);
            // Either order is fine; a reading the clear came after must not survive it.
            let store = f.history.store.as_ref().unwrap();
            let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM history_raw").fetch_one(store.db().pool()).await.unwrap();
            let pending = f.history.pending().len() as i64;
            assert_eq!((rows, pending), (0, 0), "round {round}");
            f.history.clear().await.unwrap();
        }
    }

    async fn raw_count(dir: &std::path::Path) -> i64 {
        let db = Db::open(dir).await.unwrap();
        let n = sqlx::query_scalar("SELECT COUNT(*) FROM history_raw").fetch_one(db.pool()).await.unwrap();
        db.close().await;
        n
    }

    #[tokio::test]
    async fn a_dropped_write_has_its_keys_taken_again_at_once() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(Arc::new(Db::open(dir.path()).await.unwrap()));
        let ping = Readings::from([("ping.host.ms".to_string(), json!({ "value": 3 }))]);
        let f = fake_with(Some(store), || Some(sparklines(&["ping.host.ms"])), ping);
        f.history.sample_tick();
        assert_eq!(f.history.pending().len(), 1);
        // The file stops taking writes: the batch is dropped.
        f.history.store.as_ref().unwrap().db().pool().close().await;
        f.history.flush().await;
        assert!(f.history.pending().is_empty());
        // The same value a second later: taken again, not left out as written for 30 s.
        f.history.sample(1_000_000 + 1000);
        assert_eq!(values(&f.history.pending()), [("ping.host.ms", 3.0)]);
    }

    #[tokio::test]
    async fn the_readings_taken_before_a_stop_are_in_the_file_after_it() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(Arc::new(Db::open(dir.path()).await.unwrap()));
        let ping = Readings::from([("ping.host.ms".to_string(), json!({ "value": 3 }))]);
        let f = fake_with(Some(store), || Some(sparklines(&["ping.host.ms"])), ping);
        f.history.sample_tick();
        // A write the shutdown aborted after it took its batch: in flight, never committed.
        {
            let mut inner = lock(&f.history.inner);
            inner.in_flight = std::mem::take(&mut inner.pending);
        }
        f.history.sample(1_000_000 + FLAT_EVERY);
        f.history.stop(&Stopping::default()).await;
        assert_eq!(raw_count(dir.path()).await, 2, "the cut-short batch and the last sample both written");
    }

    #[test]
    fn a_read_query_takes_its_keys_and_span_with_defaults_and_clamps() {
        let now = 10 * HOUR;
        assert_eq!(
            parse_read("?key=a.b&key=c&key=a.b&key=%20", now),
            Ok(ReadQuery { keys: vec!["a.b".into(), "c".into()], from: 9 * HOUR, to: now, points: 120 })
        );
        assert_eq!(parse_read("key=a&from=5&to=9&points=99999", now).map(|q| (q.from, q.to, q.points)), Ok((5, 9, 4096)));
        assert_eq!(parse_read("key=a&points=-5", now).map(|q| q.points), Ok(1));
        assert!(parse_read("from=1", now).is_err());
        assert!(parse_read("key=a&from=9&to=9", now).is_err());
        assert!(parse_read("key=a&points=lots", now).is_err());
        assert!(parse_read("key=a&to=99999999999999999999", now).is_err(), "past i64: not a whole number we take");
        let many: String = (0..33).map(|i| format!("key=k{i}&")).collect();
        assert!(parse_read(&many, now).is_err());
        // The extremes: the span is cut to SPAN_MAX, nothing overflows.
        let (min, max) = (i64::MIN, i64::MAX);
        assert_eq!(parse_read(&format!("key=a&from={min}&to={max}"), now).map(|q| (q.from, q.to)), Ok((max - SPAN_MAX, max)));
        assert_eq!(parse_read(&format!("key=a&to={min}"), now), Err("from is before to"));
        assert_eq!(parse_read(&format!("key=a&from={min}&to={}", min + 1), now).map(|q| q.from), Ok(min));
    }

    #[tokio::test]
    async fn a_read_at_the_extremes_answers_without_panicking() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(Arc::new(Db::open(dir.path()).await.unwrap()));
        store.insert(&[Sample { key: "a".into(), ts: 5_000, value: 1.0 }]).await.unwrap();
        for (search, now) in [
            (format!("key=a&from={}&to={}&points=4096", i64::MIN, i64::MAX), i64::MAX),
            (format!("key=a&from={}&to={}", i64::MIN, i64::MIN + 1), i64::MIN),
            (format!("key=a&from={}&to={}&points=1", i64::MAX - 1, i64::MAX), 0),
            ("key=a&from=0&to=10000&points=4096".to_string(), 10_000),
        ] {
            let q = parse_read(&search, now).unwrap();
            assert!(store.read(&q.keys, q.from, q.to, q.points, now).await.is_ok(), "{search}");
        }
    }
}

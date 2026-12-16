// A server's stop when something holds it up (R1): the alerts write, the history flush, a request that never ends, another server's stop.
// What was taken is saved, or the stop says what was not and in which stage it was.

use std::path::Path;
use std::time::Duration;

use serde_json::{json, Value};
use sqlx::Connection;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::oneshot;
use tokio::task::JoinHandle;

use crate::{bind_with_home, config::now_ms, Bound, ServerConfig, Stopping};

const STREAM: &str = "http://127.0.0.1:3921/events?prefix=gpu.&interval=1000";

/// A server on `dir` whose config graphs one sensor and has one alert rule.
async fn start(dir: &Path, port: u16) -> Bound {
    let data = dir.join("data");
    std::fs::create_dir_all(&data).unwrap();
    let source = json!({ "kind": "sensor", "key": "gpu.load", "op": ">", "value": 80, "forSeconds": 0 });
    let config = json!({
        "version": 21,
        "profiles": [{ "id": "p", "placements": [
            { "id": "a", "module": "panel", "panel": { "widgets": [{ "id": "w", "kind": "sparkline", "sensor": "gpu.load" }] } },
        ] }],
        "alerts": { "enabled": true, "rules": [{ "id": "r1", "enabled": true, "severity": "info", "source": source, "outputs": {} }] },
    });
    std::fs::write(data.join("config.json"), config.to_string()).unwrap();
    let cfg = ServerConfig {
        host: "127.0.0.1".into(),
        port,
        allowed_hosts: vec![],
        allow_remote_edit: false,
        allow_remote_upload: false,
        action_runner: false,
        obs_stream: false,
        agent_approvals: vec![],
        agent_key_file: Some(dir.join("agent.key")),
        dist: dir.join("dist"),
        data_dir: data,
        infopanel_dir: dir.join("infopanel"),
        debug: false,
        version: "9.9.9".into(),
    };
    bind_with_home(cfg, dir.join("home")).await.expect("binds")
}

/// A reading taken and an alert shown, neither on disk yet.
fn take(bound: &Bound, value: i64) {
    let history = &bound.app.history;
    history.sample_tick();
    history.feed(STREAM, &json!({ "sensors": { "gpu.load": { "value": value } } }));
    history.sample(now_ms() + value);
    assert_eq!(history.pending().len(), 1);
    bound.app.alerts.act(&json!({ "action": "test", "ruleId": "r1" })).unwrap();
}

struct Running {
    port: u16,
    stopping: Stopping,
    stop: oneshot::Sender<()>,
    done: JoinHandle<Result<(), String>>,
}

fn serve(bound: Bound) -> Running {
    let (port, stopping) = (bound.port(), bound.stopping());
    let (stop, stopped) = oneshot::channel::<()>();
    let done = tokio::spawn(bound.serve_until_stopped(async {
        let _ = stopped.await;
    }));
    Running { port, stopping, stop, done }
}

/// Waits until `stopping` says `text`.
async fn reaches(stopping: &Stopping, text: &str) {
    for _ in 0..1000 {
        if stopping.to_string().contains(text) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("never {text}: {stopping}");
}

/// Waits until the save of a stop that waits for its requests is done.
async fn saved_early(stopping: &Stopping) {
    reaches(stopping, "early save").await;
    while stopping.to_string().contains("early save still running") {
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

async fn saved(done: JoinHandle<Result<(), String>>) -> Result<(), String> {
    tokio::time::timeout(Duration::from_secs(10), done).await.expect("stops").unwrap()
}

/// How long a finished stage of `stopping` took, ms.
fn took(stopping: &Stopping, stage: &str) -> u64 {
    let text = stopping.to_string();
    let part = text.split(", ").find_map(|p| p.strip_prefix(stage)).unwrap_or_else(|| panic!("no {stage}: {text}"));
    part.trim().strip_suffix(" ms").and_then(|n| n.parse().ok()).unwrap_or_else(|| panic!("{stage} not finished: {text}"))
}

/// What a server started on `dir` now finds: its readings, and the alerts in its history.
async fn kept(bound: &Bound) -> (i64, usize) {
    let pool = bound.app.db.as_ref().expect("studio.db").pool();
    let readings = sqlx::query_scalar("SELECT COUNT(*) FROM history_raw").fetch_one(pool).await.unwrap();
    (readings, bound.app.alerts.history().as_array().map_or(0, Vec::len))
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_alerts_write_past_its_limit_is_named_and_the_readings_are_saved() {
    let dir = tempfile::tempdir().unwrap();
    let bound = start(dir.path(), 0).await;
    take(&bound, 90);
    let lock = crate::alerts::file_lock(&dir.path().join("data/alerts.json"));
    let (release, released) = std::sync::mpsc::channel::<()>();
    let (ready, is_held) = std::sync::mpsc::channel::<()>();
    let holder = std::thread::spawn(move || {
        let _held = lock.lock().unwrap();
        ready.send(()).unwrap();
        let _ = released.recv();
    });
    is_held.recv().unwrap();
    let Running { stopping, stop, done, .. } = serve(bound);
    let _ = stop.send(());
    reaches(&stopping, "tasks ending").await;
    drop(release);
    let error = saved(done).await.unwrap_err();
    assert!(error.contains("alerts.json was not written within 2000 ms"), "{error}");
    assert!(stopping.to_string().contains("alerts write not done after "), "{stopping}");
    holder.join().unwrap();
    // The late write still lands before the next server reads the file.
    assert_eq!(kept(&start(dir.path(), 0).await).await, (1, 1));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_history_flush_that_has_to_wait_is_named_and_still_saves() {
    let dir = tempfile::tempdir().unwrap();
    let bound = start(dir.path(), 0).await;
    take(&bound, 90);
    // Another connection writes: SQLite has one writer at a time.
    let options = sqlx::sqlite::SqliteConnectOptions::new().filename(dir.path().join("data/studio.db"));
    let mut other = sqlx::SqliteConnection::connect_with(&options).await.unwrap();
    sqlx::query("BEGIN IMMEDIATE").execute(&mut other).await.unwrap();
    let Running { stopping, stop, done, .. } = serve(bound);
    let _ = stop.send(());
    reaches(&stopping, "history flush still running").await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    sqlx::query("ROLLBACK").execute(&mut other).await.unwrap();
    other.close().await.unwrap();
    assert_eq!(saved(done).await, Ok(()));
    assert!(took(&stopping, "history flush") >= 300, "{stopping}");
    assert_eq!(kept(&start(dir.path(), 0).await).await, (1, 1));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_server_dropped_while_a_request_never_ends_leaves_its_port_and_what_was_on_disk() {
    let dir = tempfile::tempdir().unwrap();
    let bound = start(dir.path(), 0).await;
    take(&bound, 90);
    bound.app.history.flush().await;
    bound.app.alerts.save().unwrap();
    let Running { port, stopping, stop, done } = serve(bound);
    let mut hung = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    let head = format!(
        "POST /api/config HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nX-Dashboard-Config: 1\r\nContent-Length: 9\r\n\r\n"
    );
    hung.write_all(head.as_bytes()).await.unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    let _ = stop.send(());
    reaches(&stopping, "open requests still running").await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(!done.is_finished(), "{stopping}");
    done.abort();
    assert!(done.await.unwrap_err().is_cancelled());
    assert_eq!(stopping.to_string(), "open requests still running (began at 0 ms)", "the drop is no end of the stage");
    // The same port and data at once, with the old client still there; a normal stop then.
    let again = start(dir.path(), port).await;
    assert_eq!(kept(&again).await, (1, 1));
    let Running { stop, done, .. } = serve(again);
    let _ = stop.send(());
    assert_eq!(saved(done).await, Ok(()));
    drop(hung);
}

/// A config save whose body is still to come: the connection, and the body to send.
async fn hung_save(port: u16) -> (tokio::net::TcpStream, &'static str) {
    let body = r#"{"version":21,"profiles":[{"id":"old"}]}"#;
    let mut hung = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    let head = format!(
        "POST /api/config HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nX-Dashboard-Config: 1\r\nContent-Length: {}\r\n\r\n",
        body.len()
    );
    hung.write_all(head.as_bytes()).await.unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    (hung, body)
}

async fn answer(mut client: tokio::net::TcpStream) -> String {
    let mut answer = Vec::new();
    let _ = tokio::time::timeout(Duration::from_secs(5), client.read_to_end(&mut answer)).await.expect("an answer or an end");
    String::from_utf8_lossy(&answer).into_owned()
}

/// A stop that has waited a second for a request writes what it holds, so a drop at the limit loses none of it.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_server_dropped_while_a_request_never_ends_keeps_the_last_alert_and_reading() {
    let dir = tempfile::tempdir().unwrap();
    let bound = start(dir.path(), 0).await;
    take(&bound, 90);
    let Running { port, stopping, stop, done } = serve(bound);
    let hung = hung_save(port).await;
    let _ = stop.send(());
    saved_early(&stopping).await;
    done.abort();
    assert!(done.await.unwrap_err().is_cancelled());
    assert_eq!(kept(&start(dir.path(), port).await).await, (1, 1));
    drop(hung);
}

/// The same wait, and the request ends after all: it is answered, nothing was closed under it, and the last writes find nothing new.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_request_that_ends_late_is_answered_and_nothing_is_written_twice() {
    let dir = tempfile::tempdir().unwrap();
    let bound = start(dir.path(), 0).await;
    take(&bound, 90);
    let Running { port, stopping, stop, done } = serve(bound);
    let (mut hung, body) = hung_save(port).await;
    let _ = stop.send(());
    saved_early(&stopping).await;
    let written = || std::fs::metadata(dir.path().join("data/alerts.json")).and_then(|m| m.modified()).ok();
    let early = written();
    assert!(early.is_some(), "{stopping}");
    hung.write_all(body.as_bytes()).await.unwrap();
    let answer = answer(hung).await;
    assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
    assert_eq!(saved(done).await, Ok(()));
    assert_eq!(written(), early, "alerts.json was written again: {stopping}");
    assert_eq!(std::fs::read_to_string(dir.path().join("data/config.json")).unwrap(), body);
    assert_eq!(kept(&start(dir.path(), 0).await).await, (1, 1));
}

/// A dropped server's connections outlive it: a save that was still on its way there is not written over the next server's config.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_save_left_over_from_a_dropped_server_is_not_written() {
    let dir = tempfile::tempdir().unwrap();
    let Running { port, stop, done, .. } = serve(start(dir.path(), 0).await);
    let (mut hung, body) = hung_save(port).await;
    let _ = stop.send(());
    tokio::time::sleep(Duration::from_millis(100)).await;
    done.abort();
    assert!(done.await.unwrap_err().is_cancelled());
    let next = start(dir.path(), port).await;
    let config = dir.path().join("data/config.json");
    let newer = std::fs::read_to_string(&config).unwrap();
    let _ = hung.write_all(body.as_bytes()).await;
    let answer = answer(hung).await;
    assert_eq!(std::fs::read_to_string(&config).unwrap(), newer, "{answer}");
    assert!(!answer.starts_with("HTTP/1.1 200"), "{answer}");
    drop(next);
}

/// Two servers on one folder for a moment, as when one starts while the last still stops, told to stop together.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_stops_at_once_both_save() {
    let dir = tempfile::tempdir().unwrap();
    let (one, two) = (start(dir.path(), 0).await, start(dir.path(), 0).await);
    take(&one, 90);
    take(&two, 91);
    let (one, two) = (serve(one), serve(two));
    let _ = (one.stop.send(()), two.stop.send(()));
    assert_eq!((saved(one.done).await, saved(two.done).await), (Ok(()), Ok(())), "{} / {}", one.stopping, two.stopping);
    let alerts: Value = serde_json::from_slice(&std::fs::read(dir.path().join("data/alerts.json")).unwrap()).unwrap();
    assert_eq!(alerts["history"].as_array().unwrap().len(), 1, "one whole write, not half of each");
    let left = std::fs::read_dir(dir.path().join("data")).unwrap().flatten().map(|e| e.file_name().into_string().unwrap());
    assert_eq!(left.filter(|n| n.ends_with(".tmp")).collect::<Vec<_>>(), Vec::<String>::new());
    assert_eq!(kept(&start(dir.path(), 0).await).await, (2, 1));
}

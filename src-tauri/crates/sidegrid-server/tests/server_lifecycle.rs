// F-017 (audit 2026-12-14): an in-process restart frees the server generation it replaces. Five generations on one scratch
// folder, a failed bind and a start that fails after the port is taken among them: while a server runs its config saves
// reach Control once each, and once it has stopped (or failed to start) none of its parts can be upgraded any more.
//
// One test on purpose: the start that fails after the port uses the debug-only WEATHER_BASE_URL, which is process-wide.

use std::collections::BTreeMap;
use std::path::Path;
use std::time::Duration;

use serde_json::{json, Value};
use sidegrid_server::{bind_probed, Probe, ServerConfig, StartError};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::oneshot;

fn config(dir: &Path, port: u16) -> ServerConfig {
    ServerConfig {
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
        data_dir: dir.join("data"),
        infopanel_dir: dir.join("infopanel"),
        debug: false,
        version: "9.9.9".into(),
    }
}

struct Reply {
    status: u16,
    body: Vec<u8>,
}

fn dechunk(mut raw: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    while let Some(end) = raw.windows(2).position(|w| w == b"\r\n") {
        let size = usize::from_str_radix(std::str::from_utf8(&raw[..end]).unwrap().trim(), 16).unwrap();
        if size == 0 {
            break;
        }
        out.extend_from_slice(&raw[end + 2..end + 2 + size]);
        raw = &raw[end + 4 + size..];
    }
    out
}

async fn send(port: u16, method: &str, path: &str, headers: &[(&str, &str)], body: &str) -> Reply {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    let mut request = format!("{method} {path} HTTP/1.1\r\nConnection: close\r\nHost: 127.0.0.1:{port}\r\n");
    for (k, v) in headers {
        request.push_str(&format!("{k}: {v}\r\n"));
    }
    request.push_str(&format!("Content-Length: {}\r\n\r\n{body}", body.len()));
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut raw = Vec::new();
    tokio::time::timeout(Duration::from_secs(5), stream.read_to_end(&mut raw)).await.unwrap().unwrap();
    let split = raw.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
    let head = String::from_utf8_lossy(&raw[..split]).into_owned();
    let status = head.split(' ').nth(1).unwrap().parse().unwrap();
    let chunked = head.to_lowercase().contains("transfer-encoding: chunked");
    let rest = &raw[split + 4..];
    Reply { status, body: if chunked { dechunk(rest) } else { rest.to_vec() } }
}

const CONFIG: [(&str, &str); 2] = [("Content-Type", "application/json"), ("X-Dashboard-Config", "1")];

/// Saves a config whose one profile is `profile`.
async fn save_profile(port: u16, profile: &str) {
    let body = json!({ "version": 11, "profiles": [{ "id": profile, "pages": [{ "id": "main" }] }] }).to_string();
    let saved = send(port, "POST", "/api/config", &CONFIG, &body).await;
    assert_eq!(saved.status, 200, "{}", String::from_utf8_lossy(&saved.body));
}

/// Saves the integrations (an OBS port, no host: nothing connects).
async fn save_integrations(port: u16, obs_port: u16) {
    let body = json!({ "obs": { "port": obs_port } }).to_string();
    let saved = send(port, "PUT", "/api/integrations", &CONFIG, &body).await;
    assert_eq!(saved.status, 200, "{}", String::from_utf8_lossy(&saved.body));
}

/// The config store's hooks, each of which must run once per save while the server is live.
const CONFIG_HOOKS: [&str; 7] = ["control", "alerts", "sweeper", "weather", "ping", "steam", "history"];
/// The integrations store's listeners lib.rs registers, each once per integrations save.
const INTEGRATIONS_HOOKS: [&str; 2] = ["devices (integrations)", "steam (integrations)"];

/// How many more times each of `names` ran in `after` than in `before`.
fn ran(before: &BTreeMap<&'static str, usize>, after: &BTreeMap<&'static str, usize>, names: &[&str]) -> Vec<(String, usize)> {
    names.iter().map(|name| (name.to_string(), after.get(name).copied().unwrap_or(0) - before.get(name).copied().unwrap_or(0))).collect()
}

fn once(names: &[&str]) -> Vec<(String, usize)> {
    names.iter().map(|name| (name.to_string(), 1)).collect()
}

async fn control_profiles(port: u16) -> Value {
    let reply = send(port, "GET", "/api/control", &[], "").await;
    serde_json::from_slice::<Value>(&reply.body).unwrap()["profiles"].clone()
}

/// A generation that ran: started, saved twice while live, stopped; `port` 0 lets the OS pick.
async fn run_generation(dir: &Path, port: u16, n: usize) -> (u16, Probe) {
    let probe = Probe::default();
    let bound = bind_probed(config(dir, port), dir.join("home"), &probe).await.expect("binds");
    let port = bound.port();
    let (stop, stopped) = oneshot::channel::<()>();
    let done = tokio::spawn(bound.serve_until_stopped(async {
        let _ = stopped.await;
    }));
    for profile in [format!("gen{n}a"), format!("gen{n}b")] {
        let (before, hooks) = (probe.saves(), probe.hook_calls());
        save_profile(port, &profile).await;
        // Each save runs the generation's hooks once, every one reaches its target, and Control has the new profile.
        assert_eq!(probe.saves(), before + 1, "generation {n}: one save, one round of hooks");
        assert_eq!(ran(&hooks, &probe.hook_calls(), &CONFIG_HOOKS), once(&CONFIG_HOOKS), "generation {n}: config hooks");
        assert!(control_profiles(port).await.get(&profile).is_some(), "generation {n}: Control missed the save of {profile}");
    }
    let hooks = probe.hook_calls();
    save_integrations(port, 4456 + n as u16).await;
    assert_eq!(ran(&hooks, &probe.hook_calls(), &INTEGRATIONS_HOOKS), once(&INTEGRATIONS_HOOKS), "generation {n}: integrations");
    // While it runs, every part it made is owned: a weak hook never notifies a target nothing keeps (review D1).
    assert_eq!(probe.alive(), probe.names(), "generation {n}: a part was freed while the server is live");
    let _ = stop.send(());
    let saved = tokio::time::timeout(Duration::from_secs(10), done).await.expect("stops").unwrap();
    assert_eq!(saved, Ok(()));
    (port, probe)
}

fn assert_released(probe: &Probe, what: &str) {
    assert!(!probe.names().is_empty(), "{what}: nothing was recorded");
    assert_eq!(probe.alive(), Vec::<&str>::new(), "{what}: still owned after the stop");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn five_generations_leave_nothing_owned() {
    let dir = tempfile::tempdir().unwrap();
    let dir = dir.path();
    let mut generations = Vec::new();

    // 1: a port the OS picks.
    let (port, first) = run_generation(dir, 0, 1).await;
    assert_released(&first, "generation 1");
    generations.push(first);

    // 2: the same port again, right after the stop.
    let (again, second) = run_generation(dir, port, 2).await;
    assert_eq!(again, port);
    assert_released(&second, "generation 2 (same port)");
    generations.push(second);

    // 3: the port is held by someone else: the bind fails.
    let held = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let taken = held.local_addr().unwrap().port();
    let failed = Probe::default();
    let Err(e) = bind_probed(config(dir, taken), dir.join("home"), &failed).await else { panic!("bound a held port") };
    assert!(matches!(e, StartError::AddrInUse(_)), "{e}");
    drop(held);
    assert_released(&failed, "generation 3 (failed bind)");
    generations.push(failed);

    // 4: the port is taken, then the start fails part way (an invalid weather endpoint, a debug build's override: a release
    // build never reads it, so there this step is a normal start and stop).
    let partial = Probe::default();
    std::env::set_var("WEATHER_BASE_URL", "not a url");
    let result = bind_probed(config(dir, 0), dir.join("home"), &partial).await;
    std::env::remove_var("WEATHER_BASE_URL");
    if cfg!(debug_assertions) {
        assert!(result.is_err(), "the start should fail at the weather endpoints");
        for part in ["config", "control", "alerts", "agents", "extras", "integrations", "obs", "calendar", "twitch", "youtube"] {
            assert!(partial.names().contains(&part), "generation 4 never made {part}");
        }
    } else {
        let (stop, stopped) = oneshot::channel::<()>();
        let done = tokio::spawn(result.expect("a release build ignores WEATHER_BASE_URL").serve_until_stopped(async {
            let _ = stopped.await;
        }));
        let _ = stop.send(());
        assert_eq!(tokio::time::timeout(Duration::from_secs(10), done).await.expect("stops").unwrap(), Ok(()));
    }
    assert_released(&partial, "generation 4 (failed after the port; a plain start in release)");
    generations.push(partial);

    // 5: a normal start after the failures still notifies.
    let (_, fifth) = run_generation(dir, 0, 5).await;
    assert_released(&fifth, "generation 5");
    generations.push(fifth);

    // No old generation came back or ran a hook for a later one's save.
    assert_eq!(generations.iter().map(Probe::saves).collect::<Vec<_>>(), [2, 2, 0, 0, 2]);
    for (n, probe) in generations.iter().enumerate() {
        assert_eq!(probe.alive(), Vec::<&str>::new(), "generation {}", n + 1);
    }
}

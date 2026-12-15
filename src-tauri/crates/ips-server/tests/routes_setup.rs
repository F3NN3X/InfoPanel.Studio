// The one-use setup intent over a real socket (/api/control/setup and the control stream): a studio that is open when the
// request arrives and one that opens later both see it, exactly one acknowledgement takes it, and the writes need the control
// headers. A server on a free port with a temp data folder and raw HTTP/1.1 requests.

use std::path::Path;
use std::time::Duration;

use ips_server::{bind_with_home, ServerConfig};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::oneshot;

struct Server {
    port: u16,
    _dir: tempfile::TempDir,
    stop: Option<oneshot::Sender<()>>,
    done: tokio::task::JoinHandle<()>,
}

impl Server {
    async fn stop(mut self) {
        let _ = self.stop.take().unwrap().send(());
        tokio::time::timeout(Duration::from_secs(5), &mut self.done).await.expect("graceful stop").unwrap();
    }
}

fn config(dir: &Path) -> ServerConfig {
    ServerConfig {
        host: "127.0.0.1".into(),
        port: 0,
        allowed_hosts: vec![],
        allow_remote_edit: false,
        allow_remote_upload: false,
        action_runner: false,
        obs_stream: false,
        agent_approvals: vec![],
        agent_key_file: None,
        dist: dir.join("dist"),
        data_dir: dir.join("data"),
        infopanel_dir: dir.join("infopanel"),
        debug: false,
        version: "9.9.9".into(),
    }
}

async fn start() -> Server {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("dist")).unwrap();
    std::fs::write(dir.path().join("dist/index.html"), "<p>index</p>").unwrap();
    let cfg = config(dir.path());
    let home = cfg.data_dir.with_file_name("home");
    let bound = bind_with_home(cfg, home).await.unwrap();
    let port = bound.port();
    let (stop, stopped) = oneshot::channel::<()>();
    let done = tokio::spawn(bound.serve(async {
        let _ = stopped.await;
    }));
    Server { port, _dir: dir, stop: Some(stop), done }
}

struct Reply {
    status: u16,
    body: Vec<u8>,
}

impl Reply {
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }

    fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap()
    }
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
    let mut request = format!("{method} {path} HTTP/1.1\r\nConnection: close\r\n");
    if !headers.iter().any(|(k, _)| k.eq_ignore_ascii_case("host")) {
        request.push_str(&format!("Host: 127.0.0.1:{port}\r\n"));
    }
    for (k, v) in headers {
        request.push_str(&format!("{k}: {v}\r\n"));
    }
    request.push_str(&format!("Content-Length: {}\r\n\r\n{body}", body.len()));
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut raw = Vec::new();
    tokio::time::timeout(Duration::from_secs(5), stream.read_to_end(&mut raw)).await.unwrap().unwrap();
    let split = raw.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
    let head = String::from_utf8_lossy(&raw[..split]).into_owned();
    let mut lines = head.split("\r\n");
    let status = lines.next().unwrap().split(' ').nth(1).unwrap().parse().unwrap();
    let headers: Vec<(String, String)> =
        lines.filter_map(|l| l.split_once(':')).map(|(k, v)| (k.trim().to_string(), v.trim().to_string())).collect();
    let rest = &raw[split + 4..];
    let chunked = headers.iter().any(|(k, v)| k.eq_ignore_ascii_case("transfer-encoding") && v == "chunked");
    Reply { status, body: if chunked { dechunk(rest) } else { rest.to_vec() } }
}

async fn get(port: u16, path: &str) -> Reply {
    send(port, "GET", path, &[], "").await
}

const WRITE: [(&str, &str); 2] = [("Content-Type", "application/json"), ("X-Dashboard-Control", "1")];

async fn setup(port: u16, body: &Value) -> Reply {
    send(port, "POST", "/api/control/setup", &WRITE, &body.to_string()).await
}

/// Opens a studio's control stream and returns it with what it has read.
async fn studio_stream(port: u16) -> (TcpStream, String) {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    let request = format!(
        "GET /events/control?client=studio&session=studio-test-1 HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAccept: text/event-stream\r\n\r\n"
    );
    stream.write_all(request.as_bytes()).await.unwrap();
    (stream, String::new())
}

/// Reads until `n` events (`data:` lines) have arrived.
async fn events(stream: &mut TcpStream, seen: &mut String, n: usize) {
    let mut buf = [0u8; 4096];
    while seen.matches("data: ").count() < n {
        let read = tokio::time::timeout(Duration::from_secs(5), stream.read(&mut buf)).await.expect("an event").unwrap();
        assert!(read > 0, "stream closed: {seen}");
        seen.push_str(&String::from_utf8_lossy(&buf[..read]));
    }
}

fn last_state(seen: &str) -> Value {
    let line = seen.lines().rfind(|l| l.starts_with("data: ")).unwrap();
    serde_json::from_str(&line["data: ".len()..]).unwrap()
}

#[tokio::test]
async fn a_request_reaches_an_open_studio_and_the_first_ack_takes_it() {
    let s = start().await;
    let (mut stream, mut seen) = studio_stream(s.port).await;
    events(&mut stream, &mut seen, 1).await;
    assert!(last_state(&seen).get("setup").is_none());

    let ticket = setup(s.port, &json!({ "action": "request", "kind": "browser" })).await;
    assert_eq!(ticket.status, 200);
    let ticket = ticket.json();
    let id = ticket["id"].as_str().unwrap().to_string();
    assert_eq!(id.len(), 32);
    events(&mut stream, &mut seen, 2).await;
    let state = last_state(&seen);
    assert_eq!(state["setup"]["id"], id.as_str());
    assert_eq!(state["setup"]["kind"], "browser");
    assert!(state["setup"]["expiresAt"].as_f64().unwrap() > 0.0);
    assert_eq!(get(s.port, &format!("/api/control/setup?id={id}")).await.json()["state"], "pending");

    let first = setup(s.port, &json!({ "action": "ack", "id": id, "kind": "browser" })).await;
    let second = setup(s.port, &json!({ "action": "ack", "id": id, "kind": "browser" })).await;
    assert_eq!((first.json()["consumed"].clone(), second.json()["consumed"].clone()), (json!(true), json!(false)));
    events(&mut stream, &mut seen, 3).await;
    assert!(last_state(&seen).get("setup").is_none());
    assert_eq!(get(s.port, &format!("/api/control/setup?id={id}")).await.json()["state"], "consumed");
    s.stop().await;
}

#[tokio::test]
async fn a_studio_that_opens_later_finds_the_request_and_only_its_kind_may_take_it() {
    let s = start().await;
    let id = setup(s.port, &json!({ "action": "request", "kind": "native" })).await.json()["id"].as_str().unwrap().to_string();
    let (mut stream, mut seen) = studio_stream(s.port).await;
    events(&mut stream, &mut seen, 1).await;
    assert_eq!(last_state(&seen)["setup"]["id"], id.as_str());
    let browser = setup(s.port, &json!({ "action": "ack", "id": id, "kind": "browser" })).await;
    assert_eq!(browser.json()["consumed"], json!(false));
    let native = setup(s.port, &json!({ "action": "ack", "id": id, "kind": "native" })).await;
    assert_eq!(native.json()["consumed"], json!(true));
    s.stop().await;
}

#[tokio::test]
async fn a_newer_request_replaces_the_pending_one() {
    let s = start().await;
    let a = setup(s.port, &json!({ "action": "request", "kind": "browser" })).await.json()["id"].as_str().unwrap().to_string();
    let b = setup(s.port, &json!({ "action": "request", "kind": "browser" })).await.json()["id"].as_str().unwrap().to_string();
    assert_ne!(a, b);
    assert_eq!(setup(s.port, &json!({ "action": "ack", "id": a, "kind": "browser" })).await.json()["consumed"], json!(false));
    assert_eq!(get(s.port, &format!("/api/control/setup?id={a}")).await.json()["state"], "replaced");
    assert_eq!(setup(s.port, &json!({ "action": "ack", "id": b, "kind": "browser" })).await.json()["consumed"], json!(true));
    assert_eq!(get(s.port, "/api/control/setup?id=nope").await.json()["state"], "unknown");
    s.stop().await;
}

#[tokio::test]
async fn the_writes_need_the_control_headers_and_a_well_formed_body() {
    let s = start().await;
    let body = json!({ "action": "request", "kind": "browser" }).to_string();
    let bare = send(s.port, "POST", "/api/control/setup", &[("Content-Type", "application/json")], &body).await;
    assert_eq!(bare.status, 403, "{}", bare.text());
    let wrong_type =
        send(s.port, "POST", "/api/control/setup", &[("Content-Type", "text/plain"), ("X-Dashboard-Control", "1")], &body).await;
    assert_eq!(wrong_type.status, 415);
    for bad in [
        json!({ "action": "request" }),
        json!({ "action": "request", "kind": "tv" }),
        json!({ "kind": "browser" }),
        json!({ "action": "ack", "kind": "browser" }),
    ] {
        assert_eq!(setup(s.port, &bad).await.status, 400, "{bad}");
    }
    assert_eq!(get(s.port, "/api/control/setup").await.status, 400);
    assert_eq!(send(s.port, "DELETE", "/api/control/setup", &WRITE, "").await.status, 405);
    // Nothing was requested by any of that.
    assert!(get(s.port, "/api/control").await.json().get("setup").is_none());
    s.stop().await;
}

// The setup routes sit behind the same request guard as every control write: a rebound host, another origin and a cross-site
// fetch are refused, for the write and for reading a request's state. (A peer that is not this computer cannot be made over
// a loopback socket: that refusal is the route's `is_loopback` check, read in control_store.rs `handle_setup`.)
#[tokio::test]
async fn the_setup_routes_refuse_a_rebound_host_another_origin_and_a_cross_site_write() {
    let s = start().await;
    let body = json!({ "action": "request", "kind": "browser" }).to_string();
    let with = |extra: (&'static str, &'static str)| [WRITE[0], WRITE[1], extra];
    for (what, extra, status) in [
        ("a rebound host", ("Host", "evil.example"), 421),
        ("another origin", ("Origin", "http://evil.example"), 403),
        ("a cross-site fetch", ("Sec-Fetch-Site", "cross-site"), 403),
    ] {
        let headers = with(extra);
        assert_eq!(send(s.port, "POST", "/api/control/setup", &headers, &body).await.status, status, "write: {what}");
        // A read from another origin is answered but never readable there (no CORS headers); a rebound host is refused.
        if extra.0 == "Host" {
            assert_eq!(send(s.port, "GET", "/api/control/setup?id=abc", &[extra], "").await.status, status, "read: {what}");
        }
    }
    // None of them filed a request.
    assert!(get(s.port, "/api/control").await.json().get("setup").is_none());
    s.stop().await;
}

// The one-use setup intent over a real socket (/api/control/setup and the control stream): a studio that is open when the
// request arrives and one that opens later both see it, exactly one acknowledgement takes it, and the writes need the control
// headers. A server on a free port with a temp data folder and raw HTTP/1.1 requests.

use std::path::Path;
use std::time::Duration;

use serde_json::{json, Value};
use sidegrid_server::{bind_with_home, ServerConfig};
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

/// Reads until the latest state satisfies `done`; the state is the whole picture, so how many events it took does not matter.
async fn until(stream: &mut TcpStream, seen: &mut String, done: impl Fn(&Value) -> bool) {
    let mut n = seen.matches("data: ").count().max(1);
    loop {
        events(stream, seen, n).await;
        if done(&last_state(seen)) {
            return;
        }
        n += 1;
    }
}

fn setup_id(state: &Value) -> Option<&str> {
    state.get("setup").and_then(|s| s["id"].as_str())
}

// F-020: a request made just before a studio subscribed was once missed. Whatever order the stream's registration and the
// request take, the studio ends up seeing the held request: the stream is sent the state first, and a request after that is a
// change event, so there is no gap between them.
#[tokio::test]
async fn a_studio_that_subscribes_as_the_request_is_made_still_sees_it() {
    let s = start().await;
    let (mut stream, mut seen) = studio_stream(s.port).await;
    // Nothing is read before the request: the stream may be registered before or after it, and both must end the same way.
    let id = setup(s.port, &json!({ "action": "request", "kind": "browser" })).await.json()["id"].as_str().unwrap().to_string();
    until(&mut stream, &mut seen, |state| setup_id(state) == Some(id.as_str())).await;
    assert_eq!(setup(s.port, &json!({ "action": "ack", "id": id, "kind": "browser" })).await.json()["consumed"], json!(true));
    s.stop().await;
}

#[tokio::test]
async fn two_open_studios_both_see_the_request_and_exactly_one_takes_it() {
    let s = start().await;
    let (mut one, mut seen_one) = studio_stream(s.port).await;
    let (mut two, mut seen_two) = studio_stream(s.port).await;
    events(&mut one, &mut seen_one, 1).await;
    events(&mut two, &mut seen_two, 1).await;
    let id = setup(s.port, &json!({ "action": "request", "kind": "browser" })).await.json()["id"].as_str().unwrap().to_string();
    until(&mut one, &mut seen_one, |state| setup_id(state) == Some(id.as_str())).await;
    until(&mut two, &mut seen_two, |state| setup_id(state) == Some(id.as_str())).await;
    // Both acknowledge at the same moment, as two windows seeing the same event would.
    let body = json!({ "action": "ack", "id": id, "kind": "browser" });
    let (a, b) = tokio::join!(setup(s.port, &body), setup(s.port, &body));
    let taken = [a.json()["consumed"].clone(), b.json()["consumed"].clone()];
    assert_eq!(taken.iter().filter(|t| **t == json!(true)).count(), 1, "{taken:?}");
    assert_eq!(taken.iter().filter(|t| **t == json!(false)).count(), 1, "{taken:?}");
    // Both are told it is gone, so neither offers it again.
    until(&mut one, &mut seen_one, |state| state.get("setup").is_none()).await;
    until(&mut two, &mut seen_two, |state| state.get("setup").is_none()).await;
    s.stop().await;
}

// The studio's acknowledgement is repeated when no answer came back (ackSetup, src/lib/setup-request.ts). Here the first one
// reached the server and only its reply was lost: the repeat is told no, so that studio does not open the setup, and neither
// the request's state nor the next request is disturbed. (It is the accepted low in the risk register: one open Studio that
// lost its answer shows nothing, and the page that asked reads "delivered".)
#[tokio::test]
async fn known_limit_an_ack_repeated_after_a_lost_reply_is_told_no() {
    let s = start().await;
    let id = setup(s.port, &json!({ "action": "request", "kind": "browser" })).await.json()["id"].as_str().unwrap().to_string();
    let body = json!({ "action": "ack", "id": id, "kind": "browser" });
    // The reply is dropped: only that the request reached the server matters.
    let _lost = setup(s.port, &body).await;
    let again = setup(s.port, &body).await;
    assert_eq!((again.status, again.json()["consumed"].clone()), (200, json!(false)));
    assert_eq!(get(s.port, &format!("/api/control/setup?id={id}")).await.json()["state"], "consumed");
    // A request made after it is not taken by the old id's repeats.
    let next = setup(s.port, &json!({ "action": "request", "kind": "browser" })).await.json()["id"].as_str().unwrap().to_string();
    assert_eq!(setup(s.port, &body).await.json()["consumed"], json!(false));
    assert_eq!(get(s.port, &format!("/api/control/setup?id={next}")).await.json()["state"], "pending");
    s.stop().await;
}

#[tokio::test]
async fn a_request_that_was_taken_is_not_shown_to_a_studio_that_opens_after() {
    let s = start().await;
    let id = setup(s.port, &json!({ "action": "request", "kind": "browser" })).await.json()["id"].as_str().unwrap().to_string();
    assert_eq!(setup(s.port, &json!({ "action": "ack", "id": id, "kind": "browser" })).await.json()["consumed"], json!(true));
    let (mut stream, mut seen) = studio_stream(s.port).await;
    events(&mut stream, &mut seen, 1).await;
    assert!(last_state(&seen).get("setup").is_none(), "{seen}");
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

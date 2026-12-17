// Widget QA's notes over a real socket (/api/qa/notes, qa_notes.rs): a server on a free port with a temp data folder, in
// debug mode, which `studio-pc` may also name (ALLOWED_HOSTS), so a page of that name passes the request guard and only the
// route's own this-machine check refuses it. A server with debug mode off refuses everything. The rules an edit is held to are
// qa_notes.rs's unit tests' (tests/fixtures/qa/notes-rules.json).

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::{json, Value};
use sidegrid_server::{bind_with_home, hook_auth, ServerConfig};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::oneshot;

struct Server {
    port: u16,
    data: PathBuf,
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

fn config(dir: &Path, debug: bool) -> ServerConfig {
    ServerConfig {
        host: "127.0.0.1".into(),
        port: 0,
        allowed_hosts: vec!["studio-pc".into()],
        allow_remote_edit: false,
        allow_remote_upload: false,
        action_runner: false,
        obs_stream: false,
        agent_approvals: vec![],
        agent_key_file: Some(dir.join("config").join(hook_auth::KEY_FILE)),
        dist: dir.join("dist"),
        data_dir: dir.join("data"),
        infopanel_dir: dir.join("infopanel"),
        debug,
        version: "9.9.9".into(),
    }
}

async fn start(debug: bool) -> Server {
    let dir = tempfile::tempdir().unwrap();
    let cfg = config(dir.path(), debug);
    let data = cfg.data_dir.clone();
    let home = cfg.data_dir.with_file_name("home");
    let bound = bind_with_home(cfg, home).await.unwrap();
    let port = bound.port();
    let (stop, stopped) = oneshot::channel::<()>();
    let done = tokio::spawn(bound.serve(async {
        let _ = stopped.await;
    }));
    Server { port, data, _dir: dir, stop: Some(stop), done }
}

struct Reply {
    status: u16,
    head: String,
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

/// Sends `method path` to `host` with `headers` and reads the whole answer (within 10 s).
async fn send_to(port: u16, host: &str, method: &str, path: &str, headers: &[(&str, &str)], body: &str) -> Reply {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    let mut request = format!("{method} {path} HTTP/1.1\r\nConnection: close\r\nHost: {host}:{port}\r\n");
    for (k, v) in headers {
        request.push_str(&format!("{k}: {v}\r\n"));
    }
    request.push_str(&format!("Content-Length: {}\r\n\r\n{body}", body.len()));
    // a body over the limit may be cut off by the server's answer before it is all sent
    let _ = stream.write_all(request.as_bytes()).await;
    let mut raw = Vec::new();
    tokio::time::timeout(Duration::from_secs(10), stream.read_to_end(&mut raw)).await.unwrap().unwrap();
    let split = raw.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
    let head = String::from_utf8_lossy(&raw[..split]).into_owned();
    let status = head.split(' ').nth(1).unwrap().parse().unwrap();
    let chunked = head.to_ascii_lowercase().contains("transfer-encoding: chunked");
    let rest = &raw[split + 4..];
    Reply { status, body: if chunked { dechunk(rest) } else { rest.to_vec() }, head }
}

async fn send(port: u16, method: &str, headers: &[(&str, &str)], body: &str) -> Reply {
    send_to(port, "127.0.0.1", method, "/api/qa/notes", headers, body).await
}

fn json_of(r: &Reply) -> Value {
    serde_json::from_slice(&r.body).unwrap_or(Value::Null)
}

fn text_of(r: &Reply) -> String {
    String::from_utf8_lossy(&r.body).into_owned()
}

const READ: [(&str, &str); 1] = [("X-QA-Notes", "1")];
/// A write as the page sends it: JSON, the header, and a browser's same-origin fetch with its Origin (`page_only`), the server's own
/// (`origin`).
fn write(origin: &str) -> [(&str, &str); 4] {
    [("Content-Type", "application/json"), ("X-QA-Notes", "1"), ("Sec-Fetch-Site", "same-origin"), ("Origin", origin)]
}

/// The server's own origin, a page of it sends.
fn origin(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}
const AT: &str = "MyDefault 1920x550 p1 · 475x87 px";

fn edit() -> String {
    json!({ "module": "NowPlaying", "key": "3x2", "note": { "text": " The track row is cut. ", "at": AT } }).to_string()
}

#[tokio::test]
async fn debug_off_refuses_reads_and_writes_and_writes_nothing() {
    let s = start(false).await;
    let o = origin(s.port);
    let write = write(&o);
    assert_eq!(send(s.port, "GET", &READ, "").await.status, 404);
    let r = send(s.port, "POST", &write, &edit()).await;
    assert_eq!(r.status, 404);
    assert!(text_of(&r).contains("debug mode"));
    assert!(!s.data.join("qa-notes.json").exists());
    s.stop().await;
}

#[tokio::test]
async fn a_write_round_trips_and_is_written_whole() {
    let s = start(true).await;
    let o = origin(s.port);
    let write = write(&o);
    let empty = send(s.port, "GET", &READ, "").await;
    assert_eq!((empty.status, json_of(&empty)), (200, json!({})));
    let wrote = send(s.port, "POST", &[("Origin", &format!("http://localhost:{}", s.port)), write[0], write[1], write[2]], &edit()).await;
    let file = json!({ "NowPlaying": { "3x2": { "text": "The track row is cut.", "at": AT } } });
    assert_eq!((wrote.status, json_of(&wrote)), (200, file.clone()));
    let read = send(s.port, "GET", &READ, "").await;
    assert_eq!((read.status, json_of(&read)), (200, file));
    assert_eq!(
        std::fs::read_to_string(s.data.join("qa-notes.json")).unwrap(),
        format!("{{\n  \"NowPlaying\": {{\n    \"3x2\": {{\n      \"text\": \"The track row is cut.\",\n      \"at\": \"{AT}\"\n    }}\n  }}\n}}\n")
    );
    assert!(!s.data.join("qa-notes.json.tmp").exists());
    let fixed = json!({ "module": "NowPlaying", "key": "3x2", "note": { "text": "The track row is cut.", "status": "fixed" } });
    let r = send(s.port, "POST", &write, &fixed.to_string()).await;
    assert_eq!(json_of(&r), json!({ "NowPlaying": { "3x2": { "text": "The track row is cut.", "status": "fixed" } } }));
    let r = send(s.port, "POST", &write, &json!({ "clear": "fixed" }).to_string()).await;
    assert_eq!((r.status, json_of(&r)), (200, json!({})));
    assert_eq!(std::fs::read_to_string(s.data.join("qa-notes.json")).unwrap(), "{}\n");
    s.stop().await;
}

#[tokio::test]
async fn a_page_on_another_machine_and_a_cross_site_request_are_refused() {
    let s = start(true).await;
    let o = origin(s.port);
    let write = write(&o);
    // the guard lets studio-pc's own page through (ALLOWED_HOSTS); the notes are this machine's pages' only
    let origin = format!("http://studio-pc:{}", s.port);
    let r = send_to(s.port, "studio-pc", "POST", "/api/qa/notes", &[("Origin", &origin), write[0], write[1]], &edit()).await;
    assert_eq!(r.status, 403);
    assert_eq!(text_of(&r), "notes: served to this machine only");
    let r = send_to(s.port, "studio-pc", "GET", "/api/qa/notes", &[("Origin", &origin), READ[0]], "").await;
    assert_eq!(r.status, 403);
    let r = send(s.port, "POST", &[("Origin", "https://evil.example"), write[0], write[1]], &edit()).await;
    assert_eq!(r.status, 403);
    let r = send(s.port, "GET", &[("Sec-Fetch-Site", "cross-site"), READ[0]], "").await;
    assert_eq!(r.status, 403);
    let r = send(s.port, "GET", &[("Sec-Fetch-Site", "same-site"), READ[0]], "").await;
    assert_eq!(r.status, 403);
    // a name the server does not answer to at all: the request guard's 421, before any route
    let r = send_to(s.port, "evil.example", "GET", "/api/qa/notes", &READ, "").await;
    assert_eq!(r.status, 421);
    // a preflight is never answered: no CORS headers, so a cross-site page can never send the header
    let r = send(
        s.port,
        "OPTIONS",
        &[("Origin", "https://evil.example"), ("Access-Control-Request-Method", "POST"), ("Access-Control-Request-Headers", "x-qa-notes")],
        "",
    )
    .await;
    assert_eq!(r.status, 405);
    assert!(!r.head.to_ascii_lowercase().contains("access-control-"), "{}", r.head);
    assert!(!s.data.join("qa-notes.json").exists());
    s.stop().await;
}

#[tokio::test]
async fn a_write_not_from_a_page_is_refused_and_writes_nothing() {
    let s = start(true).await;
    let o = origin(s.port);
    let write = write(&o);
    // a plain HTTP client sends neither Sec-Fetch-Site nor Origin; a write needs both
    for headers in [&write[..2], &write[..3], &[write[0], write[1], write[3]]] {
        let r = send(s.port, "POST", headers, &edit()).await;
        assert_eq!((r.status, text_of(&r)), (403, "notes: an edit is made in the Widget QA page".to_string()));
    }
    assert!(!s.data.join("qa-notes.json").exists());
    // reads stay open to the header alone
    assert_eq!(send(s.port, "GET", &READ, "").await.status, 200);
    s.stop().await;
}

#[tokio::test]
async fn a_request_without_the_header_or_not_json_is_refused() {
    let s = start(true).await;
    let o = origin(s.port);
    let write = write(&o);
    assert_eq!(send(s.port, "GET", &[], "").await.status, 403);
    assert_eq!(send(s.port, "POST", &[("Content-Type", "application/json")], &edit()).await.status, 403);
    assert_eq!(send(s.port, "POST", &[("Content-Type", "text/plain"), READ[0]], &edit()).await.status, 415);
    assert_eq!(send(s.port, "PUT", &write, &edit()).await.status, 405);
    assert!(!s.data.join("qa-notes.json").exists());
    s.stop().await;
}

#[tokio::test]
async fn a_bad_body_is_refused_and_leaves_the_file() {
    let s = start(true).await;
    let o = origin(s.port);
    let write = write(&o);
    assert_eq!(send(s.port, "POST", &write, &edit()).await.status, 200);
    let before = std::fs::read_to_string(s.data.join("qa-notes.json")).unwrap();
    for (body, says) in [
        ("{ not json", "not JSON"),
        (r#"{ "module": "NowPlaying", "key": "zone:x", "note": "t" }"#, "zone:x: not a span, a view or *"),
        (r#"{ "module": "../x", "key": "2x1", "note": "t" }"#, "no widget id"),
        (r#"{ "module": "A", "key": "2x1", "note": { "text": "t", "status": "done" } }"#, "is not open or fixed"),
        (r#"{ "clear": "open" }"#, "clear takes only fixed"),
    ] {
        let r = send(s.port, "POST", &write, body).await;
        assert_eq!(r.status, 400, "{body}");
        assert!(text_of(&r).contains(says), "{body}: {}", text_of(&r));
    }
    assert_eq!(std::fs::read_to_string(s.data.join("qa-notes.json")).unwrap(), before);
    s.stop().await;
}

#[tokio::test]
async fn an_edit_over_64_kb_is_refused() {
    let s = start(true).await;
    let o = origin(s.port);
    let write = write(&o);
    let big = json!({ "module": "A", "key": "2x1", "note": "x".repeat(70 * 1024) }).to_string();
    assert_eq!(send(s.port, "POST", &write, &big).await.status, 413);
    assert!(!s.data.join("qa-notes.json").exists());
    s.stop().await;
}

#[tokio::test]
async fn a_batch_is_all_or_nothing() {
    let s = start(true).await;
    let o = origin(s.port);
    let write = write(&o);
    assert_eq!(send(s.port, "POST", &write, &edit()).await.status, 200);
    let before = std::fs::read_to_string(s.data.join("qa-notes.json")).unwrap();
    let bad =
        json!({ "edits": [{ "module": "Clock", "key": "1x1", "note": "New." }, { "module": "Clock", "key": "zone:z", "note": "t" }] });
    let r = send(s.port, "POST", &write, &bad.to_string()).await;
    assert_eq!((r.status, text_of(&r)), (400, "notes: edit 2: zone:z: not a span, a view or *".to_string()));
    assert_eq!(std::fs::read_to_string(s.data.join("qa-notes.json")).unwrap(), before);
    let good = json!({ "edits": [{ "module": "Clock", "key": "1x1", "note": "New." }, { "module": "NowPlaying", "key": "3x2", "note": "Theirs." }] });
    let r = send(s.port, "POST", &write, &good.to_string()).await;
    assert_eq!((r.status, json_of(&r)), (200, json!({ "NowPlaying": { "3x2": "Theirs." }, "Clock": { "1x1": "New." } })));
    s.stop().await;
}

#[tokio::test]
async fn a_long_widget_id_or_at_is_refused() {
    let s = start(true).await;
    let o = origin(s.port);
    let write = write(&o);
    let id = format!("W{}", "x".repeat(64));
    let r = send(s.port, "POST", &write, &json!({ "module": id, "key": "1x1", "note": "t" }).to_string()).await;
    assert_eq!((r.status, text_of(&r)), (400, "notes: no widget id".to_string()));
    let r =
        send(s.port, "POST", &write, &json!({ "module": "A", "key": "1x1", "note": { "text": "t", "at": "a".repeat(301) } }).to_string())
            .await;
    assert_eq!((r.status, text_of(&r)), (400, "notes: at longer than 300 characters".to_string()));
    assert!(!s.data.join("qa-notes.json").exists());
    s.stop().await;
}

#[tokio::test]
async fn a_file_broken_by_hand_is_answered_409_and_left_alone() {
    let s = start(true).await;
    let o = origin(s.port);
    let write = write(&o);
    std::fs::write(s.data.join("qa-notes.json"), "{ \"bad id\": {} }").unwrap();
    let r = send(s.port, "GET", &READ, "").await;
    assert_eq!(r.status, 409);
    assert!(text_of(&r).contains("fix it by hand first"));
    assert_eq!(send(s.port, "POST", &write, &edit()).await.status, 409);
    assert_eq!(std::fs::read_to_string(s.data.join("qa-notes.json")).unwrap(), "{ \"bad id\": {} }");
    s.stop().await;
}

// Widget QA's agent channel over a real socket (qa_channel.rs, qa_mcp.rs): a server on a free port with a temp data folder, in debug
// mode, which `studio-pc` may also name (ALLOWED_HOSTS), so a page of that name passes the request guard and only the routes' own
// this-machine check refuses it. The page is faked: a stream read off the socket (GET /api/qa/events) and its answers posted to
// /api/qa/results. A server with debug mode off refuses everything.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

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
    start_waiting(debug, None).await
}

/// A server whose relayed calls wait `wait` instead of qa_channel.rs `WAIT`.
async fn start_waiting(debug: bool, wait: Option<Duration>) -> Server {
    let dir = tempfile::tempdir().unwrap();
    let cfg = config(dir.path(), debug);
    let data = cfg.data_dir.clone();
    let home = cfg.data_dir.with_file_name("home");
    let bound = bind_with_home(cfg, home).await.unwrap();
    if let Some(wait) = wait {
        bound.qa_channel().set_wait(wait);
    }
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

/// Sends `method path` to `host` with `headers` and reads the whole answer (within 30 s).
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
    tokio::time::timeout(Duration::from_secs(30), stream.read_to_end(&mut raw)).await.unwrap().unwrap();
    let split = raw.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
    let head = String::from_utf8_lossy(&raw[..split]).into_owned();
    let status = head.split(' ').nth(1).unwrap().parse().unwrap();
    let chunked = head.to_ascii_lowercase().contains("transfer-encoding: chunked");
    let rest = &raw[split + 4..];
    Reply { status, body: if chunked { dechunk(rest) } else { rest.to_vec() }, head }
}

async fn send(port: u16, method: &str, path: &str, headers: &[(&str, &str)], body: &str) -> Reply {
    send_to(port, "127.0.0.1", method, path, headers, body).await
}

fn json_of(r: &Reply) -> Value {
    serde_json::from_slice(&r.body).unwrap_or(Value::Null)
}

fn text_of(r: &Reply) -> String {
    String::from_utf8_lossy(&r.body).into_owned()
}

const READ: [(&str, &str); 1] = [("X-QA-Notes", "1")];
/// How long a relayed call waits where a fake page leaves qa_resolve's `qa_proof` unanswered.
const PROOF_WAIT: Duration = Duration::from_secs(2);
const WRITE: [(&str, &str); 2] = [("Content-Type", "application/json"), ("X-QA-Notes", "1")];
/// What the page sends to confirm or reject a proposal: a browser's same-origin fetch, with its Origin (`origin`, the server's own).
fn owner(origin: &str) -> [(&str, &str); 4] {
    [("Content-Type", "application/json"), ("X-QA-Notes", "1"), ("Sec-Fetch-Site", "same-origin"), ("Origin", origin)]
}

/// The server's own origin, a page of it sends.
fn origin(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}
/// What an MCP client sends: no Sec-Fetch-*, no custom header.
const MCP: [(&str, &str); 2] = [("Content-Type", "application/json"), ("Accept", "application/json, text/event-stream")];

async fn rpc(port: u16, method: &str, params: Value) -> Value {
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params }).to_string();
    let r = send(port, "POST", "/mcp", &MCP, &body).await;
    assert_eq!(r.status, 200, "{method}: {}", text_of(&r));
    assert!(r.head.to_ascii_lowercase().contains("content-type: application/json"), "{}", r.head);
    json_of(&r)
}

async fn call(port: u16, tool: &str, args: Value) -> Value {
    rpc(port, "tools/call", json!({ "name": tool, "arguments": args })).await["result"].clone()
}

fn text_result(result: &Value) -> String {
    result["content"][0]["text"].as_str().unwrap_or_default().to_string()
}

/// A fake `?qa` page: its event stream, read off the socket.
struct Page {
    stream: TcpStream,
    buffer: String,
    /// Its first event.
    hello: Value,
}

impl Page {
    async fn open(port: u16) -> Page {
        Page::open_at(port, "/api/qa/events").await
    }

    /// The desktop app's QA window: its stream says so.
    async fn open_window(port: u16) -> Page {
        Page::open_at(port, "/api/qa/events?role=window").await
    }

    async fn open_at(port: u16, path: &str) -> Page {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        let request = format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-QA-Notes: 1\r\nSec-Fetch-Site: same-origin\r\n\r\n");
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut page = Page { stream, buffer: String::new(), hello: Value::Null };
        page.hello = page.next().await;
        assert_eq!(page.hello["type"], "hello", "{}", page.hello);
        page
    }

    /// The next event (the chunk framing between events is skipped: each event is one chunk).
    async fn next(&mut self) -> Value {
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            if let Some(start) = self.buffer.find("data: ") {
                if let Some(len) = self.buffer[start..].find("\n\n") {
                    let event = self.buffer[start + 6..start + len].to_string();
                    self.buffer.drain(..start + len + 2);
                    return serde_json::from_str(&event).unwrap();
                }
            }
            let mut chunk = [0u8; 8192];
            let n = tokio::time::timeout_at(deadline.into(), self.stream.read(&mut chunk)).await.expect("an event in 10 s").unwrap();
            assert!(n > 0, "the stream ended");
            self.buffer.push_str(&String::from_utf8_lossy(&chunk[..n]));
        }
    }

    /// The next event of `kind`.
    async fn next_of(&mut self, kind: &str) -> Value {
        loop {
            let event = self.next().await;
            if event["type"] == kind {
                return event;
            }
        }
    }

    /// The next activity of a call that has ended (its start, `pending`, skipped).
    async fn next_ended(&mut self) -> Value {
        loop {
            let event = self.next_of("activity").await;
            if event.get("pending").is_none() {
                return event;
            }
        }
    }

    /// Every event that comes within `ms`.
    async fn drain(&mut self, ms: u64) -> Vec<Value> {
        let mut events = Vec::new();
        while let Ok(event) = tokio::time::timeout(Duration::from_millis(ms), self.next()).await {
            events.push(event);
        }
        events
    }
}

async fn answer(port: u16, body: Value) -> Reply {
    send(port, "POST", "/api/qa/results", &owner(&origin(port)), &body.to_string()).await
}

#[tokio::test]
async fn debug_off_refuses_every_route_and_writes_nothing() {
    let s = start(false).await;
    for path in ["/api/qa/inbox", "/api/qa/events", "/api/qa/proposals"] {
        assert_eq!(send(s.port, "GET", path, &READ, "").await.status, 404, "{path}");
    }
    assert_eq!(send(s.port, "POST", "/api/qa/inbox", &WRITE, r#"{"text":"t"}"#).await.status, 404);
    assert_eq!(send(s.port, "POST", "/api/qa/results", &WRITE, r#"{"id":"x","ok":true}"#).await.status, 404);
    let r = send(s.port, "POST", "/mcp", &MCP, r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#).await;
    assert_eq!(r.status, 404);
    assert!(text_of(&r).contains("debug mode"));
    assert!(!s.data.join("qa-inbox.json").exists());
    s.stop().await;
}

#[tokio::test]
async fn a_tabs_ask_for_a_picture_in_the_window_is_the_pages_own_and_a_server_with_no_window_says_so() {
    let s = start(true).await;
    let ask = json!({ "frameKey": "Clock@2x1", "search": "?qa&w=Clock" }).to_string();
    let own = origin(s.port);
    // the page's own same-origin fetch: this server has no QA window (it is not the app), so there is no picture, and why
    let r = send(s.port, "POST", "/api/qa/capture", &owner(&own), &ask).await;
    assert_eq!(r.status, 503);
    assert!(text_of(&r).contains("the desktop app takes a tab's pictures on its own on Windows"), "{}", text_of(&r));
    // a plain HTTP client, another machine's page, another port's page, a bad ask
    assert_eq!(send(s.port, "POST", "/api/qa/capture", &WRITE, &ask).await.status, 403);
    let other = format!("http://127.0.0.1:{}", s.port.wrapping_add(1));
    assert_eq!(send(s.port, "POST", "/api/qa/capture", &owner(&other), &ask).await.status, 403);
    assert_eq!(send_to(s.port, "studio-pc", "POST", "/api/qa/capture", &owner(&own), &ask).await.status, 403);
    let r = send(
        s.port,
        "POST",
        "/api/qa/capture",
        &owner(&own),
        &json!({ "frameKey": "Clock@2x1", "search": "//evil.example/?qa" }).to_string(),
    )
    .await;
    assert_eq!((r.status, text_of(&r)), (400, "qa: search is the page's ?qa address".to_string()));
    assert_eq!(send(s.port, "GET", "/api/qa/capture", &READ, "").await.status, 405);
    s.stop().await;
    let off = start(false).await;
    assert_eq!(send(off.port, "POST", "/api/qa/capture", &owner(&origin(off.port)), &ask).await.status, 404);
    off.stop().await;
}

#[tokio::test]
async fn each_guard_refuses_another_machine_page_or_site_no_header_and_a_bad_body() {
    let s = start(true).await;
    let ping = r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#;
    // a Host the request guard lets through, but not this machine's
    let r = send_to(s.port, "studio-pc", "GET", "/api/qa/inbox", &READ, "").await;
    assert_eq!((r.status, text_of(&r)), (403, "qa: served to this machine only".to_string()));
    assert_eq!(send_to(s.port, "studio-pc", "POST", "/mcp", &MCP, ping).await.status, 403);
    // a page of another machine
    let origin = [("Origin", "http://studio-pc:3922"), WRITE[0], WRITE[1]];
    assert_eq!(send(s.port, "POST", "/api/qa/inbox", &origin, r#"{"text":"t"}"#).await.status, 403);
    let origin = [("Origin", "https://evil.example"), MCP[0]];
    let r = send(s.port, "POST", "/mcp", &origin, ping).await;
    assert_eq!(r.status, 403);
    assert!(!text_of(&r).contains("evil"), "the refusal does not echo the Origin");
    // a page on this machine, but another server's (another port): refused; this server's own page is not
    let other = format!("http://127.0.0.1:{}", s.port.wrapping_add(1));
    let r = send(s.port, "POST", "/mcp", &[("Origin", other.as_str()), MCP[0]], ping).await;
    assert_eq!((r.status, text_of(&r)), (403, "mcp: the page is not this server's".to_string()));
    let r = send(s.port, "POST", "/api/qa/inbox", &[("Origin", other.as_str()), WRITE[0], WRITE[1]], r#"{"text":"t"}"#).await;
    assert_eq!(r.status, 403);
    let own = format!("http://127.0.0.1:{}", s.port);
    assert_eq!(send(s.port, "POST", "/mcp", &[("Origin", own.as_str()), MCP[0]], ping).await.status, 200);
    // a cross-site fetch
    assert_eq!(send(s.port, "GET", "/api/qa/proposals", &[("Sec-Fetch-Site", "cross-site"), READ[0]], "").await.status, 403);
    assert_eq!(send(s.port, "POST", "/mcp", &[("Sec-Fetch-Site", "same-site"), MCP[0]], ping).await.status, 403);
    // the page's header, which an MCP client never sends
    assert_eq!(send(s.port, "GET", "/api/qa/inbox", &[], "").await.status, 403);
    assert_eq!(send(s.port, "GET", "/api/qa/events", &[], "").await.status, 403);
    assert_eq!(send(s.port, "POST", "/mcp", &MCP, ping).await.status, 200);
    // a body not JSON, or over its cap
    assert_eq!(send(s.port, "POST", "/api/qa/inbox", &[("Content-Type", "text/plain"), READ[0]], r#"{"text":"t"}"#).await.status, 415);
    assert_eq!(send(s.port, "POST", "/mcp", &[("Content-Type", "text/plain")], ping).await.status, 415);
    assert_eq!(send(s.port, "POST", "/api/qa/inbox", &WRITE, "{ not json").await.status, 400);
    let big = json!({ "text": "x".repeat(40 * 1024) }).to_string();
    assert_eq!(send(s.port, "POST", "/api/qa/inbox", &WRITE, &big).await.status, 413);
    let big = json!({ "jsonrpc": "2.0", "id": 1, "method": "ping", "params": { "pad": "x".repeat(260 * 1024) } }).to_string();
    assert_eq!(send(s.port, "POST", "/mcp", &MCP, &big).await.status, 413);
    // no stream from /mcp, and no method a route does not take
    let r = send(s.port, "GET", "/mcp", &[("Accept", "text/event-stream")], "").await;
    assert_eq!(r.status, 405);
    assert!(r.head.contains("Allow: POST") || r.head.contains("allow: POST"), "{}", r.head);
    assert_eq!(send(s.port, "PUT", "/api/qa/inbox", &WRITE, "{}").await.status, 405);
    assert_eq!(send(s.port, "POST", "/api/qa/events", &WRITE, "{}").await.status, 405);
    assert!(!s.data.join("qa-inbox.json").exists());
    s.stop().await;
}

#[tokio::test]
async fn the_inbox_round_trips_keeps_the_last_50_and_qa_inbox_marks_them_read() {
    let s = start(true).await;
    let r = send(
        s.port,
        "POST",
        "/api/qa/inbox",
        &WRITE,
        &json!({ "text": "The clock's seconds clip.", "context": "Widget QA · Clock" }).to_string(),
    )
    .await;
    assert_eq!(r.status, 200, "{}", text_of(&r));
    assert_eq!(json_of(&r)["read"], false);
    let first = call(s.port, "qa_inbox", json!({})).await;
    assert_eq!(first["isError"], false);
    let text = text_result(&first);
    assert!(text.contains("The clock's seconds clip.") && text.contains("Widget QA · Clock"), "{text}");
    // a client that reads only the JSON (some clients shows structuredContent in place of the text) gets the message and its context too
    let structured = &first["structuredContent"];
    assert_eq!(structured["items"][0]["text"], "The clock's seconds clip.");
    assert_eq!(structured["text"].as_str(), Some(text.as_str()));
    assert_eq!(text_result(&call(s.port, "qa_inbox", json!({})).await), "Nothing new from the owner.");
    assert_eq!(json_of(&send(s.port, "GET", "/api/qa/inbox", &READ, "").await)["items"][0]["read"], true);
    for i in 0..55 {
        assert_eq!(send(s.port, "POST", "/api/qa/inbox", &WRITE, &json!({ "text": format!("item {i}") }).to_string()).await.status, 200);
    }
    let items = json_of(&send(s.port, "GET", "/api/qa/inbox", &READ, "").await)["items"].as_array().unwrap().clone();
    assert_eq!(items.len(), 50);
    assert_eq!(items[0]["text"], "item 5");
    // a few at a time, saying how many more wait; only those returned are marked read
    let some = call(s.port, "qa_inbox", json!({})).await;
    assert_eq!(some["structuredContent"]["items"].as_array().unwrap().len(), 8);
    assert_eq!(some["structuredContent"]["remaining"], 42);
    assert!(text_result(&some).ends_with("42 more: call qa_inbox again."));
    assert!(text_result(&some).contains("item 5") && !text_result(&some).contains("item 13"));
    let unread = json_of(&send(s.port, "GET", "/api/qa/inbox", &READ, "").await)["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|i| i["read"] == false)
        .count();
    assert_eq!(unread, 42);
    let all = call(s.port, "qa_inbox", json!({ "all": true })).await;
    assert_eq!(
        (all["structuredContent"]["items"].as_array().unwrap().len(), all["structuredContent"]["remaining"].clone()),
        (8, json!(42))
    );
    assert!(text_result(&all).contains("item 54"));
    assert!(!text_result(&all).contains("call qa_inbox again"), "with all the newest come back each time: no hint");
    let r = send(s.port, "POST", "/api/qa/inbox", &WRITE, &json!({ "text": "x".repeat(32 * 1024) }).to_string()).await;
    assert_eq!(r.status, 400);
    assert!(text_of(&r).contains("over 32768"), "{}", text_of(&r));
    s.stop().await;
}

#[tokio::test]
async fn mcp_initialize_list_call_and_errors_have_their_shapes() {
    // a page open here never answers qa_resolve's ask for its proof: the call waits a short while for it
    let s = start_waiting(true, Some(PROOF_WAIT)).await;
    let init = rpc(
        s.port,
        "initialize",
        json!({ "protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": { "name": "t", "version": "1" } }),
    )
    .await;
    assert_eq!(init["jsonrpc"], "2.0");
    assert_eq!(init["id"], 1);
    assert_eq!(init["result"]["protocolVersion"], "2025-03-26");
    assert!(init["result"]["capabilities"]["tools"].is_object());
    assert_eq!(init["result"]["serverInfo"]["version"], "9.9.9");
    let newest = rpc(s.port, "initialize", json!({ "protocolVersion": "1999-01-01" })).await;
    assert_eq!(newest["result"]["protocolVersion"], "2025-06-18");
    let r = send(s.port, "POST", "/mcp", &MCP, r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#).await;
    assert_eq!(r.status, 202);
    assert_eq!(rpc(s.port, "ping", json!({})).await["result"], json!({}));
    let tools = rpc(s.port, "tools/list", json!({})).await;
    let names: Vec<&str> = tools["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["qa_inbox", "qa_open", "qa_check", "qa_findings", "qa_shot", "qa_resolve"]);
    assert_eq!(rpc(s.port, "resources/list", json!({})).await["error"]["code"], -32601);
    assert_eq!(rpc(s.port, "tools/call", json!({ "name": "qa_delete" })).await["error"]["code"], -32602);
    // bad arguments are the tool's error, not the protocol's
    let bad = call(s.port, "qa_open", json!({ "widget": "Clock", "zoom": 3 })).await;
    assert_eq!(bad["isError"], true);
    assert!(text_result(&bad).contains("unknown argument zoom"));
    assert_eq!(call(s.port, "qa_check", json!({ "scope": "everything" })).await["isError"], true);
    // no page open
    let none = call(s.port, "qa_check", json!({})).await;
    assert_eq!(none["isError"], true);
    assert_eq!(text_result(&none), "Open Widget QA (Settings > Diagnostics, or ?qa) and try again.");
    // not one JSON-RPC message, or not JSON
    let r = send(s.port, "POST", "/mcp", &MCP, "[]").await;
    assert_eq!((r.status, json_of(&r)["error"]["code"].clone()), (400, json!(-32600)));
    let r = send(s.port, "POST", "/mcp", &MCP, "{ nope").await;
    assert_eq!((r.status, json_of(&r)["error"]["code"].clone()), (400, json!(-32700)));
    let r = send(s.port, "POST", "/mcp", &[MCP[0], ("MCP-Protocol-Version", "1999-01-01")], r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#)
        .await;
    assert_eq!(r.status, 400);
    // a later revision's client is answered (it was told the newest at initialize); an id of null is not one
    let r = send(s.port, "POST", "/mcp", &[MCP[0], ("MCP-Protocol-Version", "2025-11-25")], r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#)
        .await;
    assert_eq!(r.status, 200);
    let r = send(s.port, "POST", "/mcp", &MCP, r#"{"jsonrpc":"2.0","id":null,"method":"ping"}"#).await;
    assert_eq!((r.status, json_of(&r)["error"]["code"].clone()), (400, json!(-32600)));
    // a failed call's arguments are not repeated to the pages
    let mut page = Page::open(s.port).await;
    call(s.port, "qa_open", json!({ "widget": "x".repeat(300) })).await;
    let told = page.next_of("activity").await;
    assert_eq!((told["tool"].clone(), told["ok"].clone(), told["args"].clone()), (json!("qa_open"), json!(false), Value::Null));
    s.stop().await;
}

#[tokio::test]
async fn a_call_is_relayed_to_the_page_that_connected_last_and_its_answer_returned() {
    let s = start(true).await;
    let mut older = Page::open(s.port).await;
    let mut page = Page::open(s.port).await;
    let port = s.port;
    let asked = tokio::spawn(async move { call(port, "qa_check", json!({ "scope": "visible" })).await });
    let command = page.next_of("command").await;
    assert_eq!((command["tool"].clone(), command["args"].clone()), (json!("qa_check"), json!({ "scope": "visible" })));
    // it says until when the server waits for it
    let left = command["expiresAt"].as_i64().unwrap()
        - std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64;
    assert!((15_000..=20_000).contains(&left), "{left}");
    let summary =
        json!({ "total": 3, "fixed": 0, "byKind": { "overflow": 2, "bleed": 1, "flag": 0, "empty": 0, "note": 0, "unsettled": 0 } });
    let r = answer(s.port, json!({ "id": command["id"], "ok": true, "result": { "scope": "visible", "summary": summary } })).await;
    assert_eq!(r.status, 204, "{}", text_of(&r));
    let result = asked.await.unwrap();
    assert_eq!(result["isError"], false);
    assert_eq!(result["structuredContent"]["summary"]["byKind"]["overflow"], 2);
    // every page hears of the call as it started, then as it ended, with its counts
    let started = older.next_of("activity").await;
    assert_eq!((started["tool"].clone(), started["pending"].clone()), (json!("qa_check"), json!(true)));
    for p in [&mut page, &mut older] {
        let activity = p.next_ended().await;
        assert_eq!(
            (activity["tool"].clone(), activity["ok"].clone(), activity["summary"]["total"].clone()),
            (json!("qa_check"), json!(true), json!(3))
        );
    }
    // a page's error is the tool's; an answer nothing waits on is 404
    let asked = tokio::spawn(async move { call(port, "qa_open", json!({ "widget": "Nope" })).await });
    let command = page.next_of("command").await;
    assert_eq!(answer(s.port, json!({ "id": command["id"], "ok": false, "error": "no widget Nope" })).await.status, 204);
    let result = asked.await.unwrap();
    assert_eq!((result["isError"].clone(), text_result(&result)), (json!(true), "no widget Nope".to_string()));
    assert_eq!(answer(s.port, json!({ "id": command["id"], "ok": true })).await.status, 404);
    assert_eq!(answer(s.port, json!({ "ok": true })).await.status, 400);
    // a page that went: the one before it takes the calls
    drop(page);
    let asked = tokio::spawn(async move { call(port, "qa_shot", json!({})).await });
    let command = older.next_of("command").await;
    assert_eq!(command["tool"], "qa_shot");
    let repro = "node tools/qa/report.mjs --module Clock --spans 1x1,2x1 --panel 1920x550/12x12/4,4 --shots .qa-shots";
    answer(s.port, json!({ "id": command["id"], "ok": true, "result": { "command": repro } })).await;
    let result = asked.await.unwrap();
    assert_eq!(result["isError"], false);
    assert!(text_result(&result).contains(repro), "{}", text_result(&result));
    s.stop().await;
}

#[tokio::test]
async fn a_relayed_call_the_page_never_answers_times_out_after_its_wait() {
    // qa_channel.rs `WAIT` (20 s, its unit tests) cut to 1 s here
    let s = start_waiting(true, Some(Duration::from_secs(1))).await;
    let mut page = Page::open(s.port).await;
    let started = Instant::now();
    let port = s.port;
    let asked = tokio::spawn(async move { call(port, "qa_findings", json!({})).await });
    let command = page.next_of("command").await;
    let result = asked.await.unwrap();
    assert!(started.elapsed() >= Duration::from_millis(950), "{:?}", started.elapsed());
    assert_eq!(result["isError"], true);
    assert!(text_result(&result).contains("did not answer in 1 s: keep its page open and its tab visible"), "{}", text_result(&result));
    // too late now
    assert_eq!(answer(s.port, json!({ "id": command["id"], "ok": true })).await.status, 404);
    s.stop().await;
}

#[tokio::test]
async fn a_proposal_is_confirmed_into_a_fixed_note_or_rejected_and_writes_nothing_on_its_own() {
    // a page open here never answers qa_resolve's ask for its proof: the call waits a short while for it
    let s = start_waiting(true, Some(PROOF_WAIT)).await;
    let note = json!({ "module": "NowPlaying", "key": "3x2", "note": { "text": "The track row is cut.", "at": "MyDefault 1920x550 p1 · 475x87 px" } });
    assert_eq!(send(s.port, "POST", "/api/qa/notes", &owner(&origin(s.port)), &note.to_string()).await.status, 200);
    let notes = || std::fs::read_to_string(s.data.join("qa-notes.json")).unwrap();
    let before = notes();
    let mut page = Page::open(s.port).await;

    let resolve = json!({ "widget": "NowPlaying", "span": "3x2", "noteId": "note-1a2b3c4d", "message": "Row clamps to one line now." });
    let proposed = call(s.port, "qa_resolve", resolve.clone()).await;
    assert_eq!(proposed["isError"], false, "{}", text_result(&proposed));
    assert_eq!(notes(), before, "a proposal writes no note");
    let told = page.next_of("proposals").await;
    assert_eq!(told["proposals"][0]["message"], "Row clamps to one line now.");
    let listed = json_of(&send(s.port, "GET", "/api/qa/proposals", &READ, "").await)["proposals"].clone();
    assert_eq!(listed.as_array().unwrap().len(), 1);
    assert_eq!(listed[0]["noteKey"], json!({ "widget": "NowPlaying", "span": "3x2", "noteId": "note-1a2b3c4d" }));
    // the same note again replaces it
    let mut again = resolve.clone();
    again["message"] = json!("Clamped, and the art shrinks.");
    call(s.port, "qa_resolve", again).await;
    let listed = json_of(&send(s.port, "GET", "/api/qa/proposals", &READ, "").await)["proposals"].clone();
    assert_eq!((listed.as_array().unwrap().len(), listed[0]["message"].clone()), (1, json!("Clamped, and the art shrinks.")));

    // reject: it goes, the note stays as it was
    let id = listed[0]["id"].as_str().unwrap().to_string();
    let r = send(s.port, "POST", "/api/qa/proposals", &owner(&origin(s.port)), &json!({ "id": id, "action": "reject" }).to_string()).await;
    assert_eq!((r.status, json_of(&r)["proposals"].clone()), (200, json!([])));
    assert_eq!(notes(), before);
    assert_eq!(
        send(s.port, "POST", "/api/qa/proposals", &owner(&origin(s.port)), &json!({ "id": id, "action": "reject" }).to_string())
            .await
            .status,
        404
    );

    // confirm: the note is marked fixed, its text and where it was seen kept
    call(s.port, "qa_resolve", resolve).await;
    let id = json_of(&send(s.port, "GET", "/api/qa/proposals", &READ, "").await)["proposals"][0]["id"].as_str().unwrap().to_string();
    assert_eq!(
        send(s.port, "POST", "/api/qa/proposals", &owner(&origin(s.port)), &json!({ "id": id, "action": "maybe" }).to_string())
            .await
            .status,
        400
    );
    // a plain HTTP client, as an agent's shell would send it: no Sec-Fetch-Site, no Origin, or only one of them
    let confirm = json!({ "id": id, "action": "confirm" }).to_string();
    let own = origin(s.port);
    for headers in [&WRITE[..], &[WRITE[0], WRITE[1], ("Sec-Fetch-Site", "same-origin")], &[WRITE[0], WRITE[1], ("Origin", own.as_str())]] {
        let r = send(s.port, "POST", "/api/qa/proposals", headers, &confirm).await;
        assert_eq!((r.status, text_of(&r)), (403, "qa: a proposal is confirmed or rejected in the Widget QA page".to_string()));
    }
    assert_eq!(notes(), before);
    let r = send(s.port, "POST", "/api/qa/proposals", &owner(&origin(s.port)), &confirm).await;
    assert_eq!(r.status, 200, "{}", text_of(&r));
    let fixed = json!({ "NowPlaying": { "3x2": { "text": "The track row is cut.", "status": "fixed", "at": "MyDefault 1920x550 p1 · 475x87 px" } } });
    assert_eq!(json_of(&r)["notes"], fixed);
    assert_eq!(serde_json::from_str::<Value>(&notes()).unwrap(), fixed);
    assert_eq!(json_of(&r)["proposals"], json!([]));

    // a note that is not there, or fixed already: refused at once
    let none = call(s.port, "qa_resolve", json!({ "widget": "Clock", "span": "2x1", "noteId": "note-0", "message": "Done." })).await;
    assert_eq!((none["isError"].clone(), text_result(&none)), (json!(true), "Clock has no note on 2x1 in Widget QA's notes".to_string()));
    let done = call(s.port, "qa_resolve", json!({ "widget": "NowPlaying", "span": "3x2", "noteId": "note-0", "message": "Done." })).await;
    assert_eq!((done["isError"].clone(), text_result(&done)), (json!(true), "the note on NowPlaying 3x2 is fixed already".to_string()));

    // a note rewritten after the proposal: the confirm is refused, and the proposal stays for the owner to reject
    let note = json!({ "module": "Clock", "key": "2x1", "note": "The seconds clip." });
    assert_eq!(send(s.port, "POST", "/api/qa/notes", &owner(&origin(s.port)), &note.to_string()).await.status, 200);
    call(s.port, "qa_resolve", json!({ "widget": "Clock", "span": "2x1", "noteId": "note-0", "message": "Done." })).await;
    let rewritten = json!({ "module": "Clock", "key": "2x1", "note": "The date wraps." });
    assert_eq!(send(s.port, "POST", "/api/qa/notes", &owner(&origin(s.port)), &rewritten.to_string()).await.status, 200);
    let before = notes();
    let id = json_of(&send(s.port, "GET", "/api/qa/proposals", &READ, "").await)["proposals"][0]["id"].as_str().unwrap().to_string();
    let r = send(s.port, "POST", "/api/qa/proposals", &owner(&origin(s.port)), &json!({ "id": id, "action": "confirm" }).to_string()).await;
    assert_eq!(r.status, 409, "{}", text_of(&r));
    assert!(text_of(&r).contains("changed after the agent proposed it fixed"), "{}", text_of(&r));
    assert_eq!(notes(), before);
    assert_eq!(json_of(&send(s.port, "GET", "/api/qa/proposals", &READ, "").await)["proposals"].as_array().unwrap().len(), 1);
    s.stop().await;
}

#[tokio::test]
async fn a_body_over_its_cap_and_the_rebinding_probes_are_refused() {
    let s = start(true).await;
    // over RESULT_MAX_BYTES (2 MB: a picture the QA window takes for a tab, as base64)
    let big = json!({ "id": "x", "ok": true, "result": "x".repeat(2 * 1024 * 1024) }).to_string();
    assert_eq!(send(s.port, "POST", "/api/qa/results", &owner(&origin(s.port)), &big).await.status, 413);
    let big = json!({ "id": "x".repeat(5 * 1024), "action": "reject" }).to_string();
    assert_eq!(send(s.port, "POST", "/api/qa/proposals", &owner(&origin(s.port)), &big).await.status, 413);
    // a name that only starts like this machine's: the request guard's 421, before any route
    for host in ["localhost.evil.com", "127.0.0.1.evil.com"] {
        assert_eq!(send_to(s.port, host, "GET", "/api/qa/inbox", &READ, "").await.status, 421, "{host}");
        assert_eq!(send_to(s.port, host, "POST", "/mcp", &MCP, r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#).await.status, 421, "{host}");
    }
    // a sandboxed or file page's Origin
    assert_eq!(
        send(s.port, "POST", "/mcp", &[("Origin", "null"), MCP[0]], r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#).await.status,
        403
    );
    assert_eq!(send(s.port, "GET", "/api/qa/proposals", &[("Origin", "null"), READ[0]], "").await.status, 403);
    s.stop().await;
}

#[tokio::test]
async fn a_page_that_closes_fails_the_call_waiting_on_it_at_once() {
    let s = start(true).await;
    let mut page = Page::open(s.port).await;
    let port = s.port;
    let started = Instant::now();
    let asked = tokio::spawn(async move { call(port, "qa_check", json!({})).await });
    page.next_of("command").await;
    drop(page);
    let result = asked.await.unwrap();
    assert_eq!(result["isError"], true);
    assert!(text_result(&result).starts_with("The Widget QA page closed before it answered."), "{}", text_result(&result));
    assert!(started.elapsed() < Duration::from_secs(15), "{:?}", started.elapsed());
    s.stop().await;
}

#[tokio::test]
async fn a_page_hears_the_proposals_in_the_order_they_were_written_and_none_falls_between_hello_and_after() {
    // a page open here never answers qa_resolve's ask for its proof: the call waits a short while for it
    let s = start_waiting(true, Some(PROOF_WAIT)).await;
    let widgets: Vec<String> = (0..12).map(|i| format!("W{i}")).collect();
    for w in &widgets {
        let note = json!({ "module": w, "key": "1x1", "note": "Clips." });
        assert_eq!(send(s.port, "POST", "/api/qa/notes", &owner(&origin(s.port)), &note.to_string()).await.status, 200);
    }
    let port = s.port;
    let calls: Vec<_> = widgets
        .iter()
        .map(|w| {
            let args = json!({ "widget": w, "span": "1x1", "noteId": "n", "message": "Done." });
            tokio::spawn(async move { call(port, "qa_resolve", args).await })
        })
        .collect();
    // a page that connects while they are written
    let mut page = Page::open(s.port).await;
    for c in calls {
        assert_eq!(c.await.unwrap()["isError"], false);
    }
    let listed = json_of(&send(s.port, "GET", "/api/qa/proposals", &READ, "").await)["proposals"].clone();
    assert_eq!(listed.as_array().unwrap().len(), widgets.len());
    let events = page.drain(500).await;
    let told: Vec<Value> = std::iter::once(page.hello["proposals"].clone())
        .chain(events.iter().filter(|e| e["type"] == "proposals").map(|e| e["proposals"].clone()))
        .collect();
    // hello, then every proposal written after it, each proof (qa_resolve's, kept once the page answers or does not) on its own:
    // the last list with the proofs told after it is the file's, and each list is longer than the one before
    let mut seen = told.last().unwrap().clone();
    let last = events.iter().rposition(|e| e["type"] == "proposals").unwrap();
    for proof in events[last..].iter().filter(|e| e["type"] == "proof") {
        let p = seen.as_array_mut().unwrap().iter_mut().find(|p| p["id"] == proof["id"]).unwrap();
        p["proof"] = proof["proof"].clone();
    }
    assert_eq!(seen, listed);
    let sizes: Vec<usize> = told.iter().map(|l| l.as_array().unwrap().len()).collect();
    assert!(sizes.windows(2).all(|w| w[0] < w[1]), "{sizes:?}");
    s.stop().await;
}

#[tokio::test]
async fn only_a_page_writes_a_note_or_answers_a_command_and_a_proposal_goes_with_its_note() {
    // a page open here never answers qa_resolve's ask for its proof: the call waits a short while for it
    let s = start_waiting(true, Some(PROOF_WAIT)).await;
    let note = json!({ "module": "Clock", "key": "2x1", "note": "The seconds clip." }).to_string();
    // a plain HTTP client, as an agent's shell would send it: refused, nothing written
    let r = send(s.port, "POST", "/api/qa/notes", &WRITE, &note).await;
    assert_eq!((r.status, text_of(&r)), (403, "notes: an edit is made in the Widget QA page".to_string()));
    assert!(!s.data.join("qa-notes.json").exists());
    let r = send(s.port, "POST", "/api/qa/results", &WRITE, r#"{"id":"x","ok":true}"#).await;
    assert_eq!((r.status, text_of(&r)), (403, "qa: a result comes from the Widget QA page".to_string()));
    // a proposal whose note the owner fixes by hand goes, and the page hears of it
    assert_eq!(send(s.port, "POST", "/api/qa/notes", &owner(&origin(s.port)), &note).await.status, 200);
    assert_eq!(
        call(s.port, "qa_resolve", json!({ "widget": "Clock", "span": "2x1", "noteId": "n", "message": "Done." })).await["isError"],
        false
    );
    let mut page = Page::open(s.port).await;
    assert_eq!(page.hello["proposals"].as_array().unwrap().len(), 1);
    let fixed = json!({ "module": "Clock", "key": "2x1", "note": { "text": "The seconds clip.", "status": "fixed" } });
    assert_eq!(send(s.port, "POST", "/api/qa/notes", &owner(&origin(s.port)), &fixed.to_string()).await.status, 200);
    assert_eq!(page.next_of("proposals").await["proposals"], json!([]));
    assert_eq!(json_of(&send(s.port, "GET", "/api/qa/proposals", &READ, "").await)["proposals"], json!([]));
    s.stop().await;
}

#[tokio::test]
async fn a_recipes_note_is_written_sent_read_by_qa_inbox_and_marked_fixed_by_qa_resolve() {
    // a recipe's id is its package's (`recipe:<name>`): a note on it goes the whole way a built-in's does
    let s = start_waiting(true, Some(PROOF_WAIT)).await;
    let note = json!({ "module": "recipe:cpu-card", "key": "2x2", "note": "The ring clips." });
    assert_eq!(send(s.port, "POST", "/api/qa/notes", &owner(&origin(s.port)), &note.to_string()).await.status, 200);
    let accept = json!({ "module": "recipe:cpu-card", "key": "accept:overflow-0a1b2c3d", "note": { "text": "Known.", "status": "accepted",
        "finding": { "kind": "overflow", "frameKey": "recipe:cpu-card@2x2", "evidence": "div.a", "edges": ["bottom"], "dx": 0, "dy": 9 } } });
    assert_eq!(send(s.port, "POST", "/api/qa/notes", &owner(&origin(s.port)), &accept.to_string()).await.status, 200);
    let item = json!({ "text": "See the note.", "context": "Widget QA · recipe:cpu-card", "notes": [{ "widget": "recipe:cpu-card", "key": "2x2" }] });
    assert_eq!(send(s.port, "POST", "/api/qa/inbox", &WRITE, &item.to_string()).await.status, 200);
    let inbox = call(s.port, "qa_inbox", json!({})).await;
    assert_eq!(inbox["isError"], false);
    assert!(text_result(&inbox).contains("Widget QA · recipe:cpu-card"), "{}", text_result(&inbox));
    assert_eq!(inbox["structuredContent"]["notes"], json!([{ "widget": "recipe:cpu-card", "key": "2x2", "note": "The ring clips." }]));

    let resolve = json!({ "widget": "recipe:cpu-card", "span": "2x2", "noteId": "note-1", "message": "The ring shrinks now." });
    let proposed = call(s.port, "qa_resolve", resolve).await;
    assert_eq!(proposed["isError"], false, "{}", text_result(&proposed));
    let id = json_of(&send(s.port, "GET", "/api/qa/proposals", &READ, "").await)["proposals"][0]["id"].as_str().unwrap().to_string();
    let r = send(s.port, "POST", "/api/qa/proposals", &owner(&origin(s.port)), &json!({ "id": id, "action": "confirm" }).to_string()).await;
    assert_eq!(r.status, 200, "{}", text_of(&r));
    let written: Value = serde_json::from_str(&std::fs::read_to_string(s.data.join("qa-notes.json")).unwrap()).unwrap();
    assert_eq!(written["recipe:cpu-card"]["2x2"], json!({ "text": "The ring clips.", "status": "fixed" }));
    assert_eq!(written["recipe:cpu-card"]["accept:overflow-0a1b2c3d"]["status"], "accepted");
    // another namespace is still no widget id
    let other = call(s.port, "qa_resolve", json!({ "widget": "ext:acme.clock", "span": "2x2", "noteId": "n", "message": "Done." })).await;
    assert_eq!((other["isError"].clone(), text_result(&other)), (json!(true), "qa_resolve: ext:acme.clock is not a widget id".to_string()));
    s.stop().await;
}

/// A small PNG (`width` × `height`, one colour).
fn png_of(width: u32, height: u32) -> Vec<u8> {
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, width, height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().unwrap();
    writer.write_image_data(&vec![200u8; (width * height * 4) as usize]).unwrap();
    writer.finish().unwrap();
    out
}

fn base64_of(bytes: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

#[tokio::test]
async fn a_capture_goes_to_the_page_that_was_driven_and_comes_back_as_images_and_the_findings_keep_their_fields() {
    let s = start(true).await;
    let port = s.port;
    let mut window = Page::open_window(port).await;
    let mut tab = Page::open(port).await;
    // qa_shot goes to the tab, the page the owner and the agent are driving, not to the window beside it
    let asked = tokio::spawn(async move { call(port, "qa_shot", json!({ "frames": ["CodingAgents@4x6"] })).await });
    let command = tab.next_of("command").await;
    assert_eq!((command["tool"].clone(), command["args"].clone()), (json!("qa_shot"), json!({ "frames": ["CodingAgents@4x6"] })));
    let shot = json!({ "frameKey": "CodingAgents@4x6", "width": 634, "height": 269, "dpr": 1.25, "path": "native", "png": base64_of(&png_of(634, 269)) });
    let command_line = "node tools/qa/report.mjs --module CodingAgents --spans 4x6 --shots out";
    let result = json!({ "command": command_line, "frames": [], "shots": [shot] });
    assert_eq!(answer(port, json!({ "id": command["id"], "ok": true, "result": result })).await.status, 204);
    let result = asked.await.unwrap();
    let content = result["content"].as_array().unwrap();
    assert_eq!(content[1]["type"], "image");
    assert_eq!(content[1]["mimeType"], "image/png");
    assert!(content[1]["data"].as_str().unwrap().len() <= 64 * 1024);
    assert!(text_result(&result).contains("CodingAgents@4x6: image 1, 634x269 px at DPR 1.25 (native)"), "{}", text_result(&result));
    assert!(text_result(&result).contains(command_line));
    assert_eq!(result["structuredContent"]["shots"][0]["frameKey"], "CodingAgents@4x6");
    assert!(result["structuredContent"]["shots"][0].get("png").is_none());
    // an ordinary command goes to the tab; the findings come back with every field the page gave them
    let asked = tokio::spawn(async move { call(port, "qa_findings", json!({})).await });
    let command = tab.next_of("command").await;
    assert_eq!(command["tool"], "qa_findings");
    let finding = json!({ "id": "overflow-1a2b3c4d", "kind": "overflow", "frameKey": "Clock@2x1", "edges": ["bottom"], "dx": 0, "dy": 9, "part": "header.value", "group": "overflow-1a2b3c4d" });
    let page_result = json!({ "text": "1 issue", "summary": { "total": 1 }, "findings": [finding.clone()] });
    assert_eq!(answer(port, json!({ "id": command["id"], "ok": true, "result": page_result })).await.status, 204);
    assert_eq!(asked.await.unwrap()["structuredContent"]["findings"][0], finding);
    assert!(window.drain(50).await.iter().all(|e| e["type"] != "command"), "the window was sent no command while a tab is open");
    // a hostile answer (a 33-byte header that declares 65535 x 65535 px) is no image, and the server is still there
    let asked = tokio::spawn(async move { call(port, "qa_shot", json!({ "frames": ["Clock@2x1"] })).await });
    let command = tab.next_of("command").await;
    let mut hostile = png_of(1, 1)[..16].to_vec();
    hostile.extend_from_slice(&[0, 0, 0xff, 0xff, 0, 0, 0xff, 0xff, 16, 6, 0, 0, 0]);
    let shot = json!({ "frameKey": "Clock@2x1", "width": 1, "height": 1, "dpr": 1, "path": "playwright", "png": base64_of(&hostile) });
    assert_eq!(answer(port, json!({ "id": command["id"], "ok": true, "result": { "frames": [], "shots": [shot] } })).await.status, 204);
    let result = asked.await.unwrap();
    assert!(text_result(&result).contains("Clock@2x1: no image"), "{}", text_result(&result));
    assert_eq!(result["content"].as_array().unwrap().iter().filter(|c| c["type"] == "image").count(), 0);
    s.stop().await;
}

#[tokio::test]
async fn with_no_tab_open_a_capture_and_a_proof_go_to_the_window() {
    let s = start(true).await;
    let port = s.port;
    let mut window = Page::open_window(port).await;
    let asked = tokio::spawn(async move { call(port, "qa_shot", json!({})).await });
    let command = window.next_of("command").await;
    assert_eq!(command["tool"], "qa_shot");
    let left = command["expiresAt"].as_i64().unwrap()
        - std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64;
    assert!(left > 30_000, "a capture waits its own, longer budget: {left} ms");
    assert_eq!(answer(port, json!({ "id": command["id"], "ok": true, "result": { "frames": [], "shots": [] } })).await.status, 204);
    asked.await.unwrap();
    s.stop().await;
}

#[tokio::test]
async fn qa_resolve_keeps_the_pages_proof_on_the_proposal_or_says_why_there_is_none() {
    let s = start_waiting(true, Some(Duration::from_secs(5))).await;
    let port = s.port;
    let o = origin(port);
    let note = json!({ "module": "Clock", "key": "2x1", "note": "The seconds clip." });
    assert_eq!(send(port, "POST", "/api/qa/notes", &owner(&o), &note.to_string()).await.status, 200);
    let resolve = json!({ "widget": "Clock", "span": "2x1", "noteId": "note-1a2b3c4d", "message": "Fixed in clock.tsx." });
    // no page open (and no app to open its window): the proposal stands, with why there is no proof
    let result = call(port, "qa_resolve", resolve.clone()).await;
    assert!(text_result(&result).contains("No proof: Open Widget QA"), "{}", text_result(&result));
    assert!(result["structuredContent"]["proof"]["none"].is_string());
    // the window takes the proof: an after image of each frame the note is on, and the diff
    let mut window = Page::open_window(port).await;
    let asked = tokio::spawn(async move { call(port, "qa_resolve", resolve).await });
    let command = window.next_of("command").await;
    assert_eq!(
        (command["tool"].clone(), command["args"].clone()),
        (json!("qa_proof"), json!({ "widget": "Clock", "span": "2x1", "noteId": "note-1a2b3c4d" }))
    );
    let proof = json!({
        "frames": [{ "frameKey": "Clock@2x1", "hash": "b".repeat(64), "width": 310, "height": 87, "dpr": 1.25, "path": "native" }],
        "diff": { "summary": "1 finding gone · no new findings" },
    });
    assert_eq!(answer(port, json!({ "id": command["id"], "ok": true, "result": proof })).await.status, 204);
    let result = asked.await.unwrap();
    assert!(
        text_result(&result).contains("Proof: 1 of 1 after images (native); 1 finding gone · no new findings"),
        "{}",
        text_result(&result)
    );
    let proposals = json_of(&send(port, "GET", "/api/qa/proposals", &READ, "").await)["proposals"].clone();
    assert_eq!(proposals.as_array().unwrap().len(), 1);
    assert_eq!(proposals[0]["proof"], proof);
    let told = window.next_of("proof").await;
    assert_eq!((told["id"].clone(), told["proof"].clone()), (proposals[0]["id"].clone(), proof));
    s.stop().await;
}

#[tokio::test]
async fn an_image_is_kept_by_its_hash_from_the_page_only_and_capped() {
    let s = start(true).await;
    let o = origin(s.port);
    let png = png_of(40, 30);
    let body = json!({ "png": base64_of(&png) }).to_string();
    let r = send(s.port, "POST", "/api/qa/images", &owner(&o), &body).await;
    assert_eq!(r.status, 200, "{}", text_of(&r));
    let stored = json_of(&r);
    let hash = stored["hash"].as_str().unwrap().to_string();
    assert_eq!((stored["width"].clone(), stored["height"].clone(), stored["bytes"].clone()), (json!(40), json!(30), json!(png.len())));
    let r = send(s.port, "GET", &format!("/api/qa/images/{hash}"), &READ, "").await;
    assert_eq!((r.status, r.body.clone()), (200, png));
    assert!(r.head.to_ascii_lowercase().contains("content-type: image/png"));
    assert!(s.data.join("qa-images").join(format!("{hash}.png")).is_file());
    // a plain HTTP client, another server's page, not a PNG, too wide, a name that is not a hash
    assert_eq!(send(s.port, "POST", "/api/qa/images", &WRITE, &body).await.status, 403);
    let other = format!("http://127.0.0.1:{}", s.port.wrapping_add(1));
    assert_eq!(send(s.port, "POST", "/api/qa/images", &owner(&other), &body).await.status, 403);
    let r = send(s.port, "POST", "/api/qa/images", &owner(&o), &json!({ "png": base64_of(b"GIF89a") }).to_string()).await;
    assert_eq!((r.status, text_of(&r)), (400, "images: the image is not a PNG".to_string()));
    let wide = json!({ "png": base64_of(&png_of(1921, 1)) }).to_string();
    assert_eq!(send(s.port, "POST", "/api/qa/images", &owner(&o), &wide).await.status, 400);
    assert_eq!(send(s.port, "GET", "/api/qa/images/..%2Fqa-notes.json", &READ, "").await.status, 404);
    assert_eq!(send(s.port, "GET", &format!("/api/qa/images/{hash}"), &[], "").await.status, 403);
    s.stop().await;
}

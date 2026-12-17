// Package connections over a real socket (/api/connections, /api/sources, connections.rs): a widget package that declares
// `sources` is installed, a connection with a username and an API token is saved, and a stand-in for the user's server (Proxmox's
// API token header) checks what the app sends: the credential added by the server, never returned to the page, the data routes
// cached for `every`, an action's placeholders, the test route, a credential the answer echoes blanked, and the write guards.

// the harness is routes_packages.rs's; not every part of it is used here
#![allow(dead_code, unused_imports)]

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::{json, Value};
use sidegrid_server::widget_keys::KeyStore;
use sidegrid_server::{bind_with_home, ServerConfig};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;

struct Server {
    port: u16,
    dir: tempfile::TempDir,
    stop: Option<oneshot::Sender<()>>,
    done: tokio::task::JoinHandle<()>,
}

impl Server {
    fn packages(&self) -> PathBuf {
        self.dir.path().join("data").join("packages")
    }

    /// The publisher keys of this server's data folder, as the Settings window's commands reach them.
    fn keys(&self) -> KeyStore {
        KeyStore::new(&self.dir.path().join("data"))
    }

    async fn stop(mut self) {
        let _ = self.stop.take().unwrap().send(());
        tokio::time::timeout(Duration::from_secs(5), &mut self.done).await.expect("graceful stop").unwrap();
    }
}

async fn start() -> Server {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("dist")).unwrap();
    std::fs::write(dir.path().join("dist/index.html"), "<p>index</p>").unwrap();
    let cfg = ServerConfig {
        host: "127.0.0.1".into(),
        port: 0,
        allowed_hosts: vec![],
        allow_remote_edit: false,
        allow_remote_upload: false,
        action_runner: false,
        obs_stream: false,
        agent_approvals: vec![],
        agent_key_file: None,
        dist: dir.path().join("dist"),
        data_dir: dir.path().join("data"),
        infopanel_dir: dir.path().join("infopanel"),
        debug: false,
        version: "9.9.9".into(),
    };
    let home = cfg.data_dir.with_file_name("home");
    let bound = bind_with_home(cfg, home).await.unwrap();
    let port = bound.port();
    let (stop, stopped) = oneshot::channel::<()>();
    let done = tokio::spawn(bound.serve(async {
        let _ = stopped.await;
    }));
    Server { port, dir, stop: Some(stop), done }
}

struct Reply {
    status: u16,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl Reply {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }

    fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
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
    let _ = stream.write_all(request.as_bytes()).await;
    let mut raw = Vec::new();
    let _ = tokio::time::timeout(Duration::from_secs(5), stream.read_to_end(&mut raw)).await;
    let Some(split) = raw.windows(4).position(|w| w == b"\r\n\r\n") else {
        return Reply { status: 0, headers: vec![], body: vec![] };
    };
    let head = String::from_utf8_lossy(&raw[..split]).into_owned();
    let mut lines = head.split("\r\n");
    let status = lines.next().unwrap().split(' ').nth(1).unwrap().parse().unwrap();
    let headers: Vec<(String, String)> =
        lines.filter_map(|l| l.split_once(':')).map(|(k, v)| (k.trim().to_string(), v.trim().to_string())).collect();
    let rest = &raw[split + 4..];
    let chunked = headers.iter().any(|(k, v)| k.eq_ignore_ascii_case("transfer-encoding") && v == "chunked");
    Reply { status, body: if chunked { dechunk(rest) } else { rest.to_vec() }, headers }
}

async fn get(port: u16, path: &str) -> Reply {
    send(port, "GET", path, &[], "").await
}

const WRITE: [(&str, &str); 2] = [("Content-Type", "application/json"), ("X-Dashboard-Package", "1")];
const ID: &str = "plugin.test.pve";
const TOKEN: &str = "0f2c1e8a-secret-token-uuid";

/// A widget package that reads a Proxmox-like API with an API token header.
fn package() -> Value {
    let manifest = json!({
        "apiVersion": 1, "id": ID, "title": "Nodes", "version": "1.0.0",
        "view": { "script": "widget.js" }, "size": { "default": [3, 2], "min": [1, 1] },
        "sources": { "auth": { "header": "Authorization", "format": "PVEAPIToken={user}={key}" }, "test": ["api2/json/version"], "address": "origin" },
        "data": [{ "id": "nodes", "path": "api2/json/nodes", "every": 60 }, { "id": "echo", "path": "api2/json/echo", "every": 60 }],
        "actions": [{ "id": "start", "method": "POST", "path": "api2/json/nodes/{node}/start", "body": { "node": "{node}" } }],
        "images": ["covers/*"], "permissions": ["images"]
    });
    let file = |path: &str, text: &str| json!({ "path": path, "data": STANDARD.encode(text) });
    json!({ "files": [file("widget.json", &manifest.to_string()), file("widget.js", "widget.define({ view: () => h('text', null, 'x') });\n")] })
}

/// The user's server: what it was asked, by path and Authorization header.
async fn stand_in(seen: Arc<Mutex<Vec<(String, String, String)>>>) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        loop {
            let Ok((mut stream, _)) = listener.accept().await else { break };
            let seen = Arc::clone(&seen);
            tokio::spawn(async move {
                let mut buf = vec![0u8; 16384];
                let n = stream.read(&mut buf).await.unwrap_or(0);
                let head = String::from_utf8_lossy(&buf[..n]).into_owned();
                let mut first = head.split(' ');
                let method = first.next().unwrap_or("").to_string();
                let path = first.next().unwrap_or("").to_string();
                let auth = head
                    .lines()
                    .find_map(|l| l.strip_prefix("Authorization: ").or_else(|| l.strip_prefix("authorization: ")))
                    .unwrap_or("")
                    .to_string();
                seen.lock().unwrap().push((method.clone(), path.clone(), auth.clone()));
                let ok = auth == format!("PVEAPIToken=root@pam!studio={TOKEN}");
                let (status, body) = match (ok, path.as_str()) {
                    (false, _) => (401, json!({ "data": null }).to_string()),
                    (true, "/api2/json/version") => (200, json!({ "data": { "version": "8.2" } }).to_string()),
                    (true, "/api2/json/nodes") => (200, json!({ "data": [{ "node": "pve1", "cpu": 0.12 }] }).to_string()),
                    (true, "/api2/json/echo") => (200, json!({ "data": { "you_sent": auth } }).to_string()),
                    (true, "/api2/json/nodes/pve1/start") if method == "POST" => (200, json!({ "data": "UPID:pve1:start" }).to_string()),
                    (true, "/covers/a.png") => (200, "PNGDATA".to_string()),
                    (true, "/covers/b.svg") => (200, "<svg/>".to_string()),
                    (true, "/private/x.png") => (200, "PNGDATA".to_string()),
                    _ => (404, "{}".to_string()),
                };
                let kind = if path.ends_with(".png") {
                    "image/png"
                } else if path.ends_with(".svg") {
                    "image/svg+xml"
                } else {
                    "application/json"
                };
                let reply = format!(
                    "HTTP/1.1 {status} X\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(reply.as_bytes()).await;
            });
        }
    });
    port
}

fn parsed(r: &Reply) -> Value {
    serde_json::from_slice(&r.body).unwrap_or(Value::Null)
}

#[tokio::test]
async fn a_connection_signs_its_requests_and_never_gives_its_key_back() {
    let s = start().await;
    let seen = Arc::new(Mutex::new(Vec::new()));
    let pve = stand_in(Arc::clone(&seen)).await;
    let installed = send(s.port, "POST", "/api/packages", &WRITE, &package().to_string()).await;
    assert_eq!(installed.status, 200, "{}", installed.text());
    assert!(
        parsed(&installed)["grants"].as_array().unwrap().iter().any(|g| g == "connection:header:Authorization"),
        "{}",
        installed.text()
    );

    let body = json!({ "package": ID, "name": "Lab", "address": format!("http://127.0.0.1:{pve}"), "username": "root@pam!studio", "credential": TOKEN });
    assert_eq!(
        send(s.port, "POST", "/api/connections", &[("Content-Type", "application/json")], &body.to_string()).await.status,
        403,
        "a write needs the header"
    );
    let saved = send(s.port, "POST", "/api/connections", &WRITE, &body.to_string()).await;
    assert_eq!(saved.status, 200, "{}", saved.text());
    let conn = parsed(&saved);
    let cid = conn["id"].as_str().unwrap().to_string();
    assert_eq!(conn["hasCredential"], true);
    assert!(!saved.text().contains(TOKEN), "the key never comes back");
    let listed = get(s.port, &format!("/api/connections?package={ID}")).await;
    assert!(!listed.text().contains(TOKEN) && parsed(&listed)[0]["id"] == cid.as_str(), "{}", listed.text());
    let stored = std::fs::read_to_string(s.dir.path().join("data/connections.json")).unwrap();
    assert!(!stored.contains(TOKEN), "the key isn't in the connections file");

    let tested = parsed(&send(s.port, "POST", &format!("/api/connections/{cid}/test"), &WRITE, "").await);
    assert_eq!(tested["ok"], true, "{tested}");

    let routes = parsed(&get(s.port, &format!("/api/sources/{ID}?connection={cid}")).await);
    assert_eq!(routes["routes"]["nodes"]["json"]["data"][0]["node"], "pve1", "{routes}");
    assert!(!routes.to_string().contains(TOKEN), "an answer that echoes the key has it blanked: {routes}");
    let asked = seen.lock().unwrap().iter().filter(|(_, p, _)| p == "/api2/json/nodes").count();
    let _ = get(s.port, &format!("/api/sources/{ID}?connection={cid}")).await;
    assert_eq!(
        seen.lock().unwrap().iter().filter(|(_, p, _)| p == "/api2/json/nodes").count(),
        asked,
        "a route is asked at most every `every` seconds"
    );

    let acted =
        send(s.port, "POST", &format!("/api/sources/{ID}/actions/start?connection={cid}"), &WRITE, r#"{"params":{"node":"pve1"}}"#).await;
    assert_eq!(acted.status, 200, "{}", acted.text());
    assert_eq!(parsed(&acted)["json"]["data"], "UPID:pve1:start");
    let refused =
        send(s.port, "POST", &format!("/api/sources/{ID}/actions/start?connection={cid}"), &WRITE, r#"{"params":{"node":"../x"}}"#).await;
    assert_eq!(refused.status, 400, "a placeholder takes plain values only: {}", refused.text());
    assert_eq!(
        send(s.port, "POST", &format!("/api/sources/{ID}/actions/start?connection={cid}"), &[("Content-Type", "application/json")], "{}")
            .await
            .status,
        403
    );

    // pictures: only on the images routes, only real pictures, signed like the rest
    let image = |path: &str| format!("/api/sources/{ID}/image?connection={cid}&path={path}");
    let png = get(s.port, &image("covers/a.png")).await;
    assert_eq!((png.status, png.header("content-type")), (200, Some("image/png")), "{}", png.text());
    assert_eq!(png.text(), "PNGDATA");
    assert_eq!(get(s.port, &image("covers/b.svg")).await.status, 415, "an SVG is a document, not a picture");
    assert_eq!(get(s.port, &image("private/x.png")).await.status, 403, "not an images route");
    assert_eq!(get(s.port, &image("covers/..%2Fprivate%2Fx.png")).await.status, 403);

    // the credential kept when the form sends none; removed with null, and then requests are refused before they go out
    let renamed =
        json!({ "id": cid, "package": ID, "name": "Lab 2", "address": format!("http://127.0.0.1:{pve}"), "username": "root@pam!studio" });
    assert_eq!(parsed(&send(s.port, "POST", "/api/connections", &WRITE, &renamed.to_string()).await)["hasCredential"], true);
    let cleared = json!({ "id": cid, "package": ID, "name": "Lab 2", "address": format!("http://127.0.0.1:{pve}"), "credential": null });
    assert_eq!(parsed(&send(s.port, "POST", "/api/connections", &WRITE, &cleared.to_string()).await)["hasCredential"], false);
    let without = parsed(&get(s.port, &format!("/api/sources/{ID}?connection={cid}")).await);
    assert_eq!(without["routes"]["nodes"]["ok"], false, "{without}");

    assert_eq!(send(s.port, "DELETE", &format!("/api/connections/{cid}"), &WRITE, "").await.status, 204);
    assert_eq!(parsed(&get(s.port, &format!("/api/connections?package={ID}")).await), json!([]));
    s.stop().await;
}

#[tokio::test]
async fn a_connection_is_refused_for_a_package_without_sources_or_a_bad_address() {
    let s = start().await;
    let bad = json!({ "package": ID, "address": "http://127.0.0.1:1" });
    assert_eq!(send(s.port, "POST", "/api/connections", &WRITE, &bad.to_string()).await.status, 404, "not installed");
    assert_eq!(send(s.port, "POST", "/api/packages", &WRITE, &package().to_string()).await.status, 200);
    for address in ["ftp://x", "http://user:pass@h", "nope"] {
        let b = json!({ "package": ID, "address": address });
        assert_eq!(send(s.port, "POST", "/api/connections", &WRITE, &b.to_string()).await.status, 400, "{address}");
    }
    s.stop().await;
}

/// A server that signs in with a JSON body and answers a token (or a cookie), and refuses the first token after one use.
async fn login_stand_in(logins: Arc<Mutex<u32>>) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let used = Arc::new(Mutex::new(0u32));
    tokio::spawn(async move {
        loop {
            let Ok((mut stream, _)) = listener.accept().await else { break };
            let (logins, used) = (Arc::clone(&logins), Arc::clone(&used));
            tokio::spawn(async move {
                let mut buf = vec![0u8; 16384];
                let n = stream.read(&mut buf).await.unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).into_owned();
                let path = req.split(' ').nth(1).unwrap_or("").to_string();
                let auth = req
                    .lines()
                    .find_map(|l| l.strip_prefix("Authorization: ").or_else(|| l.strip_prefix("authorization: ")))
                    .unwrap_or("")
                    .to_string();
                let cookie =
                    req.lines().find_map(|l| l.strip_prefix("Cookie: ").or_else(|| l.strip_prefix("cookie: "))).unwrap_or("").to_string();
                let (status, extra, body) = match path.as_str() {
                    "/api/login" if req.contains(r#""password":"hunter2-long""#) && req.contains(r#""username":"admin""#) => {
                        let mut l = logins.lock().unwrap();
                        *l += 1;
                        (
                            200,
                            format!("Set-Cookie: sid=session{}; Path=/; HttpOnly\r\n", *l),
                            json!({ "data": { "token": format!("tok-{}-abcdef", *l) } }).to_string(),
                        )
                    }
                    "/api/login" => (401, String::new(), "{}".to_string()),
                    "/api/status"
                        if auth == "Bearer tok-1-abcdef" && {
                            let mut u = used.lock().unwrap();
                            *u += 1;
                            *u > 1
                        } =>
                    {
                        (401, String::new(), "{}".into())
                    }
                    "/api/status" if auth.starts_with("Bearer tok-") => {
                        (200, String::new(), json!({ "ok": true, "echo": auth }).to_string())
                    }
                    "/api/status" if cookie.starts_with("sid=session") => {
                        (200, String::new(), json!({ "ok": true, "via": "cookie" }).to_string())
                    }
                    _ => (401, String::new(), "{}".to_string()),
                };
                let reply = format!(
                    "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\n{extra}Connection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(reply.as_bytes()).await;
            });
        }
    });
    port
}

fn login_package(id: &str, session: Value) -> Value {
    let manifest = json!({
        "apiVersion": 1, "id": id, "title": "Status", "version": "1.0.0",
        "view": { "script": "widget.js" }, "size": { "default": [2, 1], "min": [1, 1] },
        "sources": { "auth": { "login": { "path": "api/login", "body": "json", "fields": { "username": "{user}", "password": "{key}" }, "session": session } }, "address": "origin" },
        "data": [{ "id": "status", "path": "api/status", "every": 2 }]
    });
    let file = |path: &str, text: &str| json!({ "path": path, "data": STANDARD.encode(text) });
    json!({ "files": [file("widget.json", &manifest.to_string()), file("widget.js", "widget.define({ view: () => h('text', null, 'x') });\n")] })
}

#[tokio::test]
async fn a_login_connection_signs_in_keeps_its_session_and_signs_in_again_when_refused() {
    let s = start().await;
    let logins = Arc::new(Mutex::new(0));
    let port = login_stand_in(Arc::clone(&logins)).await;
    let token = "plugin.test.token-login";
    assert_eq!(
        send(s.port, "POST", "/api/packages", &WRITE, &login_package(token, json!({ "token": "/data/token" })).to_string()).await.status,
        200
    );
    let conn =
        json!({ "package": token, "address": format!("http://127.0.0.1:{port}"), "username": "admin", "credential": "hunter2-long" });
    let cid = parsed(&send(s.port, "POST", "/api/connections", &WRITE, &conn.to_string()).await)["id"].as_str().unwrap().to_string();

    let first = parsed(&get(s.port, &format!("/api/sources/{token}?connection={cid}")).await);
    assert_eq!(first["routes"]["status"]["ok"], true, "{first}");
    assert!(!first.to_string().contains("tok-1-abcdef"), "the session token is blanked where the answer echoes it: {first}");
    assert_eq!(*logins.lock().unwrap(), 1);
    tokio::time::sleep(Duration::from_millis(2100)).await;
    // the server now refuses the first token: the app signs in again, once, and the route answers
    let again = parsed(&get(s.port, &format!("/api/sources/{token}?connection={cid}")).await);
    assert_eq!(again["routes"]["status"]["ok"], true, "{again}");
    assert_eq!(*logins.lock().unwrap(), 2, "signed in again after the refusal");

    let cookie = "plugin.test.cookie-login";
    assert_eq!(send(s.port, "POST", "/api/packages", &WRITE, &login_package(cookie, json!("cookie")).to_string()).await.status, 200);
    let c2 = json!({ "package": cookie, "address": format!("http://127.0.0.1:{port}"), "username": "admin", "credential": "hunter2-long" });
    let cid2 = parsed(&send(s.port, "POST", "/api/connections", &WRITE, &c2.to_string()).await)["id"].as_str().unwrap().to_string();
    let via = parsed(&get(s.port, &format!("/api/sources/{cookie}?connection={cid2}")).await);
    assert_eq!(via["routes"]["status"]["json"]["via"], "cookie", "{via}");

    let wrong = json!({ "id": cid2, "package": cookie, "address": format!("http://127.0.0.1:{port}"), "username": "admin", "credential": "wrong-password" });
    send(s.port, "POST", "/api/connections", &WRITE, &wrong.to_string()).await;
    let refused = parsed(&send(s.port, "POST", &format!("/api/connections/{cid2}/test"), &WRITE, "").await);
    assert_eq!(refused["ok"], false, "a wrong password fails the test: {refused}");
    s.stop().await;
}

fn connector_package(id: &str, script: &str) -> Value {
    let manifest = json!({
        "apiVersion": 1, "id": id, "title": "Nodes (connector)", "version": "1.0.0",
        "view": { "script": "widget.js" }, "size": { "default": [3, 2], "min": [1, 1] },
        "sources": { "auth": { "header": "Authorization", "format": "PVEAPIToken={user}={key}" }, "address": "origin" },
        "connector": { "entry": "connector.js", "storage": 4096, "commands": ["start"] }
    });
    let file = |path: &str, text: &str| json!({ "path": path, "data": STANDARD.encode(text) });
    json!({ "files": [
        file("widget.json", &manifest.to_string()),
        file("widget.js", "widget.define({ view: () => h('text', null, 'x') });\n"),
        file("connector.js", script),
    ] })
}

const CONNECTOR: &str = r#"
var runs = (connector.storage.get("runs") || 0);
async function poll() {
  var nodes = await (await fetch("api2/json/nodes")).json();
  runs += 1;
  connector.storage.set("runs", runs);
  var echo = await fetch("/api2/json/echo");
  connector.emit({ names: nodes.data.map(function (n) { return n.node; }), runs: runs, echo: await echo.text(), via: connector.connection.name });
}
poll();
setInterval(poll, 300);
connector.onCommand("start", async function (args) {
  var r = await fetch("api2/json/nodes/" + args.node + "/start", { method: "POST" });
  var answer = (await r.json()).data;
  connector.storage.set("started", answer);
  return answer;
});
console.log("connector up");
"#;

/// The connector's last emit, once it has one (it runs on its own clock).
async fn emitted(s: &Server, id: &str, cid: &str, until: impl Fn(&Value) -> bool) -> Value {
    let mut last = Value::Null;
    for _ in 0..60 {
        let routes = parsed(&get(s.port, &format!("/api/sources/{id}?connection={cid}")).await)["routes"].clone();
        if until(&routes) {
            return routes;
        }
        last = routes;
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("the connector {id} never got there: {last}");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_connector_runs_in_the_server_with_its_connection_and_never_sees_the_key() {
    let s = start().await;
    let seen = Arc::new(Mutex::new(Vec::new()));
    let pve = stand_in(Arc::clone(&seen)).await;
    let id = "plugin.test.pve-connector";
    let installed = send(s.port, "POST", "/api/packages", &WRITE, &connector_package(id, CONNECTOR).to_string()).await;
    assert_eq!(installed.status, 200, "{}", installed.text());
    let conn = json!({ "package": id, "name": "Lab", "address": format!("http://127.0.0.1:{pve}"), "username": "root@pam!studio", "credential": TOKEN });
    let cid = parsed(&send(s.port, "POST", "/api/connections", &WRITE, &conn.to_string()).await)["id"].as_str().unwrap().to_string();

    let first = emitted(&s, id, &cid, |r| r["connector"]["ok"] == true).await;
    assert_eq!(first["connector"]["json"]["names"], json!(["pve1"]), "{first}");
    assert_eq!(first["connector"]["json"]["via"], "Lab", "the script knows the connection's name");
    assert!(!first.to_string().contains(TOKEN), "what the script got had the key blanked: {first}");
    assert!(
        seen.lock().unwrap().iter().any(|(_, p, a)| p == "/api2/json/nodes" && a.contains(TOKEN)),
        "the server signed the script's fetch"
    );

    // it keeps running on its own timer, and storage outlives the runs
    let later = emitted(&s, id, &cid, |r| r["connector"]["json"]["runs"].as_u64().unwrap_or(0) >= 3).await;
    assert!(later["connector"]["rev"].as_u64().unwrap() >= 3, "{later}");

    let started =
        send(s.port, "POST", &format!("/api/sources/{id}/actions/start?connection={cid}"), &WRITE, r#"{"params":{"node":"pve1"}}"#).await;
    assert_eq!(started.status, 200, "{}", started.text());
    assert_eq!(parsed(&started)["json"], "UPID:pve1:start", "a command answers with what its handler returns");
    let unknown = send(s.port, "POST", &format!("/api/sources/{id}/actions/shutdown?connection={cid}"), &WRITE, "{}").await;
    assert_eq!(unknown.status, 502, "only the manifest's commands run: {}", unknown.text());
    let store = std::fs::read_to_string(s.dir.path().join(format!("data/connector-storage/{id}.json"))).unwrap();
    assert!(store.contains("UPID:pve1:start"), "{store}");
    s.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_connector_reaches_only_its_hosts_and_its_errors_are_said() {
    let s = start().await;
    let seen = Arc::new(Mutex::new(Vec::new()));
    let pve = stand_in(Arc::clone(&seen)).await;
    let cases = [
        (
            "plugin.test.wanders",
            r#"fetch("https://elsewhere.example/x").then(function () { connector.emit("reached"); }, function (e) { connector.emit("refused: " + e.message); });"#,
            "isn't the connection's address or one of the connector's hosts",
        ),
        ("plugin.test.throws", r#"throw new Error("broken on purpose");"#, "broken on purpose"),
        ("plugin.test.spins", r#"for (;;) {}"#, "interrupted"),
        ("plugin.test.greedy", r#"var a = []; for (;;) a.push(new Array(200000).fill(a.length));"#, "out of memory"),
    ];
    for (id, script, expect) in cases {
        assert_eq!(send(s.port, "POST", "/api/packages", &WRITE, &connector_package(id, script).to_string()).await.status, 200, "{id}");
        let conn =
            json!({ "package": id, "address": format!("http://127.0.0.1:{pve}"), "username": "root@pam!studio", "credential": TOKEN });
        let cid = parsed(&send(s.port, "POST", "/api/connections", &WRITE, &conn.to_string()).await)["id"].as_str().unwrap().to_string();
        let routes = emitted(&s, id, &cid, |r| {
            let text = r.to_string();
            text.contains("refused:") || r["connector"]["error"].as_str().is_some_and(|e| !e.starts_with("waiting"))
        })
        .await;
        assert!(routes.to_string().contains(expect), "{id}: {routes}");
    }
    s.stop().await;
}

/// A TLS server for 127.0.0.1 whose certificate a test CA signed (tests/fixtures/tls): answers every request with `{"ok":true}`.
async fn tls_stand_in() -> u16 {
    use tokio_rustls::rustls::pki_types::pem::PemObject;
    use tokio_rustls::rustls::pki_types::{CertificateDer, PrivateKeyDer};
    // the server's provider (guarded_net::install_tls_provider, deprecated in rustls 0.23.48 for want of post-quantum key exchange)
    #[allow(deprecated)]
    let _ = tokio_rustls::rustls::crypto::ring::default_provider().install_default();
    let certs = vec![CertificateDer::from_pem_slice(include_bytes!("fixtures/tls/server.pem")).unwrap()];
    let key = PrivateKeyDer::from_pem_slice(include_bytes!("fixtures/tls/server.key")).unwrap();
    let config = tokio_rustls::rustls::ServerConfig::builder().with_no_client_auth().with_single_cert(certs, key).unwrap();
    let acceptor = tokio_rustls::TlsAcceptor::from(Arc::new(config));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        loop {
            let Ok((stream, _)) = listener.accept().await else { break };
            let acceptor = acceptor.clone();
            tokio::spawn(async move {
                let Ok(mut tls) = acceptor.accept(stream).await else { return };
                let mut buf = vec![0u8; 16384];
                let _ = tls.read(&mut buf).await;
                let body = r#"{"ok":true}"#;
                let reply = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = tls.write_all(reply.as_bytes()).await;
                let _ = tls.shutdown().await;
            });
        }
    });
    port
}

#[tokio::test(flavor = "multi_thread")]
async fn a_connection_trusts_the_certificate_its_user_saved_and_no_other() {
    let s = start().await;
    let port = tls_stand_in().await;
    let id = "plugin.test.pinned";
    let manifest = json!({
        "apiVersion": 1, "id": id, "title": "Pinned", "version": "1.0.0",
        "view": { "script": "widget.js" }, "size": { "default": [2, 1], "min": [1, 1] },
        "sources": { "auth": "bearer", "address": "origin" },
        "data": [{ "id": "status", "path": "status", "every": 2 }]
    });
    let file = |path: &str, text: &str| json!({ "path": path, "data": STANDARD.encode(text) });
    let pkg = json!({ "files": [file("widget.json", &manifest.to_string()), file("widget.js", "widget.define({ view: () => h('text', null, 'x') });\n")] });
    assert_eq!(send(s.port, "POST", "/api/packages", &WRITE, &pkg.to_string()).await.status, 200);
    let address = format!("https://127.0.0.1:{port}");
    let save = |extra: Value| {
        let mut c = json!({ "package": id, "address": address, "credential": "a-long-enough-key" });
        c.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        c.to_string()
    };

    let bad = send(s.port, "POST", "/api/connections", &WRITE, &save(json!({ "ca": "not a certificate" }))).await;
    assert_eq!(bad.status, 400, "a certificate that isn't PEM is refused");

    // no certificate saved: the server's own CA is nobody's, so the request fails
    let cid = parsed(&send(s.port, "POST", "/api/connections", &WRITE, &save(json!({}))).await)["id"].as_str().unwrap().to_string();
    let plain = parsed(&get(s.port, &format!("/api/sources/{id}?connection={cid}")).await);
    assert_eq!(plain["routes"]["status"]["ok"], false, "{plain}");

    // another CA: still refused
    let other = include_str!("fixtures/tls/other-ca.pem");
    send(s.port, "POST", "/api/connections", &WRITE, &save(json!({ "id": cid, "ca": other }))).await;
    tokio::time::sleep(Duration::from_millis(2100)).await;
    let wrong = parsed(&get(s.port, &format!("/api/sources/{id}?connection={cid}")).await);
    assert_eq!(wrong["routes"]["status"]["ok"], false, "{wrong}");

    // its own CA: trusted, and the certificate is kept on a save that sends none
    let ca = include_str!("fixtures/tls/ca.pem");
    send(s.port, "POST", "/api/connections", &WRITE, &save(json!({ "id": cid, "ca": ca }))).await;
    tokio::time::sleep(Duration::from_millis(2100)).await;
    let pinned = parsed(&get(s.port, &format!("/api/sources/{id}?connection={cid}")).await);
    assert_eq!(pinned["routes"]["status"]["json"]["ok"], true, "{pinned}");
    send(s.port, "POST", "/api/connections", &WRITE, &save(json!({ "id": cid }))).await;
    let list = parsed(&get(s.port, &format!("/api/connections?package={id}")).await);
    assert!(list[0]["ca"].as_str().is_some_and(|c| c.contains("BEGIN CERTIFICATE")), "{list}");
    s.stop().await;
}

#[tokio::test]
async fn a_refused_sign_in_waits_before_the_next_and_a_save_lets_it_try_at_once() {
    let s = start().await;
    let logins = Arc::new(Mutex::new(0));
    let port = login_stand_in(Arc::clone(&logins)).await;
    let id = "plugin.test.backoff-login";
    assert_eq!(send(s.port, "POST", "/api/packages", &WRITE, &login_package(id, json!("cookie")).to_string()).await.status, 200);
    let conn = |credential: &str, cid: Option<&str>| {
        let mut c = json!({ "package": id, "address": format!("http://127.0.0.1:{port}"), "username": "admin", "credential": credential });
        if let Some(cid) = cid {
            c["id"] = json!(cid);
        }
        c.to_string()
    };
    let cid =
        parsed(&send(s.port, "POST", "/api/connections", &WRITE, &conn("wrong-password", None)).await)["id"].as_str().unwrap().to_string();
    let first = parsed(&get(s.port, &format!("/api/sources/{id}?connection={cid}")).await);
    assert_eq!(first["routes"]["status"]["ok"], false, "{first}");
    tokio::time::sleep(Duration::from_millis(2100)).await;
    let waiting = parsed(&get(s.port, &format!("/api/sources/{id}?connection={cid}")).await);
    assert!(waiting["routes"]["status"]["error"].as_str().is_some_and(|e| e.contains("trying again in")), "it waits: {waiting}");

    // the right password, saved: it signs in at once
    send(s.port, "POST", "/api/connections", &WRITE, &conn("hunter2-long", Some(&cid))).await;
    let fixed = parsed(&get(s.port, &format!("/api/sources/{id}?connection={cid}")).await);
    assert_eq!(fixed["routes"]["status"]["json"]["via"], "cookie", "{fixed}");
    assert_eq!(*logins.lock().unwrap(), 1);
    s.stop().await;
}

/// A server that answers `live/<name>.mp4` and `clips/<x>.mp4` with video (honouring a Range), `page` with HTML, and records
/// each request's path, authorization and range.
async fn video_stand_in(seen: Arc<Mutex<Vec<(String, String, String)>>>) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        loop {
            let Ok((mut stream, _)) = listener.accept().await else { break };
            let seen = Arc::clone(&seen);
            tokio::spawn(async move {
                let mut buf = vec![0u8; 16384];
                let n = stream.read(&mut buf).await.unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).into_owned();
                let path = req.split(' ').nth(1).unwrap_or("").to_string();
                let find = |name: &str| {
                    req.lines()
                        .find_map(|l| l.split_once(": ").filter(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.to_string()))
                        .unwrap_or_default()
                };
                let (auth, range) = (find("authorization"), find("range"));
                seen.lock().unwrap().push((path.clone(), auth, range.clone()));
                let body = b"0123456789abcdefghij";
                let reply = if path.starts_with("/page") {
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 5\r\nConnection: close\r\n\r\n<b>x</b>".to_string()
                } else if range == "bytes=10-" {
                    format!("HTTP/1.1 206 Partial\r\nContent-Type: video/mp4\r\nContent-Range: bytes 10-19/20\r\nAccept-Ranges: bytes\r\nContent-Length: 10\r\nConnection: close\r\n\r\n{}", std::str::from_utf8(&body[10..]).unwrap())
                } else {
                    format!("HTTP/1.1 200 OK\r\nContent-Type: video/mp4\r\nAccept-Ranges: bytes\r\nContent-Length: 20\r\nConnection: close\r\n\r\n{}", std::str::from_utf8(body).unwrap())
                };
                let _ = stream.write_all(reply.as_bytes()).await;
            });
        }
    });
    port
}

#[tokio::test(flavor = "multi_thread")]
async fn a_video_node_plays_the_streams_and_media_its_manifest_names_and_nothing_else() {
    let s = start().await;
    let seen = Arc::new(Mutex::new(Vec::new()));
    let port = video_stand_in(Arc::clone(&seen)).await;
    let id = "plugin.test.cams";
    let manifest = json!({
        "apiVersion": 1, "id": id, "title": "Cams", "version": "1.0.0",
        "view": { "script": "widget.js" }, "size": { "default": [2, 1], "min": [1, 1] },
        "sources": { "auth": "bearer", "address": "origin" },
        "streams": [{ "id": "live", "path": "live/{name}.mp4" }, { "id": "page", "path": "page" }],
        "media": ["clips/*.mp4"],
        "permissions": ["stream", "media"]
    });
    let file = |path: &str, text: &str| json!({ "path": path, "data": STANDARD.encode(text) });
    let pkg = json!({ "files": [file("widget.json", &manifest.to_string()), file("widget.js", "widget.define({ view: () => h('text', null, 'x') });\n")] });
    assert_eq!(send(s.port, "POST", "/api/packages", &WRITE, &pkg.to_string()).await.status, 200);
    let conn = json!({ "package": id, "address": format!("http://127.0.0.1:{port}"), "credential": "cam-secret-key-1" });
    let cid = parsed(&send(s.port, "POST", "/api/connections", &WRITE, &conn.to_string()).await)["id"].as_str().unwrap().to_string();

    let live = get(s.port, &format!("/api/sources/{id}/stream/live?connection={cid}&name=garage")).await;
    assert_eq!(live.status, 200);
    assert_eq!(live.body, b"0123456789abcdefghij");
    assert_eq!(seen.lock().unwrap().last().unwrap().0, "/live/garage.mp4");
    assert_eq!(seen.lock().unwrap().last().unwrap().1, "Bearer cam-secret-key-1", "signed by the server");

    let clip =
        send(s.port, "GET", &format!("/api/sources/{id}/media?connection={cid}&path=clips/a.mp4"), &[("Range", "bytes=10-")], "").await;
    assert_eq!(clip.status, 206, "a clip seeks");
    assert_eq!(clip.body, b"abcdefghij");

    for (path, status) in [
        (format!("/api/sources/{id}/stream/live?connection={cid}&name=../x"), 400),
        (format!("/api/sources/{id}/stream/live?connection={cid}"), 400),
        (format!("/api/sources/{id}/stream/other?connection={cid}"), 404),
        (format!("/api/sources/{id}/media?connection={cid}&path=secret/a.mp4"), 403),
        (format!("/api/sources/{id}/stream/page?connection={cid}"), 415),
        (format!("/api/sources/{id}/stream/live?name=garage"), 404),
    ] {
        assert_eq!(get(s.port, &path).await.status, status, "{path}");
    }
    s.stop().await;
}

/// A connector reads its connection as it is saved now: an edit (here its address) applies to its next request, without a restart.
#[tokio::test(flavor = "multi_thread")]
async fn a_connector_follows_an_edit_of_its_connection() {
    let s = start().await;
    let (first, second) = (Arc::new(Mutex::new(Vec::new())), Arc::new(Mutex::new(Vec::new())));
    let (a, b) = (stand_in(Arc::clone(&first)).await, stand_in(Arc::clone(&second)).await);
    let id = "plugin.test.follows";
    let script = r#"setInterval(async () => { try { const r = await fetch("api2/json/nodes"); connector.emit({ status: r.status }); } catch (e) { connector.emit({ error: String(e) }); } }, 200);"#;
    assert_eq!(send(s.port, "POST", "/api/packages", &WRITE, &connector_package(id, script).to_string()).await.status, 200);
    let conn = |port: u16, cid: Option<&str>| {
        let mut c = json!({ "package": id, "address": format!("http://127.0.0.1:{port}"), "username": "root@pam!t", "credential": "a-long-enough-secret" });
        if let Some(cid) = cid {
            c["id"] = json!(cid);
        }
        c.to_string()
    };
    let cid = parsed(&send(s.port, "POST", "/api/connections", &WRITE, &conn(a, None)).await)["id"].as_str().unwrap().to_string();
    emitted(&s, id, &cid, |r| r["connector"]["json"]["status"].is_number()).await;
    assert!(!first.lock().unwrap().is_empty(), "the first address was asked");
    send(s.port, "POST", "/api/connections", &WRITE, &conn(b, Some(&cid))).await;
    for _ in 0..40 {
        if !second.lock().unwrap().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert!(!second.lock().unwrap().is_empty(), "after the edit the connector asks the new address");
    s.stop().await;
}

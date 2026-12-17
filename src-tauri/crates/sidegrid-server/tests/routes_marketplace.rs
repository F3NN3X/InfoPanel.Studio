// The marketplace routes (/api/marketplace, marketplace.rs) against a stand-in for Themely on this computer, through the debug
// build's registry override (SIDEGRID_REGISTRY, SIDEGRID_REGISTRY_KEY): it serves the signed fixtures of tests/fixtures/packages, made in
// JavaScript by tools/packages/fixtures.mjs, and Themely's device sign-in. One test walks the whole story in order, since the
// override is the process's.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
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
    /// The publisher keys of this server's data folder, as the Settings window's commands reach them.
    fn keys(&self) -> KeyStore {
        KeyStore::new(&self.dir.path().join("data"))
    }

    /// Stops it and gives its folder back, for another start.
    async fn close(mut self) -> tempfile::TempDir {
        let _ = self.stop.take().unwrap().send(());
        tokio::time::timeout(Duration::from_secs(5), &mut self.done).await.expect("graceful stop").unwrap();
        self.dir
    }

    async fn stop(self) {
        self.close().await;
    }
}

async fn start() -> Server {
    start_at(tempfile::tempdir().unwrap()).await
}

async fn start_at(dir: tempfile::TempDir) -> Server {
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
const ID: &str = "plugin.test.gpu-temps";
/// The token the stand-in hands out once its code is entered (the second poll), and takes for a paid download.
const TOKEN: &str = "thm_app_TESTONLYtokenTESTONLYtokenTESTONLYtokenXX";

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tests/fixtures/packages").join(name)
}

/// How the stand-in answers: as Themely does, with a redirect on downloads, as for a paid package (the download needs the sign-in's
/// token), with the catalog's signature from another rebuild (a CDN race), or with the catalog that pulls the installed version.
#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Normal,
    Redirect,
    Paid,
    Race,
    Pulled,
    /// The catalog takes a while: a check is still running when something else happens.
    Slow,
}

async fn registry(mode: Arc<Mutex<Mode>>) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let polls = Arc::new(AtomicUsize::new(0));
    tokio::spawn(async move {
        loop {
            let Ok((mut stream, _)) = listener.accept().await else { break };
            let mode = Arc::clone(&mode);
            let polls = Arc::clone(&polls);
            tokio::spawn(async move {
                let mut buf = vec![0u8; 8192];
                let n = stream.read(&mut buf).await.unwrap_or(0);
                let head = String::from_utf8_lossy(&buf[..n]).into_owned();
                let path = head.split(' ').nth(1).unwrap_or("").to_string();
                let bearer = head.lines().any(|l| l.eq_ignore_ascii_case(&format!("authorization: Bearer {TOKEN}")));
                let m = *mode.lock().unwrap();
                if m == Mode::Slow && path == "/api/v1/catalog.json" {
                    tokio::time::sleep(Duration::from_millis(900)).await;
                }
                let json = |v: Value| Some(v.to_string().into_bytes());
                let pulled = m == Mode::Pulled;
                let file = |name: &str| std::fs::read(fixture(name)).ok();
                let (status, extra, body): (u16, String, Option<Vec<u8>>) = match path.as_str() {
                    "/api/v1/catalog.json" => (
                        200,
                        format!("X-Catalog-Sequence: {}\r\n", if pulled { 8 } else { 7 }),
                        file(if pulled { "catalog-pulled.json" } else { "catalog.json" }),
                    ),
                    "/api/v1/catalog.json.minisig" => (
                        200,
                        String::new(),
                        file(match m {
                            Mode::Pulled => "catalog-pulled.json.minisig",
                            Mode::Race => "catalog-pulled.json.minisig",
                            _ => "catalog.json.minisig",
                        }),
                    ),
                    "/api/v1/catalog/7.json.minisig" => (200, String::new(), file("catalog.json.minisig")),
                    "/api/v1/packages/plugin.test.gpu-temps/1.0.0.zip" if m == Mode::Redirect => {
                        (302, "Location: https://elsewhere.example/x.zip\r\n".into(), Some(vec![]))
                    }
                    "/api/v1/packages/plugin.test.gpu-temps/1.0.0.zip" if m == Mode::Paid && !bearer => (
                        401,
                        "WWW-Authenticate: Bearer realm=\"themely\", scope=\"download\"\r\n".into(),
                        json(serde_json::json!({ "error": { "code": "unauthorized", "message": "sign in" } })),
                    ),
                    "/api/v1/packages/plugin.test.gpu-temps/1.0.0.zip" => (200, String::new(), file("verified.zip")),
                    "/api/v1/packages/plugin.test.gpu-temps" => (
                        200,
                        String::new(),
                        json(serde_json::json!({
                            "id": ID, "description": "Temperatures.", "price": 2.5, "isFree": false, "downloads": 42,
                            "rating": { "average": 4.5, "count": 2 },
                            "url": format!("http://127.0.0.1:{port}/product/gpu"),
                            "author": { "name": "Test", "url": "https://elsewhere.example/test" },
                            "versions": [{ "version": "1.0.0", "changelog": "First.", "releasedAt": "2026-11-30T00:00:00Z" }],
                        })),
                    ),
                    "/api/v1/device/code" => (
                        200,
                        String::new(),
                        json(serde_json::json!({
                            "device_code": "DEVICE", "user_code": "BCDF-2345", "verification_uri": format!("http://127.0.0.1:{port}/device"),
                            "verification_uri_complete": format!("http://127.0.0.1:{port}/device?code=BCDF-2345"), "expires_in": 600, "interval": 1,
                        })),
                    ),
                    "/api/v1/device/token" if polls.fetch_add(1, Ordering::SeqCst) == 0 => {
                        (400, String::new(), json(serde_json::json!({ "error": "authorization_pending", "error_description": "not yet" })))
                    }
                    "/api/v1/device/token" => (
                        200,
                        String::new(),
                        json(
                            serde_json::json!({ "access_token": TOKEN, "token_type": "Bearer", "scope": "download", "expires_in": 31536000 }),
                        ),
                    ),
                    "/api/v1/packages/plugin.test.gpu-temps/1.0.0/themely.json" => (200, String::new(), file("verified/themely.json")),
                    _ => (404, String::new(), Some(vec![])),
                };
                let body = body.unwrap_or_default();
                let reply = format!("HTTP/1.1 {status} X\r\nContent-Length: {}\r\n{extra}Connection: close\r\n\r\n", body.len());
                let _ = stream.write_all(reply.as_bytes()).await;
                let _ = stream.write_all(&body).await;
            });
        }
    });
    port
}

/// A fixture folder's files, as the studio sends a folder it read.
fn files_of(dir: &Path) -> Vec<(String, Vec<u8>)> {
    fn walk(root: &Path, dir: &Path, out: &mut Vec<(String, Vec<u8>)>) {
        for e in std::fs::read_dir(dir).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() {
                walk(root, &p, out);
            } else {
                out.push((p.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/"), std::fs::read(&p).unwrap()));
            }
        }
    }
    let mut out = Vec::new();
    walk(dir, dir, &mut out);
    out
}

fn body_of(files: &[(String, Vec<u8>)]) -> String {
    json!({ "files": files.iter().map(|(p, b)| json!({ "path": p, "data": STANDARD.encode(b) })).collect::<Vec<_>>() }).to_string()
}

/// Removes the package as the list names it.
async fn remove(port: u16) -> Reply {
    let listed: Value = serde_json::from_slice(&get(port, "/api/packages").await.body).unwrap();
    let item = listed.as_array().unwrap().iter().find(|p| p["id"] == ID).unwrap();
    let (origin, sha) = (item["origin"].as_str().unwrap(), item["manifestSha256"].as_str().unwrap_or("none"));
    send(port, "DELETE", &format!("/api/packages/{ID}?origin={origin}&manifestSha256={sha}"), &WRITE, "").await
}

/// Imports a fixture folder as a file install (what the studio's Import does).
async fn import(port: u16, name: &str) -> Reply {
    send(port, "POST", "/api/packages", &WRITE, &body_of(&files_of(&fixture(name)))).await
}

async fn view(s: &Server, refresh: bool) -> Value {
    let reply = get(s.port, if refresh { "/api/marketplace?refresh=1" } else { "/api/marketplace" }).await;
    serde_json::from_slice(&reply.body).unwrap()
}

async fn trust(s: &Server) -> String {
    let list: Value = serde_json::from_slice(&get(s.port, "/api/packages").await.body).unwrap();
    list.as_array()
        .unwrap()
        .iter()
        .find(|p| p["id"] == ID)
        .map(|p| p["trust"]["state"].as_str().unwrap_or("").to_string())
        .unwrap_or_default()
}

#[tokio::test]
async fn the_marketplace_installs_verified_packages_and_turns_off_pulled_ones() {
    let mode = Arc::new(Mutex::new(Mode::Normal));
    let port = registry(Arc::clone(&mode)).await;
    let key = std::fs::read_to_string(fixture("TEST-ONLY-themely.pub")).unwrap();
    std::env::set_var("SIDEGRID_REGISTRY", format!("http://127.0.0.1:{port}/api/v1/"));
    std::env::set_var("SIDEGRID_REGISTRY_KEY", key.lines().nth(1).unwrap());
    let s = start().await;
    let _ = s.keys();

    let v = view(&s, false).await;
    assert_eq!((v["configured"].as_bool(), v["sequence"].as_u64(), v["current"].as_bool()), (Some(true), Some(7), Some(true)), "{v}");
    assert_eq!(v["packages"][0]["id"], ID);
    assert_eq!(v["packages"].as_array().unwrap().len(), 1, "the catalog's Rust Panel plugin listing is skipped: {v}");
    assert_eq!(v["packages"][0]["offered"], "1.0.0");
    assert!(v["packages"][0]["installed"].is_null());

    let body = format!(r#"{{"id":"{ID}"}}"#);
    assert_eq!(send(s.port, "POST", "/api/marketplace/install", &[("Content-Type", "application/json")], &body).await.status, 403);
    *mode.lock().unwrap() = Mode::Redirect;
    let redirected = send(s.port, "POST", "/api/marketplace/install", &WRITE, &body).await;
    assert_eq!(redirected.status, 502, "{}", redirected.text());
    assert!(redirected.text().contains("redirect"), "{}", redirected.text());

    // a paid package: the download needs the sign-in's token
    *mode.lock().unwrap() = Mode::Paid;
    let unpaid = send(s.port, "POST", "/api/marketplace/install", &WRITE, &body).await;
    assert_eq!(unpaid.status, 401, "{}", unpaid.text());
    assert_eq!(serde_json::from_slice::<Value>(&unpaid.body).unwrap()["code"], "sign_in");
    let account = |r: Reply| serde_json::from_slice::<Value>(&r.body).unwrap();
    assert_eq!(account(get(s.port, "/api/marketplace/account").await)["signedIn"], false);
    assert_eq!(send(s.port, "POST", "/api/marketplace/account/signin", &[], "").await.status, 403, "a write needs the header");
    let started = account(send(s.port, "POST", "/api/marketplace/account/signin", &WRITE, "").await);
    assert_eq!(started["pending"]["userCode"], "BCDF-2345", "{started}");
    assert!(started["pending"]["verificationUri"].as_str().unwrap().ends_with("/device"));
    let early = account(send(s.port, "POST", "/api/marketplace/account/poll", &WRITE, "").await);
    assert_eq!((early["signedIn"].as_bool(), early["pending"].is_object()), (Some(false), true), "too soon to ask: {early}");
    tokio::time::sleep(Duration::from_millis(1100)).await;
    let waiting = account(send(s.port, "POST", "/api/marketplace/account/poll", &WRITE, "").await);
    assert_eq!(waiting["signedIn"], false, "the code isn't entered yet: {waiting}");
    tokio::time::sleep(Duration::from_millis(1100)).await;
    let signed = account(send(s.port, "POST", "/api/marketplace/account/poll", &WRITE, "").await);
    assert_eq!((signed["signedIn"].as_bool(), signed["pending"].is_null()), (Some(true), true), "{signed}");
    let stored = std::fs::read_to_string(s.dir.path().join("data/themely-signin-dev.json")).unwrap();
    assert!(stored.contains(TOKEN));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(s.dir.path().join("data/themely-signin-dev.json")).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600, "the sign-in is owner-only");
    }
    assert!(!get(s.port, "/api/marketplace/account").await.text().contains(TOKEN), "the token never leaves the server");

    let installed = send(s.port, "POST", "/api/marketplace/install", &WRITE, &body).await;
    assert_eq!(installed.status, 200, "{}", installed.text());
    assert!(installed.header("content-type").is_some_and(|t| t.starts_with("application/json")));
    assert_eq!(trust(&s).await, "verified", "Themely's statement is stored with the package");
    assert_eq!(view(&s, false).await["packages"][0]["installed"], "1.0.0");
    assert_eq!(get(s.port, &format!("/api/packages/{ID}/widget.js")).await.status, 200);
    *mode.lock().unwrap() = Mode::Normal;

    // the listing's display data: links off Themely's host are dropped
    let details: Value = serde_json::from_slice(&get(s.port, &format!("/api/marketplace/details?id={ID}")).await.body).unwrap();
    assert_eq!((details["description"].as_str(), details["isFree"].as_bool()), (Some("Temperatures."), Some(false)), "{details}");
    assert!(details["url"].as_str().unwrap().ends_with("/product/gpu"));
    assert!(details["author"]["url"].is_null(), "a link to another host is dropped: {details}");
    assert_eq!(get(s.port, "/api/marketplace/details?id=../x").await.status, 400);
    let listed = view(&s, false).await;
    assert_eq!(
        (listed["packages"][0]["stats"]["downloads"].as_u64(), listed["packages"][0]["stats"]["rating"]["average"].as_f64()),
        (Some(42), Some(4.5)),
        "each listing carries its stats, for sorting: {listed}"
    );

    // updates: nothing newer than what is installed; the check is kept, and the setting holds
    let checked: Value =
        serde_json::from_slice(&send(s.port, "POST", "/api/marketplace/updates", &WRITE, r#"{"apply":true}"#).await.body).unwrap();
    assert_eq!(
        checked["results"].as_array().map(Vec::len),
        Some(1),
        "every package from Themely gets a result, current ones too: {checked}"
    );
    assert_eq!((checked["results"][0]["id"].as_str(), checked["results"][0]["status"].as_str()), (Some(ID), Some("current")), "{checked}");
    let sum = &checked["summary"];
    assert_eq!(
        (sum["checked"].as_u64(), sum["current"].as_u64(), sum["failed"].as_u64(), sum["complete"].as_bool()),
        (Some(1), Some(1), Some(0), Some(true)),
        "{checked}"
    );
    let seen = view(&s, false).await;
    assert_eq!((seen["autoUpdate"].as_bool(), seen["lastCheck"]["at"].is_string()), (Some(true), true), "{seen}");
    assert_eq!(seen["lastGoodCheck"]["at"], seen["lastCheck"]["at"], "a complete check is the last good one: {seen}");
    assert_eq!((seen["packages"][0]["fromMarketplace"].as_bool(), seen["packages"][0]["update"].as_bool()), (Some(true), Some(false)));

    // Ownership follows the installed bytes (F-015). `own` is the listing's ownership as the view reports it.
    let own = |v: &Value| (v["packages"][0]["fromMarketplace"].as_bool(), v["packages"][0]["ownership"].as_str().map(str::to_string));
    let record_path = s.dir.path().join("data/marketplace-dev.json");
    let edit_record = |f: &dyn Fn(&mut Value)| {
        let mut record: Value = serde_json::from_slice(&std::fs::read(&record_path).unwrap()).unwrap();
        f(&mut record);
        std::fs::write(&record_path, record.to_string()).unwrap();
    };

    // remove, then import other bytes under the same id: nothing is owned, before any check runs
    assert_eq!(remove(s.port).await.status, 204);
    assert_eq!(own(&view(&s, false).await), (Some(false), Some("none".into())), "removing it ends the marketplace's claim");
    assert_eq!(import(s.port, "unsigned").await.status, 200);
    let after_import = view(&s, false).await;
    assert_eq!(after_import["packages"][0]["installed"], "1.0.0", "{after_import}");
    assert_eq!(
        own(&after_import),
        (Some(false), Some("none".into())),
        "other bytes under the same id aren't the marketplace's: {after_import}"
    );
    let swept: Value =
        serde_json::from_slice(&send(s.port, "POST", "/api/marketplace/updates", &WRITE, r#"{"apply":true}"#).await.body).unwrap();
    assert_eq!(swept["results"], serde_json::json!([]), "a check never touches what the user imported: {swept}");

    // the marketplace again, then the very same bytes as a file: still its own
    assert_eq!(remove(s.port).await.status, 204);
    assert_eq!(send(s.port, "POST", "/api/marketplace/install", &WRITE, &body).await.status, 200);
    assert_eq!(own(&view(&s, false).await), (Some(true), Some("verified".into())));
    assert_eq!(import(s.port, "verified").await.status, 200);
    assert_eq!(own(&view(&s, false).await), (Some(true), Some("verified".into())), "identical bytes keep it");

    // a folder under test shadows it: held, not lost, and a check changes nothing
    let folder = tempfile::tempdir().unwrap();
    for (p, b) in files_of(&fixture("verified")) {
        let target = folder.path().join(&p);
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::write(target, b).unwrap();
    }
    let loaded = json!({ "path": folder.path().to_string_lossy() }).to_string();
    assert_eq!(send(s.port, "POST", "/api/packages/unpacked", &WRITE, &loaded).await.status, 200);
    assert_eq!(own(&view(&s, false).await), (Some(true), Some("held".into())));
    let held: Value =
        serde_json::from_slice(&send(s.port, "POST", "/api/marketplace/updates", &WRITE, r#"{"apply":true}"#).await.body).unwrap();
    assert_eq!((held["results"][0]["status"].as_str(), held["results"][0]["code"].as_str()), (Some("skipped"), Some("held")), "{held}");
    assert_eq!(remove(s.port).await.status, 204, "forgetting the folder");
    assert_eq!(
        own(&view(&s, false).await),
        (Some(true), Some("verified".into())),
        "unshadowed, the installed package is still the marketplace's"
    );

    // a record from an older build names no bytes: unverified, unless the package carries Themely's countersignature at that version
    assert_eq!(remove(s.port).await.status, 204);
    assert_eq!(import(s.port, "unsigned").await.status, 200);
    edit_record(&|r| r["installed"] = json!({ ID: "1.0.0" }));
    assert_eq!(own(&view(&s, false).await), (Some(false), Some("unverified".into())));
    let legacy: Value =
        serde_json::from_slice(&send(s.port, "POST", "/api/marketplace/updates", &WRITE, r#"{"apply":true}"#).await.body).unwrap();
    assert_eq!(
        (legacy["results"][0]["status"].as_str(), legacy["results"][0]["code"].as_str()),
        (Some("skipped"), Some("unverified")),
        "{legacy}"
    );
    assert_eq!(remove(s.port).await.status, 204);
    assert_eq!(import(s.port, "verified").await.status, 200);
    edit_record(&|r| r["installed"] = json!({ ID: "1.0.0" }));
    let adopted: Value =
        serde_json::from_slice(&send(s.port, "POST", "/api/marketplace/updates", &WRITE, r#"{"apply":true}"#).await.body).unwrap();
    assert_eq!(adopted["results"][0]["status"], "current", "{adopted}");
    assert_eq!(
        own(&view(&s, false).await),
        (Some(true), Some("verified".into())),
        "the countersigned package at the recorded version is adopted"
    );
    assert!(std::fs::read_to_string(&record_path).unwrap().contains("manifestSha256"), "and its bytes are recorded");

    // a package that can't be read right now keeps its record: only a confirmed absence or other bytes end it
    let widget_json = s.dir.path().join("data/packages").join(ID).join("widget.json");
    let good = std::fs::read(&widget_json).unwrap();
    std::fs::write(&widget_json, b"{ not json").unwrap();
    let unreadable: Value =
        serde_json::from_slice(&send(s.port, "POST", "/api/marketplace/updates", &WRITE, r#"{"apply":true}"#).await.body).unwrap();
    assert_eq!(
        (unreadable["results"][0]["status"].as_str(), unreadable["results"][0]["code"].as_str()),
        (Some("skipped"), Some("unreadable")),
        "{unreadable}"
    );
    std::fs::write(&widget_json, &good).unwrap();
    assert_eq!(own(&view(&s, false).await), (Some(true), Some("verified".into())), "it reads again, and is still the marketplace's");

    // a file of it that can't be opened says as little: the listing names the state, and a check neither drops nor replaces it
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        let held = std::fs::File::options().read(true).share_mode(0).open(widget_json.with_file_name("widget.js")).unwrap();
        let seen = view(&s, false).await;
        assert_eq!((own(&seen), &seen["packages"][0]["unreadable"]), ((Some(true), Some("unreadable".into())), &json!(true)), "{seen}");
        let checked: Value =
            serde_json::from_slice(&send(s.port, "POST", "/api/marketplace/updates", &WRITE, r#"{"apply":true}"#).await.body).unwrap();
        assert_eq!(checked["results"][0]["code"], "unreadable", "{checked}");
        drop(held);
        assert_eq!(own(&view(&s, false).await), (Some(true), Some("verified".into())), "its record was kept");
    }

    // nor does a copy that waits to be put back: an update check neither forgets it nor installs over it
    let (live, aside) = (s.dir.path().join("data/packages").join(ID), s.dir.path().join(format!("data/packages/.import-old-{ID}~a")));
    std::fs::rename(&live, &aside).unwrap();
    assert_eq!(get(s.port, "/api/packages").await.header("x-recovery-pending"), Some(ID));
    view(&s, false).await;
    let waiting: Value =
        serde_json::from_slice(&send(s.port, "POST", "/api/marketplace/updates", &WRITE, r#"{"apply":true}"#).await.body).unwrap();
    assert_eq!(waiting["results"][0]["code"], "unreadable", "{waiting}");
    assert!(aside.exists() && !live.exists());
    std::fs::rename(&aside, &live).unwrap();
    assert_eq!(own(&view(&s, false).await), (Some(true), Some("verified".into())), "back, and still the marketplace's");

    // an install and a check never run at once: the install waits, and its record isn't undone by the check's older view
    *mode.lock().unwrap() = Mode::Slow;
    let port = s.port;
    let started = std::time::Instant::now();
    let check = tokio::spawn(async move {
        let r = send(port, "POST", "/api/marketplace/updates", &WRITE, r#"{"apply":true}"#).await;
        (r.status, started.elapsed())
    });
    tokio::time::sleep(Duration::from_millis(200)).await;
    let reinstall = send(s.port, "POST", "/api/marketplace/install", &WRITE, &body).await;
    let install_done = started.elapsed();
    assert_eq!(reinstall.status, 200, "{}", reinstall.text());
    let (check_status, check_done) = check.await.unwrap();
    assert_eq!(check_status, 200);
    assert!(install_done >= check_done, "the install waited for the running check: install {install_done:?}, check {check_done:?}");
    *mode.lock().unwrap() = Mode::Normal;
    assert_eq!(own(&view(&s, false).await), (Some(true), Some("verified".into())), "the install's record survives the check");

    let off = send(s.port, "POST", "/api/marketplace/settings", &WRITE, r#"{"autoUpdate":false}"#).await;
    assert_eq!(off.status, 200, "{}", off.text());
    assert_eq!(view(&s, false).await["autoUpdate"], false);

    *mode.lock().unwrap() = Mode::Race;
    let raced = view(&s, true).await;
    assert_eq!(raced["sequence"], 7, "a signature from another rebuild is fetched again by sequence: {raced}");

    *mode.lock().unwrap() = Mode::Pulled;
    let pulled = view(&s, true).await;
    assert_eq!(pulled["sequence"], 8, "{pulled}");
    assert_eq!(trust(&s).await, "revoked", "a pulled version is turned off");
    assert_eq!(get(s.port, &format!("/api/packages/{ID}/widget.js")).await.status, 403);

    *mode.lock().unwrap() = Mode::Normal;
    let replayed = view(&s, true).await;
    assert!(replayed["error"].as_str().unwrap_or("").contains("older"), "an older catalog is refused: {replayed}");
    assert_eq!(trust(&s).await, "revoked", "and the pull holds with it");

    // a record cut short: nothing is written over it, and the page is told, until the user starts a new one from Themely's catalog
    let whole = std::fs::read_to_string(&record_path).unwrap();
    let cut = &whole[..whole.len() - 1];
    std::fs::write(&record_path, cut).unwrap();
    let stuck = view(&s, true).await;
    assert_eq!((stuck["recordDamaged"].as_bool(), stuck["packages"].as_array().map(Vec::len)), (Some(true), Some(0)), "{stuck}");
    assert!(stuck["error"].as_str().unwrap().contains("is damaged"), "{stuck}");
    assert_eq!(send(s.port, "POST", "/api/marketplace/settings", &WRITE, r#"{"autoUpdate":true}"#).await.status, 503);
    assert_eq!(send(s.port, "POST", "/api/marketplace/install", &WRITE, &body).await.status, 502);
    send(s.port, "POST", "/api/marketplace/updates", &WRITE, r#"{"apply":true}"#).await;
    let back = send(s.port, "POST", &format!("/api/packages/{ID}/restore?manifestSha256=x"), &WRITE, "").await;
    assert_eq!(back.status, 503);
    assert!(back.text().contains("start a new record"), "the refusal names the way out: {}", back.text());
    assert_eq!(std::fs::read_to_string(&record_path).unwrap(), cut);
    assert_eq!(send(s.port, "POST", "/api/marketplace/record", &[], "").await.status, 403, "a write needs the header");
    // the sequence the damaged one still names is a floor: an older catalog, which may miss a pull, starts no new record
    let older = send(s.port, "POST", "/api/marketplace/record", &WRITE, "").await;
    assert!(older.status == 502 && older.text().contains("older"), "{} {}", older.status, older.text());
    assert_eq!(std::fs::read_to_string(&record_path).unwrap(), cut);
    *mode.lock().unwrap() = Mode::Pulled;
    let renewed = send(s.port, "POST", "/api/marketplace/record", &WRITE, "").await;
    assert_eq!(renewed.status, 204, "{}", renewed.text());
    let files = std::fs::read_dir(s.dir.path().join("data")).unwrap().map(|e| e.unwrap().path());
    let kept: Vec<_> = files.filter(|p| p.to_string_lossy().contains("marketplace-dev.json.corrupt-")).collect();
    assert_eq!((kept.len(), std::fs::read_to_string(&kept[0]).unwrap().as_str()), (1, cut), "the damaged one is kept");
    let fresh = view(&s, false).await;
    assert_eq!(
        (fresh["recordDamaged"].as_bool(), fresh["autoUpdate"].as_bool(), fresh["sequence"].as_u64()),
        (Some(false), Some(false), Some(8))
    );
    assert_eq!(trust(&s).await, "revoked", "the new one knows what Themely pulled");
    assert_eq!(send(s.port, "POST", "/api/marketplace/record", &WRITE, "").await.status, 409, "one that reads stays");

    // a pulled version that waits isn't put back by asking either
    std::fs::rename(&live, &aside).unwrap();
    let copy: Value = serde_json::from_slice(&get(s.port, &format!("/api/packages/{ID}/copies")).await.body).unwrap();
    assert_eq!(copy[0]["trust"]["state"], "revoked", "{copy}");
    let path = format!("/api/packages/{ID}/restore?manifestSha256={}", copy[0]["manifestSha256"].as_str().unwrap());
    let refused = send(s.port, "POST", &path, &WRITE, "").await;
    assert!(refused.status == 422 && refused.text().contains("pulled this version") && aside.exists(), "{}", refused.text());

    let out = account(send(s.port, "DELETE", "/api/marketplace/account", &WRITE, "").await);
    assert_eq!(out["signedIn"], false);
    assert!(!s.dir.path().join("data/themely-signin-dev.json").exists(), "signing out forgets the token");
    s.stop().await;

    a_new_record_forgets_no_pull(&mode).await;
    a_damaged_record_still_turns_off_what_it_says_is_pulled(&mode).await;
    a_new_record_keeps_the_pulls_of_one_whose_sequence_is_lost(&mode).await;
}

/// No write, and nothing let in: only what the damaged text still names, or the catalog in memory, is withheld.
async fn a_damaged_record_still_turns_off_what_it_says_is_pulled(mode: &Mutex<Mode>) {
    *mode.lock().unwrap() = Mode::Normal;
    let mut s = start().await;
    let installed = send(s.port, "POST", "/api/marketplace/install", &WRITE, &format!(r#"{{"id":"{ID}"}}"#)).await;
    assert_eq!(installed.status, 200, "{}", installed.text());
    let (path, js) = (s.dir.path().join("data/marketplace-dev.json"), format!("/api/packages/{ID}/widget.js"));
    *mode.lock().unwrap() = Mode::Pulled;
    view(&s, true).await;
    let whole = std::fs::read(&path).unwrap();
    let (cut, garbled) = (&whole[..whole.len() - 1], vec![0; whole.len()]);
    std::fs::write(&path, &garbled).unwrap();
    assert_eq!((get(s.port, &js).await.status, trust(&s).await.as_str()), (403, "revoked"), "the catalog in memory pulls it");
    // and no new record starts from a catalog older than that one
    *mode.lock().unwrap() = Mode::Normal;
    let older = send(s.port, "POST", "/api/marketplace/record", &WRITE, "").await;
    assert_eq!((older.status, get(s.port, &js).await.status), (502, 403), "{}", older.text());
    *mode.lock().unwrap() = Mode::Pulled;
    // one that is only locked (here a folder in its place) is no different
    std::fs::remove_file(&path).unwrap();
    std::fs::create_dir(&path).unwrap();
    assert_eq!((get(s.port, &js).await.status, trust(&s).await.as_str()), (403, "revoked"), "it can't be opened");
    std::fs::remove_dir(&path).unwrap();
    // the same over two starts of each: a garbled one names nothing, which is as it always was
    for (text, status) in [(cut, 403), (cut, 403), (&garbled[..], 200), (&garbled[..], 200)] {
        std::fs::write(&path, text).unwrap();
        s = start_at(s.close().await).await;
        assert_eq!(get(s.port, &js).await.status, status, "{}", String::from_utf8_lossy(text));
        assert_eq!(view(&s, false).await["recordDamaged"], true);
        assert_eq!(std::fs::read(&path).unwrap(), text, "nothing is written over it");
    }
    s.stop().await;
}

/// Damaged where it names the sequence it had seen, and nothing in memory: nothing tells that the catalog at hand is an older one, so what
/// the damaged record still says is pulled stays off, here and after a restart.
async fn a_new_record_keeps_the_pulls_of_one_whose_sequence_is_lost(mode: &Mutex<Mode>) {
    *mode.lock().unwrap() = Mode::Normal;
    let s = start().await;
    let installed = send(s.port, "POST", "/api/marketplace/install", &WRITE, &format!(r#"{{"id":"{ID}"}}"#)).await;
    assert_eq!(installed.status, 200, "{}", installed.text());
    let (path, js) = (s.dir.path().join("data/marketplace-dev.json"), format!("/api/packages/{ID}/widget.js"));
    *mode.lock().unwrap() = Mode::Pulled;
    view(&s, true).await;
    let whole = std::fs::read_to_string(&path).unwrap();
    let damaged = whole.replacen("\"seen\":", "\0\0\0\0\0\0\0", 1);
    assert_ne!(damaged, whole);
    let dir = s.close().await;
    std::fs::write(&path, &damaged).unwrap();
    let s = start_at(dir).await;
    assert_eq!(get(s.port, &js).await.status, 403, "its own text still names the pull");
    *mode.lock().unwrap() = Mode::Normal;
    let renewed = send(s.port, "POST", "/api/marketplace/record", &WRITE, "").await;
    assert_eq!(renewed.status, 204, "{}", renewed.text());
    assert_eq!((get(s.port, &js).await.status, trust(&s).await.as_str()), (403, "revoked"), "the older catalog doesn't name it");
    let s = start_at(s.close().await).await;
    assert_eq!((get(s.port, &js).await.status, trust(&s).await.as_str()), (403, "revoked"), "after a restart");
    s.stop().await;
}

/// After a new record nothing is known to be from Themely, and what it pulls later is turned off all the same. What only the damaged record
/// names stays off until then: Themely's current catalog doesn't pull it.
async fn a_new_record_forgets_no_pull(mode: &Mutex<Mode>) {
    for named in [false, true] {
        *mode.lock().unwrap() = Mode::Normal;
        let s = start().await;
        let installed = send(s.port, "POST", "/api/marketplace/install", &WRITE, &format!(r#"{{"id":"{ID}"}}"#)).await;
        assert_eq!(installed.status, 200, "{}", installed.text());
        let path = s.dir.path().join("data/marketplace-dev.json");
        let mut record: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        if named {
            record["pulled"].as_array_mut().unwrap().push(json!({ "id": ID, "version": "1.0.0", "reason": "malware" }));
        }
        let text = record.to_string();
        let js = format!("/api/packages/{ID}/widget.js");
        let s = start_at(s.close().await).await;
        std::fs::write(&path, &text[..text.len() - 1]).unwrap();
        assert_eq!(get(s.port, &js).await.status, if named { 403 } else { 200 });
        let renewed = send(s.port, "POST", "/api/marketplace/record", &WRITE, "").await;
        assert_eq!(renewed.status, 204, "{}", renewed.text());
        assert_eq!(get(s.port, &js).await.status, 200, "the current catalog pulls nothing, named: {named}");
        *mode.lock().unwrap() = Mode::Pulled;
        view(&s, true).await;
        assert_eq!((get(s.port, &js).await.status, trust(&s).await.as_str()), (403, "revoked"), "named: {named}");
        let s = start_at(s.close().await).await;
        assert_eq!((get(s.port, &js).await.status, trust(&s).await.as_str()), (403, "revoked"), "after a restart, named: {named}");
        s.stop().await;
    }
}

// The marketplace routes (/api/marketplace, marketplace.rs) against a stand-in for Themely on this computer, through the debug
// build's registry override (IPS_REGISTRY, IPS_REGISTRY_KEY): it serves the signed fixtures of tests/fixtures/packages, made in
// JavaScript by tools/packages/fixtures.mjs. One test walks the whole story in order, since the override is the process's.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use ips_server::widget_keys::KeyStore;
use ips_server::{bind_with_home, ServerConfig};
use serde_json::Value;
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
const ID: &str = "plugin.test.gpu-temps";

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tests/fixtures/packages").join(name)
}

/// How the stand-in answers: as Themely does, with a redirect on downloads, with the catalog's signature from another rebuild
/// (a CDN race), or with the catalog that pulls the installed version.
#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Normal,
    Redirect,
    Race,
    Pulled,
}

async fn registry(mode: Arc<Mutex<Mode>>) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        loop {
            let Ok((mut stream, _)) = listener.accept().await else { break };
            let mode = Arc::clone(&mode);
            tokio::spawn(async move {
                let mut buf = vec![0u8; 8192];
                let n = stream.read(&mut buf).await.unwrap_or(0);
                let head = String::from_utf8_lossy(&buf[..n]).into_owned();
                let path = head.split(' ').nth(1).unwrap_or("").to_string();
                let m = *mode.lock().unwrap();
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
                    "/api/v1/packages/plugin.test.gpu-temps/1.0.0.zip" => (200, String::new(), file("verified.zip")),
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
    std::env::set_var("IPS_REGISTRY", format!("http://127.0.0.1:{port}/api/v1/"));
    std::env::set_var("IPS_REGISTRY_KEY", key.lines().nth(1).unwrap());
    let s = start().await;
    let _ = s.keys();

    let v = view(&s, false).await;
    assert_eq!((v["configured"].as_bool(), v["sequence"].as_u64(), v["current"].as_bool()), (Some(true), Some(7), Some(true)), "{v}");
    assert_eq!(v["packages"][0]["id"], ID);
    assert_eq!(v["packages"][0]["offered"], "1.0.0");
    assert!(v["packages"][0]["installed"].is_null());

    let body = format!(r#"{{"id":"{ID}"}}"#);
    assert_eq!(send(s.port, "POST", "/api/marketplace/install", &[("Content-Type", "application/json")], &body).await.status, 403);
    *mode.lock().unwrap() = Mode::Redirect;
    let redirected = send(s.port, "POST", "/api/marketplace/install", &WRITE, &body).await;
    assert_eq!(redirected.status, 502, "{}", redirected.text());
    assert!(redirected.text().contains("redirect"), "{}", redirected.text());

    *mode.lock().unwrap() = Mode::Normal;
    let installed = send(s.port, "POST", "/api/marketplace/install", &WRITE, &body).await;
    assert_eq!(installed.status, 200, "{}", installed.text());
    assert!(installed.header("content-type").is_some_and(|t| t.starts_with("application/json")));
    assert_eq!(trust(&s).await, "verified", "Themely's statement is stored with the package");
    assert_eq!(view(&s, false).await["packages"][0]["installed"], "1.0.0");
    assert_eq!(get(s.port, &format!("/api/packages/{ID}/widget.js")).await.status, 200);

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
    s.stop().await;
}

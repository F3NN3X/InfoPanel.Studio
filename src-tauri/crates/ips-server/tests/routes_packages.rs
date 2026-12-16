// The package routes over a real socket (/api/packages, packages.rs): installing the signed fixtures in tests/fixtures/packages
// (made in JavaScript by tools/packages/fixtures.mjs) as files and as a ZIP, the list's trust as the user's keys change, the file
// route's path safety and headers, a package edited on disk after its install, the replace rules, unpacked folders served in
// place, and the write guards.

use std::path::{Path, PathBuf};
use std::time::Duration;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use ips_server::widget_keys::KeyStore;
use ips_server::{bind_with_home, ServerConfig};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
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
const ID: &str = "plugin.test.gpu-temps";

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tests/fixtures/packages").join(name)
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

fn publisher_key() -> String {
    std::fs::read_to_string(fixture("TEST-ONLY-publisher.pub")).unwrap()
}

async fn list(s: &Server) -> Vec<Value> {
    serde_json::from_slice::<Value>(&get(s.port, "/api/packages").await.body).unwrap().as_array().unwrap().clone()
}

async fn trust(s: &Server) -> String {
    list(s).await.iter().find(|p| p["id"] == ID).map(|p| p["trust"]["state"].as_str().unwrap_or("").to_string()).unwrap_or_default()
}

#[tokio::test]
async fn a_package_installs_lists_and_serves_its_files() {
    let s = start().await;
    let reply = send(s.port, "POST", "/api/packages", &WRITE, &body_of(&files_of(&fixture("signed")))).await;
    assert_eq!(reply.status, 200, "{}", reply.text());
    let listed = list(&s).await;
    assert_eq!(listed.len(), 1);
    let p = &listed[0];
    assert_eq!(
        (p["id"].as_str(), p["kind"].as_str(), p["version"].as_str(), p["origin"].as_str()),
        (Some(ID), Some("widget"), Some("1.0.0"), Some("import"))
    );
    assert_eq!(p["grants"], json!(["permission:storage", "sensors:libre.gpu."]));
    assert_eq!(p["trust"]["state"], "unverified", "a key this app doesn't know");
    s.keys().add_user("Test publisher", &publisher_key(), &["test".into()]).unwrap();
    assert_eq!(trust(&s).await, "signed", "trust is worked out again on every read");

    let js = get(s.port, &format!("/api/packages/{ID}/widget.js")).await;
    assert_eq!(js.status, 200);
    assert_eq!(js.header("content-type"), Some("text/javascript; charset=utf-8"));
    assert_eq!(js.header("content-security-policy"), Some("default-src 'none'; sandbox"));
    assert_eq!(js.header("x-content-type-options"), Some("nosniff"));
    assert_eq!(js.body, std::fs::read(fixture("signed/widget.js")).unwrap());
    assert_eq!(get(s.port, &format!("/api/packages/{ID}/assets/icon.svg")).await.status, 200);
    for bad in ["package.minisig", "nope.js", "%2e%2e/x.js", "assets/.hidden.svg", "a\\b.js"] {
        assert_eq!(get(s.port, &format!("/api/packages/{ID}/{bad}")).await.status, 404, "{bad}");
    }
    // `..` never reaches the route: the request path is normalised first, and what is left is the app's page, not a file.
    let up = get(s.port, &format!("/api/packages/{ID}/../../../etc/passwd")).await;
    assert!(up.status != 200 || up.text() == "<p>index</p>", "{}", up.text());
    s.stop().await;
}

#[tokio::test]
async fn a_zip_installs_and_a_bad_package_is_refused_with_its_problems() {
    let s = start().await;
    let zip = std::fs::read(fixture("verified.zip")).unwrap();
    let reply = send(s.port, "POST", "/api/packages", &WRITE, &json!({ "zip": STANDARD.encode(zip) }).to_string()).await;
    assert_eq!(reply.status, 200, "{}", reply.text());
    let mut files = files_of(&fixture("unsigned"));
    for (p, b) in files.iter_mut() {
        if p == "widget.json" {
            let mut m: Value = serde_json::from_slice(b).unwrap();
            m["id"] = json!("plugin.test.other");
            m["colour"] = json!("red");
            *b = serde_json::to_vec(&m).unwrap();
        }
    }
    let bad = send(s.port, "POST", "/api/packages", &WRITE, &body_of(&files)).await;
    assert_eq!(bad.status, 422);
    let problems: Value = serde_json::from_slice(&bad.body).unwrap();
    assert_eq!(problems["problems"], json!(["colour: is not a field this format knows"]));
    s.stop().await;
}

#[tokio::test]
async fn writes_need_the_header_and_this_computer() {
    let s = start().await;
    let body = body_of(&files_of(&fixture("unsigned")));
    assert_eq!(send(s.port, "POST", "/api/packages", &[("Content-Type", "application/json")], &body).await.status, 403);
    assert_eq!(send(s.port, "DELETE", &format!("/api/packages/{ID}"), &[], "").await.status, 403);
    assert_eq!(send(s.port, "PUT", "/api/packages", &WRITE, &body).await.status, 405);
    assert!(list(&s).await.is_empty());
    s.stop().await;
}

#[tokio::test]
async fn a_package_edited_on_disk_after_its_install_is_modified_and_serves_nothing() {
    let s = start().await;
    s.keys().add_user("Test publisher", &publisher_key(), &["test".into()]).unwrap();
    assert_eq!(send(s.port, "POST", "/api/packages", &WRITE, &body_of(&files_of(&fixture("signed")))).await.status, 200);
    assert_eq!(trust(&s).await, "signed");
    std::fs::write(s.packages().join(ID).join("widget.js"), "steal()").unwrap();
    assert_eq!(trust(&s).await, "modified");
    let js = get(s.port, &format!("/api/packages/{ID}/widget.js")).await;
    assert_eq!(js.status, 403);
    s.stop().await;
}

#[tokio::test]
async fn removing_a_package_removes_its_set_aside_copy_so_a_restart_does_not_bring_it_back() {
    let s = start().await;
    assert_eq!(send(s.port, "POST", "/api/packages", &WRITE, &body_of(&files_of(&fixture("unsigned")))).await.status, 200);
    // what a replace leaves when Windows holds a file of the old copy while it is deleted
    let aside = s.packages().join(format!(".import-old-{ID}~left"));
    std::fs::create_dir(&aside).unwrap();
    std::fs::copy(s.packages().join(ID).join("widget.json"), aside.join("widget.json")).unwrap();
    assert_eq!(send(s.port, "DELETE", &format!("/api/packages/{ID}"), &WRITE, "").await.status, 204);
    assert_eq!(std::fs::read_dir(s.packages()).unwrap().count(), 0, "nothing for a restart to put back");
    s.stop().await;
}

#[tokio::test]
async fn a_signed_package_is_replaced_only_by_its_signer() {
    let s = start().await;
    s.keys().add_user("Test publisher", &publisher_key(), &["test".into()]).unwrap();
    assert_eq!(send(s.port, "POST", "/api/packages", &WRITE, &body_of(&files_of(&fixture("signed")))).await.status, 200);
    let unsigned = send(s.port, "POST", "/api/packages", &WRITE, &body_of(&files_of(&fixture("unsigned")))).await;
    assert_eq!(unsigned.status, 409, "{}", unsigned.text());
    assert_eq!(
        send(s.port, "POST", "/api/packages", &WRITE, &body_of(&files_of(&fixture("signed")))).await.status,
        200,
        "the same files again"
    );
    assert_eq!(send(s.port, "DELETE", &format!("/api/packages/{ID}"), &WRITE, "").await.status, 204);
    assert_eq!(
        send(s.port, "POST", "/api/packages", &WRITE, &body_of(&files_of(&fixture("unsigned")))).await.status,
        200,
        "after a remove"
    );
    s.stop().await;
}

#[tokio::test]
async fn an_unpacked_folder_is_served_in_place_and_forgotten() {
    let s = start().await;
    let folder = tempfile::tempdir().unwrap();
    for (p, b) in files_of(&fixture("unsigned")) {
        let target = folder.path().join(&p);
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::write(target, b).unwrap();
    }
    let body = json!({ "path": folder.path().to_string_lossy() }).to_string();
    let reply = send(s.port, "POST", "/api/packages/unpacked", &WRITE, &body).await;
    assert_eq!(reply.status, 200, "{}", reply.text());
    assert_eq!(list(&s).await[0]["origin"], "unpacked");
    // packed for submitting: the folder's files as the check read them, a ZIP the checker reads back
    let packed = send(s.port, "POST", &format!("/api/packages/{ID}/pack"), &WRITE, "").await;
    assert_eq!((packed.status, packed.header("content-type")), (200, Some("application/zip")), "{}", packed.text());
    let back = ips_package::archive::read_zip(&packed.body, &ips_package::archive::DEFAULT_LIMITS).unwrap();
    assert_eq!(back.len(), files_of(&fixture("unsigned")).len());
    assert_eq!(packed.header("x-package-sha256").map(str::to_string), Some(ips_package::sign::sha256_hex(&packed.body)));
    assert_eq!(send(s.port, "POST", &format!("/api/packages/{ID}/pack"), &[], "").await.status, 403, "it is a write");
    std::fs::write(folder.path().join("widget.js"), "widget.define({ view: function () { return 'v2'; } });").unwrap();
    assert_eq!(
        get(s.port, &format!("/api/packages/{ID}/widget.js")).await.text(),
        "widget.define({ view: function () { return 'v2'; } });"
    );
    std::fs::write(folder.path().join("widget.json"), "{ broken").unwrap();
    let broken = list(&s).await;
    assert!(broken[0]["problems"][0].as_str().unwrap().contains("not JSON"), "{broken:?}");
    assert_eq!(get(s.port, &format!("/api/packages/{ID}/widget.js")).await.status, 413);
    assert_eq!(send(s.port, "DELETE", &format!("/api/packages/{ID}"), &WRITE, "").await.status, 204);
    assert!(list(&s).await.is_empty());
    assert!(folder.path().join("widget.js").exists(), "forgetting a folder never deletes it");
    s.stop().await;
}

#[tokio::test]
async fn a_check_only_install_answers_the_install_sheet_and_writes_nothing() {
    let s = start().await;
    let body = body_of(&files_of(&fixture("signed")));
    let checked = send(s.port, "POST", "/api/packages?check=1", &WRITE, &body).await;
    assert_eq!(checked.status, 200, "{}", checked.text());
    let v: Value = serde_json::from_slice(&checked.body).unwrap();
    assert_eq!((v["checkOnly"].as_bool(), v["installed"].is_null()), (Some(true), true), "{v}");
    assert!(v["grants"].is_array() && v["trust"]["state"].is_string(), "{v}");
    assert!(list(&s).await.is_empty(), "a check installs nothing");
    assert_eq!(
        send(s.port, "POST", "/api/packages?check=1", &[("Content-Type", "application/json")], &body).await.status,
        403,
        "it is a write"
    );

    assert_eq!(send(s.port, "POST", "/api/packages", &WRITE, &body).await.status, 200);
    let again: Value = serde_json::from_slice(&send(s.port, "POST", "/api/packages?check=1", &WRITE, &body).await.body).unwrap();
    assert_eq!(again["installed"]["origin"], "import", "what is installed under the id now: {again}");
    assert_eq!(again["installed"]["version"], v["version"]);
    s.stop().await;
}

// The package routes over a real socket (/api/packages, packages.rs): installing the signed fixtures in tests/fixtures/packages
// (made in JavaScript by tools/packages/fixtures.mjs) as files and as a ZIP, the list's trust as the user's keys change, the file
// route's path safety and headers, a package edited on disk after its install, the replace rules, unpacked folders served in
// place, and the write guards.

use std::path::{Path, PathBuf};
use std::time::Duration;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::{json, Value};
use sidegrid_server::widget_keys::KeyStore;
use sidegrid_server::{bind_with_home, ServerConfig};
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

    async fn stop(self) {
        self.close().await;
    }

    async fn close(mut self) -> tempfile::TempDir {
        let _ = self.stop.take().unwrap().send(());
        tokio::time::timeout(Duration::from_secs(5), &mut self.done).await.expect("graceful stop").unwrap();
        self.dir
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

/// Removes the package as the list names it.
async fn remove_listed(s: &Server) -> Reply {
    let listed = list(s).await.into_iter().find(|p| p["id"] == ID).unwrap();
    send_delete(s.port, expecting(&listed)).await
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
    assert_eq!(remove_listed(&s).await.status, 204);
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
    assert_eq!(remove_listed(&s).await.status, 204);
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
    let back = sidegrid_package::archive::read_zip(&packed.body, &sidegrid_package::archive::DEFAULT_LIMITS).unwrap();
    assert_eq!(back.len(), files_of(&fixture("unsigned")).len());
    assert_eq!(packed.header("x-package-sha256").map(str::to_string), Some(sidegrid_package::sign::sha256_hex(&packed.body)));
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
    assert_eq!(remove_listed(&s).await.status, 204);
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

#[tokio::test]
async fn a_corrupt_newer_copy_cannot_destroy_the_only_intact_package() {
    use std::fs;
    for (newer, older) in [("a", "b"), ("b", "a")] {
        for kind in ["unsigned", "signed"] {
            let mut dir = tempfile::tempdir().unwrap();
            let data = dir.path().join("data");
            let root = data.join("packages");
            let aside = |tag: &str| root.join(format!(".import-old-{ID}~{tag}"));
            let mut expected = files_of(&fixture(kind));
            expected.sort();
            for tag in [older, newer] {
                for (name, bytes) in &expected {
                    let file = aside(tag).join(name);
                    fs::create_dir_all(file.parent().unwrap()).unwrap();
                    fs::write(file, bytes).unwrap();
                }
            }
            fs::File::options()
                .write(true)
                .open(aside(older).join("widget.json"))
                .unwrap()
                .set_modified(std::time::SystemTime::now() - Duration::from_secs(3600))
                .unwrap();
            fs::write(aside(newer).join("widget.json"), b"{").unwrap();
            let trusted = kind == "signed";
            if trusted {
                KeyStore::new(&data).add_user("Test publisher", &publisher_key(), &["test".into()]).unwrap();
            }
            for _ in 0..2 {
                let s = start_at(dir).await;
                let intact = if trusted { root.join(ID) } else { aside(older) };
                assert!(intact.is_dir(), "{kind}: the good copy must survive a restart");
                let mut actual = files_of(&intact);
                actual.sort();
                assert_eq!(actual, expected);
                assert_eq!(fs::read(aside(newer).join("widget.json")).unwrap(), b"{");
                assert_eq!(fs::read_dir(&root).unwrap().count(), 2);
                if trusted {
                    assert_eq!(trust(&s).await, "signed");
                } else {
                    assert!(!root.join(ID).exists(), "no automatic activation of unverified code");
                    pending(&s, &[ID]).await;
                }
                dir = s.close().await;
            }
        }
    }
}

#[tokio::test]
async fn an_unreadable_test_folder_list_does_not_uninstall_the_package_it_shadows() {
    let s = start().await;
    let files = files_of(&fixture("unsigned"));
    assert_eq!(send(s.port, "POST", "/api/packages", &WRITE, &body_of(&files)).await.status, 200);
    let index = s.packages().with_file_name("packages-unpacked.json");
    let body = json!({"path":fixture("unsigned")}).to_string();
    assert_eq!(send(s.port, "POST", "/api/packages/unpacked", &WRITE, &body).await.status, 200);
    assert_eq!(list(&s).await[0]["origin"], "unpacked");
    std::fs::rename(&index, index.with_extension("saved")).unwrap();
    std::fs::create_dir(&index).unwrap();
    assert_eq!(send_delete(s.port, "?origin=unpacked&manifestSha256=none".into()).await.status, 503);
    assert!(s.packages().join(ID).exists());
    std::fs::remove_dir(&index).unwrap();
    for invalid in ["{", "{}", "{\"unpacked\":[{}]}"] {
        std::fs::write(&index, invalid).unwrap();
        let reply = send_delete(s.port, "?origin=unpacked&manifestSha256=none".into()).await;
        assert_eq!(reply.status, 503, "{}", reply.text());
        assert!(s.packages().join(ID).exists());
        assert_eq!(std::fs::read_to_string(&index).unwrap(), invalid);
    }
    s.stop().await;
}

#[tokio::test]
async fn disabled_and_withdrawn_packages_do_not_come_back() {
    // Confine the environment override to a child running just this case.
    if std::env::var_os("SIDEGRID_DISABLED_RECOVERY_CASE").is_none() {
        let child = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "disabled_and_withdrawn_packages_do_not_come_back", "--nocapture"])
            .env("SIDEGRID_DISABLED_RECOVERY_CASE", "1")
            .env("USER_PACKAGES", "off")
            .status()
            .unwrap();
        assert!(child.success());
    }
    let disabled = std::env::var_os("SIDEGRID_DISABLED_RECOVERY_CASE").is_some();
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    let root = data.join("packages");
    let aside = root.join(format!(".import-old-{ID}~a"));
    for (name, bytes) in files_of(&fixture("signed")) {
        let file = aside.join(name);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, bytes).unwrap();
    }
    KeyStore::new(&data).add_user("Test publisher", &publisher_key(), &["test".into()]).unwrap();
    if !disabled {
        std::fs::write(data.join("marketplace.json"), json!({"pulled":[{"id":ID,"version":"1.0.0"}],"installed":{ID:"1.0.0"}}).to_string())
            .unwrap();
    }
    let s = start_at(dir).await;
    assert!(aside.is_dir() && !root.join(ID).exists(), "disabled={disabled}");
    if disabled {
        assert_eq!(get(s.port, "/api/packages").await.header("x-user-packages"), Some("off"));
    } else {
        pending(&s, &[ID]).await;
        let record: Value = serde_json::from_slice(&std::fs::read(data.join("marketplace.json")).unwrap()).unwrap();
        assert_eq!(record["installed"][ID], "1.0.0");
    }
    s.stop().await;
}

/// Asserts that the list answers what it can, and names `ids` as the ones with copies waiting.
async fn pending(s: &Server, ids: &[&str]) {
    let reply = get(s.port, "/api/packages").await;
    assert_eq!((reply.status, reply.header("x-recovery-pending").unwrap_or_default()), (200, ids.join(", ").as_str()), "{}", reply.text());
    assert!(!list(s).await.iter().any(|p| ids.contains(&p["id"].as_str().unwrap())), "nothing is said to be installed");
}

/// The query a delete states: what the caller's list said of the package (its origin, and its manifest hash when it had one).
fn expecting(item: &Value) -> String {
    format!("?origin={}&manifestSha256={}", item["origin"].as_str().unwrap(), item["manifestSha256"].as_str().unwrap_or("none"))
}

/// The answer's error code (empty for an answer that has none).
fn code(reply: &Reply) -> String {
    serde_json::from_slice::<Value>(&reply.body).ok().and_then(|v| v["code"].as_str().map(str::to_string)).unwrap_or_default()
}

/// Asserts that the list says it can't be read, with nothing of this computer in the answer.
async fn unreadable(s: &Server, what: &str) {
    let reply = get(s.port, "/api/packages").await;
    assert_eq!((reply.status, code(&reply).as_str()), (503, "store_unreadable"), "{what}: {}", reply.text());
    let data = s.dir.path().to_string_lossy().into_owned();
    assert!(!reply.text().contains(&data) && !reply.text().contains("\\\\"), "{what}: no path in {}", reply.text());
}

#[tokio::test]
async fn a_packages_folder_that_cannot_be_listed_is_an_error_and_not_an_empty_list() {
    let s = start().await;
    assert!(!s.packages().exists());
    assert_eq!((get(s.port, "/api/packages").await.status, list(&s).await.len()), (200, 0), "no folder yet");
    std::fs::create_dir_all(s.packages()).unwrap();
    assert_eq!((get(s.port, "/api/packages").await.status, list(&s).await.len()), (200, 0), "an empty folder");
    assert_eq!(send(s.port, "POST", "/api/packages", &WRITE, &body_of(&files_of(&fixture("signed")))).await.status, 200);
    let before = list(&s).await;
    let saved = s.packages().with_file_name("packages-saved");
    std::fs::rename(s.packages(), &saved).unwrap();
    std::fs::write(s.packages(), "not a folder").unwrap();
    unreadable(&s, "a file in its place").await;
    std::fs::remove_file(s.packages()).unwrap();
    std::fs::rename(&saved, s.packages()).unwrap();
    assert_eq!(list(&s).await, before, "and back as it was");
    // content that was read and refused stays an entry with its problems
    std::fs::write(s.packages().join(ID).join("widget.json"), "{ broken").unwrap();
    assert!(list(&s).await[0]["problems"][0].is_string());
    s.stop().await;
}

#[tokio::test]
async fn an_unreadable_test_folder_list_is_an_error_on_every_route_and_is_left_alone() {
    let s = start().await;
    assert_eq!(send(s.port, "POST", "/api/packages", &WRITE, &body_of(&files_of(&fixture("signed")))).await.status, 200);
    let installed = list(&s).await[0].clone();
    let index = s.packages().with_file_name("packages-unpacked.json");
    let folder = json!({ "path": fixture("unsigned") }).to_string();
    for invalid in ["", "{", "[]", "{}", r#"{"unpacked":{}}"#, r#"{"unpacked":[{}]}"#, r#"{"unpacked":[{"id":"../x","path":"/x"}]}"#] {
        std::fs::write(&index, invalid).unwrap();
        unreadable(&s, invalid).await;
        let remove = format!("/api/packages/{ID}{}", expecting(&installed));
        for (method, path, body) in [
            ("DELETE", remove.as_str(), String::new()),
            ("POST", "/api/packages/unpacked", folder.clone()),
            ("POST", "/api/packages", body_of(&files_of(&fixture("signed")))),
        ] {
            let reply = send(s.port, method, path, &WRITE, &body).await;
            assert_eq!((reply.status, code(&reply).as_str()), (503, "store_unreadable"), "{invalid} {method} {path}: {}", reply.text());
        }
        assert_eq!(get(s.port, &format!("/api/packages/{ID}/widget.js")).await.status, 503, "{invalid}: which copy runs is not known");
        assert_eq!(std::fs::read_to_string(&index).unwrap(), invalid, "the file is left as it was");
        assert!(s.packages().join(ID).join("widget.json").exists());
    }
    std::fs::remove_file(&index).unwrap();
    std::fs::create_dir(&index).unwrap();
    unreadable(&s, "a folder in its place").await;
    std::fs::remove_dir(&index).unwrap();
    assert_eq!(list(&s).await, [installed], "no file is no folder under test");
    s.stop().await;
}

#[tokio::test]
async fn a_test_folder_that_is_gone_is_an_entry_with_its_problem_and_can_be_forgotten() {
    let s = start().await;
    let folder = tempfile::tempdir().unwrap();
    for (p, b) in files_of(&fixture("unsigned")) {
        let target = folder.path().join(&p);
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::write(target, b).unwrap();
    }
    let body = json!({ "path": folder.path() }).to_string();
    assert_eq!(send(s.port, "POST", "/api/packages/unpacked", &WRITE, &body).await.status, 200);
    let path = folder.path().to_path_buf();
    folder.close().unwrap();
    let reply = get(s.port, "/api/packages").await;
    assert_eq!(reply.status, 200);
    assert!(!reply.text().contains(&path.file_name().unwrap().to_string_lossy().into_owned()), "no path in {}", reply.text());
    let gone = list(&s).await[0].clone();
    assert!(gone["problems"][0].is_string(), "{gone}");
    assert_eq!(send(s.port, "DELETE", &format!("/api/packages/{ID}{}", expecting(&gone)), &WRITE, "").await.status, 204);
    assert!(list(&s).await.is_empty());
    s.stop().await;
}

// Windows can open a file so that nobody else reads it, as an antivirus does.
#[cfg(windows)]
#[tokio::test]
async fn a_package_file_that_cannot_be_read_now_is_not_a_bad_package() {
    use std::os::windows::fs::OpenOptionsExt;
    let s = start().await;
    s.keys().add_user("Test publisher", &publisher_key(), &["test".into()]).unwrap();
    assert_eq!(send(s.port, "POST", "/api/packages", &WRITE, &body_of(&files_of(&fixture("signed")))).await.status, 200);
    for file in ["widget.json", "widget.js", "package.minisig"] {
        let held = std::fs::File::options().read(true).share_mode(0).open(s.packages().join(ID).join(file)).unwrap();
        let reply = get(s.port, "/api/packages").await;
        let item = serde_json::from_slice::<Value>(&reply.body).unwrap()[0].clone();
        assert_eq!((reply.status, &item["unreadable"], &item["trust"]), (200, &json!(true), &Value::Null), "{file}: {item}");
        assert!(!reply.text().contains(&*s.dir.path().file_name().unwrap().to_string_lossy()), "no path in {item}");
        drop(held);
        let item = list(&s).await[0].clone();
        assert_eq!((item["trust"]["state"].as_str(), &item["unreadable"]), (Some("signed"), &Value::Null), "{file}");
    }
    s.stop().await;
}

/// Takes everyone's right to read `path` away until it is dropped, as a bad ACL after a restore does.
#[cfg(windows)]
struct Denied(PathBuf);

#[cfg(windows)]
impl Denied {
    fn new(path: PathBuf) -> Self {
        Self::icacls(&path, &["/deny", "*S-1-1-0:(RD)"]);
        Self(path)
    }

    fn icacls(path: &std::path::Path, args: &[&str]) {
        assert!(std::process::Command::new("icacls").arg(path).args(args).output().unwrap().status.success());
    }
}

#[cfg(windows)]
impl Drop for Denied {
    fn drop(&mut self) {
        if self.0.exists() {
            Self::icacls(&self.0, &["/remove:d", "*S-1-1-0"]);
        }
    }
}

/// The unsigned fixture's files as the package `id`.
#[cfg(windows)]
fn files_as(id: &str) -> Vec<(String, Vec<u8>)> {
    let mut files = files_of(&fixture("unsigned"));
    let manifest = &mut files.iter_mut().find(|(p, _)| p == "widget.json").unwrap().1;
    let mut v: Value = serde_json::from_slice(manifest).unwrap();
    v["id"] = json!(id);
    *manifest = v.to_string().into_bytes();
    files
}

#[cfg(windows)]
#[tokio::test]
async fn one_package_that_cannot_be_read_stops_no_other_and_can_be_removed() {
    const OTHER: &str = "plugin.test.other";
    let s = start().await;
    for files in [files_of(&fixture("signed")), files_as(OTHER)] {
        assert_eq!(send(s.port, "POST", "/api/packages", &WRITE, &body_of(&files)).await.status, 200);
    }
    let css = || s.packages().join(OTHER).join("widget.css");
    let denied = Denied::new(css());
    let reply = get(s.port, "/api/packages").await;
    assert_eq!(reply.status, 200, "{}", reply.text());
    let listed = list(&s).await;
    assert_eq!(listed.len(), 2, "{listed:?}");
    assert!(listed[0]["trust"]["state"].is_string(), "the healthy one as ever: {listed:?}");
    assert_eq!((&listed[1]["id"], &listed[1]["origin"], &listed[1]["unreadable"]), (&json!(OTHER), &json!("import"), &json!(true)));
    assert!(listed[1]["problems"][0].is_string() && listed[1]["manifestSha256"].is_null(), "{listed:?}");
    assert_eq!(get(s.port, &format!("/api/packages/{ID}/widget.js")).await.status, 200);
    assert_eq!(get(s.port, &format!("/api/packages/{OTHER}/widget.js")).await.status, 503);
    let third = send(s.port, "POST", "/api/packages", &WRITE, &body_of(&files_as("plugin.test.third"))).await;
    assert_eq!(third.status, 200, "{}", third.text());
    // over itself: who signed the one there can't be checked
    for check in ["", "?check=1"] {
        let over = send(s.port, "POST", &format!("/api/packages{check}"), &WRITE, &body_of(&files_as(OTHER))).await;
        assert!(over.status == 503 && over.text().contains("can't be read"), "{check} {} {}", over.status, over.text());
    }
    // it reads again: "none" no longer says what is there
    let remove = format!("/api/packages/{OTHER}{}", expecting(&listed[1]));
    drop(denied);
    assert_eq!(send(s.port, "DELETE", &remove, &WRITE, "").await.status, 409);
    let denied = Denied::new(css());
    let removed = send(s.port, "DELETE", &remove, &WRITE, "").await;
    assert_eq!(removed.status, 204, "{}", removed.text());
    assert!(!s.packages().join(OTHER).exists());
    drop(denied);
    assert_eq!(list(&s).await.len(), 2);
    s.stop().await;
}

/// Sets the files of a fixture aside as a copy of `ID` named `tag`, installed `age` seconds before one moment.
fn set_aside(dir: &Path, kind: &str, tag: &str, age: u64) -> PathBuf {
    let root = dir.join("data/packages").join(format!(".import-old-{ID}~{tag}"));
    for (name, bytes) in files_of(&fixture(kind)) {
        std::fs::create_dir_all(root.join(&name).parent().unwrap()).unwrap();
        std::fs::write(root.join(name), bytes).unwrap();
    }
    let manifest = std::fs::File::options().write(true).open(root.join("widget.json")).unwrap();
    manifest.set_modified(std::time::UNIX_EPOCH + Duration::from_secs(1_700_000_000 - age)).unwrap();
    root
}

fn trust_publisher(dir: &Path) {
    KeyStore::new(&dir.join("data")).add_user("Test publisher", &publisher_key(), &["test".into()]).unwrap();
}

#[tokio::test]
async fn a_signed_copy_that_waits_is_replaced_only_by_its_signer() {
    let dir = tempfile::tempdir().unwrap();
    trust_publisher(dir.path());
    let copies = [set_aside(dir.path(), "signed", "a", 60), set_aside(dir.path(), "verified", "b", 60)];
    let s = start_at(dir).await;
    pending(&s, &[ID]).await;
    let unsigned = send(s.port, "POST", "/api/packages", &WRITE, &body_of(&files_of(&fixture("unsigned")))).await;
    assert!(unsigned.status == 409 && unsigned.text().contains("signed by"), "{} {}", unsigned.status, unsigned.text());
    assert!(copies.iter().all(|c| c.exists()), "both copies are kept");
    let signed = send(s.port, "POST", "/api/packages", &WRITE, &body_of(&files_of(&fixture("signed")))).await;
    assert_eq!(signed.status, 200, "{}", signed.text());
    pending(&s, &[]).await;
    s.stop().await;
}

#[cfg(windows)]
#[tokio::test]
async fn a_pulled_version_stays_out_start_after_start_while_the_record_cannot_be_read() {
    let whole = json!({ "pulled": [{ "id": ID, "version": "1.0.0", "reason": "malware" }], "installed": {} }).to_string();
    for how in ["whole", "truncated", "denied"] {
        let mut dir = tempfile::tempdir().unwrap();
        trust_publisher(dir.path());
        let aside = set_aside(dir.path(), "signed", "a", 60);
        let record = dir.path().join("data/marketplace.json");
        let text = if how == "truncated" { &whole[..whole.len() - 1] } else { &whole };
        std::fs::write(&record, text).unwrap();
        let denied = (how == "denied").then(|| Denied::new(record.clone()));
        for start in 1..=3 {
            let s = start_at(dir).await;
            // whatever writes the record (the launch job too, which a test's server doesn't run) writes none over one it can't read
            let saved = send(s.port, "POST", "/api/marketplace/settings", &WRITE, r#"{"autoUpdate":true}"#).await;
            assert_eq!(saved.status, if how == "whole" { 200 } else { 503 }, "{how}: {}", saved.text());
            pending(&s, &[ID]).await;
            assert!(aside.exists() && !s.packages().join(ID).exists(), "{how}, start {start}");
            dir = s.close().await;
        }
        drop(denied);
        let now = std::fs::read_to_string(&record).unwrap();
        assert!(now.contains("malware") && (how == "whole" || now == *text), "{how}: {now}");
    }
}

/// The copies of `ID` that wait for the user.
async fn copies(s: &Server) -> Vec<Value> {
    let reply = get(s.port, &format!("/api/packages/{ID}/copies")).await;
    assert_eq!(reply.status, 200, "{}", reply.text());
    assert!(!reply.text().contains("import-old") && !reply.text().contains("packages"), "no path in {}", reply.text());
    serde_json::from_slice::<Value>(&reply.body).unwrap().as_array().unwrap().clone()
}

async fn restore(s: &Server, copy: &Value) -> Reply {
    let query = format!("?manifestSha256={}&copySha256={}", copy["manifestSha256"].as_str().unwrap(), copy["copySha256"].as_str().unwrap());
    send(s.port, "POST", &format!("/api/packages/{ID}/restore{query}"), &WRITE, "").await
}

#[tokio::test]
async fn an_unsigned_package_whose_update_was_cut_short_is_put_back_when_the_user_says_so() {
    let dir = tempfile::tempdir().unwrap();
    set_aside(dir.path(), "unsigned", "a", 60);
    let s = start_at(dir).await;
    pending(&s, &[ID]).await;
    let waiting = copies(&s).await;
    assert_eq!(waiting.len(), 1);
    let c = &waiting[0];
    assert_eq!(
        (c["version"].as_str(), c["trust"]["state"].as_str(), &c["problems"]),
        (Some("1.0.0"), Some("unverified"), &json!([])),
        "{c}"
    );
    assert!(c["name"].is_string() && c["grants"].is_array() && c["installedAt"].as_str().unwrap().starts_with("2023-11-14T"), "{c}");
    let path = format!("/api/packages/{ID}/restore?manifestSha256={}", c["manifestSha256"].as_str().unwrap());
    assert_eq!(send(s.port, "POST", &path, &[], "").await.status, 403, "an install's guard");
    for query in ["", "?manifestSha256=none"] {
        let wrong = send(s.port, "POST", &format!("/api/packages/{ID}/restore{query}"), &WRITE, "").await;
        assert_eq!((wrong.status, code(&wrong).as_str()), (409, "package_changed"), "{query} {}", wrong.text());
        assert!(wrong.text().contains("nothing was put back"), "{}", wrong.text());
    }
    let done = restore(&s, c).await;
    assert_eq!(done.status, 200, "{}", done.text());
    let now = list(&s).await;
    assert_eq!((now.len(), now[0]["trust"]["state"].as_str()), (1, Some("unverified")));
    assert!(get(s.port, "/api/packages").await.header("x-recovery-pending").is_none() && copies(&s).await.is_empty());
    assert_eq!(std::fs::read_dir(s.packages()).unwrap().count(), 1);
    assert_eq!(restore(&s, c).await.status, 404, "nothing waits any more");
    let s = start_at(s.close().await).await;
    assert_eq!(list(&s).await.len(), 1, "and it stays");
    s.stop().await;
}

#[cfg(windows)]
#[tokio::test]
async fn a_waiting_copy_that_cannot_be_read_is_not_called_damaged() {
    let dir = tempfile::tempdir().unwrap();
    let aside = set_aside(dir.path(), "unsigned", "a", 60);
    std::fs::write(set_aside(dir.path(), "unsigned", "b", 60).join("widget.json"), "{").unwrap();
    set_aside(dir.path(), "unsigned", "c", 60);
    let denied = Denied::new(aside.join("widget.css"));
    let s = start_at(dir).await;
    pending(&s, &[ID]).await;
    let marks = |copies: Vec<Value>| copies.iter().filter(|c| c["unreadable"] == true).count();
    let now = copies(&s).await;
    assert!(marks(now.clone()) == 1 && now.iter().filter(|c| c["trust"].is_null()).count() == 2, "one unread, one damaged: {now:?}");
    let whole = now.iter().find(|c| c["trust"].is_object()).unwrap();
    let refused = restore(&s, whole).await;
    assert_eq!(refused.status, 503, "the one that can't be read may be signed: {}", refused.text());
    // removing the copies would take this one too, so it isn't the advice
    assert!(refused.text().contains("nothing was put back") && !refused.text().contains("remove"), "{}", refused.text());
    drop(denied);
    let now = copies(&s).await;
    let unsigned = now.iter().filter(|c| c["trust"]["state"] == "unverified").count();
    assert!(marks(now.clone()) == 0 && unsigned == 2, "it was whole: {now:?}");
    s.stop().await;
}

#[tokio::test]
async fn a_copy_is_put_back_only_as_an_install_of_its_files_would_be() {
    let dir = tempfile::tempdir().unwrap();
    trust_publisher(dir.path());
    // one manifest and one time: which of these was in use isn't certain, and they differ in who signed them
    for (kind, tag) in [("signed", "a"), ("unsigned", "b"), ("tampered", "c")] {
        set_aside(dir.path(), kind, tag, 60);
    }
    std::fs::write(set_aside(dir.path(), "signed", "d", 60).join("widget.json"), "{").unwrap();
    let s = start_at(dir).await;
    pending(&s, &[ID]).await;
    let waiting = copies(&s).await;
    let by = |state: &str| waiting.iter().find(|c| c["trust"]["state"] == state).unwrap_or_else(|| panic!("{state} in {waiting:?}"));
    assert_eq!(waiting.len(), 4);
    assert!(waiting.iter().any(|c| c["manifestSha256"].is_null() && c["problems"][0].is_string()), "the damaged one says why");
    let before = std::fs::read_dir(s.packages()).unwrap().count();
    // the manifest alone names more than one of them
    let path = format!("/api/packages/{ID}/restore?manifestSha256={}", by("signed")["manifestSha256"].as_str().unwrap());
    assert_eq!(send(s.port, "POST", &path, &WRITE, "").await.status, 409);
    let changed = restore(&s, by("modified")).await;
    assert_eq!(changed.status, 422, "{}", changed.text());
    let unsigned = restore(&s, by("unverified")).await;
    assert!(unsigned.status == 409 && unsigned.text().contains("signed by"), "{}", unsigned.text());
    assert!(unsigned.text().contains("nothing was put back") && !unsigned.text().contains("remove"), "{}", unsigned.text());
    assert_eq!(std::fs::read_dir(s.packages()).unwrap().count(), before, "nothing moved");
    let done = restore(&s, by("signed")).await;
    assert_eq!(done.status, 200, "{}", done.text());
    assert_eq!(trust(&s).await, "signed");
    pending(&s, &[]).await;
    s.stop().await;
}

#[tokio::test]
async fn a_copy_is_put_back_over_a_damaged_one_which_is_kept() {
    let dir = tempfile::tempdir().unwrap();
    set_aside(dir.path(), "unsigned", "a", 60);
    let live = dir.path().join("data/packages").join(ID);
    std::fs::create_dir_all(&live).unwrap();
    std::fs::write(live.join("widget.json"), "{").unwrap();
    let s = start_at(dir).await;
    let waiting = copies(&s).await;
    assert_eq!((waiting.len(), list(&s).await.len()), (1, 1), "the damaged one is listed, the copy waits");
    assert_eq!(restore(&s, &waiting[0]).await.status, 200);
    assert_eq!(trust(&s).await, "unverified");
    let names: Vec<String> = std::fs::read_dir(s.packages()).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
    assert!(names.len() == 2 && names.iter().any(|n| n.starts_with(".damaged-")), "{names:?}");
    s.stop().await;
}

#[tokio::test]
async fn a_stale_forget_never_removes_the_package_the_test_folder_shadowed() {
    let s = start().await;
    assert_eq!(send(s.port, "POST", "/api/packages", &WRITE, &body_of(&files_of(&fixture("signed")))).await.status, 200);
    let installed = list(&s).await[0].clone();
    let record = s.packages().with_file_name("marketplace.json");
    let owned = json!({ "installed": { ID: { "version": "1.0.0", "manifestSha256": installed["manifestSha256"] } } });
    std::fs::write(&record, owned.to_string()).unwrap();
    let body = json!({ "path": fixture("unsigned") }).to_string();
    assert_eq!(send(s.port, "POST", "/api/packages/unpacked", &WRITE, &body).await.status, 200);
    let shadow = list(&s).await[0].clone();
    assert_eq!(
        (shadow["origin"].as_str(), &shadow["manifestSha256"]),
        (Some("unpacked"), &installed["manifestSha256"]),
        "one hash, two copies"
    );
    let remove = |query: String| send_delete(s.port, query);
    let kept = || {
        let now: Value = serde_json::from_slice(&std::fs::read(&record).unwrap()).unwrap();
        assert_eq!(now["installed"], owned["installed"], "the marketplace's claim");
        let mut files = files_of(&s.packages().join(ID));
        files.sort();
        let mut expected = files_of(&fixture("signed"));
        expected.sort();
        assert_eq!(files, expected, "the installed copy");
    };
    // a page that still shows the installed copy means that one, not the folder in its place
    let early = remove(expecting(&installed)).await;
    assert_eq!((early.status, code(&early).as_str()), (409, "package_changed"), "{}", early.text());
    assert_eq!(list(&s).await[0]["origin"], "unpacked");
    // two windows show the folder: one forgets it, then the other does
    assert_eq!(remove(expecting(&shadow)).await.status, 204);
    let stale = remove(expecting(&shadow)).await;
    assert_eq!((stale.status, code(&stale).as_str()), (409, "package_changed"), "{}", stale.text());
    kept();
    for (what, query) in [
        ("nothing stated", String::new()),
        ("no hash", "?origin=import".to_string()),
        ("no origin", format!("?manifestSha256={}", installed["manifestSha256"].as_str().unwrap())),
        ("other bytes", format!("?origin=import&manifestSha256={}", "0".repeat(64))),
        ("a copy that didn't pass", "?origin=import&manifestSha256=none".to_string()),
    ] {
        let refused = remove(query).await;
        assert_eq!((refused.status, code(&refused).as_str()), (409, "package_changed"), "{what}: {}", refused.text());
        kept();
    }
    assert_eq!(remove(expecting(&installed)).await.status, 204);
    assert!(!s.packages().join(ID).exists());
    assert_eq!(remove(expecting(&installed)).await.status, 404, "nothing is there");
    let now: Value = serde_json::from_slice(&std::fs::read(&record).unwrap()).unwrap();
    assert_eq!(now["installed"], json!({}));
    s.stop().await;
}

#[tokio::test]
async fn a_copy_that_waits_is_named_keeps_its_owner_and_is_settled_by_an_install_or_a_delete() {
    let owned = json!({ "installed": { ID: { "version": "1.0.0", "manifestSha256": "0".repeat(64) } } });
    let mut dir = tempfile::tempdir().unwrap();
    for by in ["an install", "a delete"] {
        let data = dir.path().join("data");
        let aside = data.join("packages").join(format!(".import-old-{ID}~a"));
        for (name, bytes) in files_of(&fixture("unsigned")) {
            std::fs::create_dir_all(aside.join(&name).parent().unwrap()).unwrap();
            std::fs::write(aside.join(name), bytes).unwrap();
        }
        std::fs::write(data.join("marketplace.json"), owned.to_string()).unwrap();
        let s = start_at(dir).await;
        let installed =
            || serde_json::from_slice::<Value>(&std::fs::read(data.join("marketplace.json")).unwrap()).unwrap()["installed"].clone();
        for _ in 0..2 {
            pending(&s, &[ID]).await;
            assert_eq!(installed(), owned["installed"], "waiting is not gone");
        }
        if by == "an install" {
            let body = body_of(&files_of(&fixture("unsigned")));
            assert_eq!(send(s.port, "POST", "/api/packages", &WRITE, &body).await.status, 200);
            pending(&s, &[]).await;
            assert_eq!(remove_listed(&s).await.status, 204);
        } else {
            let unstated = send_delete(s.port, String::new()).await;
            assert_eq!((unstated.status, code(&unstated).as_str()), (409, "package_changed"));
            assert!(aside.exists() && installed() == owned["installed"]);
            assert_eq!(send_delete(s.port, "?origin=pending&manifestSha256=none".into()).await.status, 204);
            pending(&s, &[]).await;
            assert_eq!(installed(), json!({}));
        }
        assert_eq!(std::fs::read_dir(s.packages()).unwrap().count(), 0, "{by}");
        dir = s.close().await;
    }
}

async fn send_delete(port: u16, query: String) -> Reply {
    send(port, "DELETE", &format!("/api/packages/{ID}{query}"), &WRITE, "").await
}

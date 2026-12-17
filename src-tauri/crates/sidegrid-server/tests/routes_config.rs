// The config store's write transaction over a real socket: what a failed write leaves behind (nothing), which baselines a
// conditional save accepts (the stored bytes, its own committed retry, a Settings-only lineage the log still holds), and the
// revision a save names. A server on a free port with a temp data folder and raw HTTP/1.1 requests.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::{json, Value};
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
    fn data(&self) -> PathBuf {
        self.dir.path().join("data")
    }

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

    fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap()
    }

    fn rev(&self) -> Option<i64> {
        self.header("x-settings-rev").map(|v| v.parse().unwrap())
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

const WRITE: [(&str, &str); 2] = [("Content-Type", "application/json"), ("X-Dashboard-Config", "1")];

/// POST /api/config with `extra` headers beside the write headers.
async fn post(port: u16, body: &str, extra: &[(&str, &str)]) -> Reply {
    let headers: Vec<(&str, &str)> = WRITE.iter().copied().chain(extra.iter().copied()).collect();
    send(port, "POST", "/api/config", &headers, body).await
}

async fn patch(port: u16, body: &str) -> Reply {
    send(port, "PATCH", "/api/config/settings", &WRITE, body).await
}

/// The stored config as JSON.
async fn stored(port: u16) -> Value {
    get(port, "/api/config").await.json()
}

/// What a conditional push sends: the base it was built on and the revision it holds.
fn baseline<'a>(base: &'a str, rev: &'a str) -> [(&'a str, &'a str); 2] {
    [("X-Config-Base", base), ("X-Settings-Rev", rev)]
}

/// Reads from an open event stream until `n` events (`data:` lines) have arrived.
async fn events(stream: &mut TcpStream, seen: &mut String, n: usize) {
    let mut buf = [0u8; 4096];
    while seen.matches("data: ").count() < n {
        let read = tokio::time::timeout(Duration::from_secs(5), stream.read(&mut buf)).await.unwrap().unwrap();
        assert!(read > 0, "stream closed: {seen}");
        seen.push_str(&String::from_utf8_lossy(&buf[..read]));
    }
}

const SEED: &str = r#"{"version":11,"general":{"maxFps":60},"profiles":[{"id":"desk"}]}"#;

// F-007: a patch the server could not write leaves the revision, the replay log, the stream and the disk as they were,
// at the log's capacity too, and a later stale save never gets it.
#[tokio::test]
async fn a_settings_patch_that_cannot_be_saved_moves_no_revision_log_or_stream() {
    let s = start().await;
    assert_eq!(post(s.port, SEED, &[]).await.status, 200);
    for _ in 0..50 {
        assert_eq!(patch(s.port, r#"{"general":{"maxFps":30}}"#).await.status, 200);
    }
    let feed = get(s.port, "/api/config/settings?since=0").await.json();
    assert_eq!(feed["patches"].as_array().unwrap().len(), 50);
    let read = get(s.port, "/api/config").await;
    let known = read.rev().unwrap();
    let bytes = std::fs::read(s.data().join("config.json")).unwrap();

    let mut stream = TcpStream::connect(("127.0.0.1", s.port)).await.unwrap();
    stream.write_all(format!("GET /events/config HTTP/1.1\r\nHost: localhost:{}\r\n\r\n", s.port).as_bytes()).await.unwrap();
    let mut seen = String::new();
    events(&mut stream, &mut seen, 1).await;

    let blocker = s.data().join("config.json.tmp");
    std::fs::create_dir(&blocker).unwrap();
    assert_eq!(patch(s.port, r#"{"general":{"maxFps":15}}"#).await.status, 500);
    assert_eq!(get(s.port, "/api/config").await.rev(), Some(known), "the revision did not move");
    assert_eq!(get(s.port, "/api/config/settings?since=0").await.json(), feed, "nothing logged, nothing evicted");
    assert_eq!(std::fs::read(s.data().join("config.json")).unwrap(), bytes);
    std::fs::remove_dir(&blocker).unwrap();

    // A push built at the newest committed revision is saved as sent: the rejected patch is not replayed.
    let pushed = post(s.port, SEED, &[("X-Settings-Rev", &known.to_string())]).await;
    assert_eq!(pushed.status, 200, "{}", pushed.text());
    assert_eq!(stored(s.port).await["general"]["maxFps"], 60);

    let done = patch(s.port, r#"{"general":{"maxFps":30}}"#).await.json();
    assert_eq!(done["settingsRev"].as_i64(), Some(known + 1));
    events(&mut stream, &mut seen, 3).await;
    assert!(seen.contains(&format!("\"settingsRev\":{}}}", known + 1)), "{seen}");
    assert!(!seen.contains(&format!("\"settingsRev\":{}}}", known + 2)), "{seen}");
    let after = get(s.port, "/api/config/settings?since=0").await.json();
    let patches = after["patches"].as_array().unwrap();
    assert_eq!(patches.len(), 50, "one eviction");
    assert_eq!(patches[0]["rev"], feed["patches"][1]["rev"]);
    assert_eq!(patches[49]["rev"].as_i64(), Some(known + 1));
    s.stop().await;
}

// R2: failed patches cannot take log slots, so a committed patch whose base a stale save names is still replayed.
#[tokio::test]
async fn a_failed_patch_cannot_push_a_committed_one_out_of_the_replay_log() {
    let s = start().await;
    assert_eq!(post(s.port, SEED, &[]).await.status, 200);
    let read = get(s.port, "/api/config").await;
    let (base, known) = (read.header("x-config-base").unwrap().to_string(), read.rev().unwrap().to_string());
    assert_eq!(patch(s.port, r#"{"style":{"clock":"12"}}"#).await.status, 200);
    for _ in 0..48 {
        assert_eq!(patch(s.port, r#"{"general":{"maxFps":30}}"#).await.status, 200);
    }
    let blocker = s.data().join("config.json.tmp");
    std::fs::create_dir(&blocker).unwrap();
    for _ in 0..2 {
        assert_eq!(patch(s.port, r#"{"general":{"maxFps":15}}"#).await.status, 500);
    }
    std::fs::remove_dir(&blocker).unwrap();
    let stale = post(
        s.port,
        r#"{"version":11,"general":{"maxFps":60},"profiles":[{"id":"desk"}],"theme":{"mode":"dark"}}"#,
        &baseline(&base, &known),
    )
    .await;
    assert_eq!(stale.status, 200, "{}", stale.text());
    let saved = stored(s.port).await;
    assert_eq!(saved["style"]["clock"], "12", "the first committed patch is replayed");
    assert_eq!(saved["general"]["maxFps"], 30, "the rejected patches are not");
    assert_eq!(saved["theme"]["mode"], "dark");
    s.stop().await;
}

// F-006: every save names the Settings revision the file it wrote is at, a creating save included.
#[tokio::test]
async fn a_creating_save_names_the_settings_revision_the_file_is_at() {
    let s = start().await;
    assert_eq!(get(s.port, "/api/config").await.status, 404);
    let created = post(s.port, SEED, &[("X-Config-Base", "empty")]).await;
    assert_eq!(created.status, 200, "{}", created.text());
    assert_eq!(created.text(), format!(r#"{{"ok":true,"version":{}}}"#, created.json()["version"]), "the body is unchanged");
    let rev = created.rev().expect("a save names its revision");
    assert_eq!(get(s.port, "/api/config").await.rev(), Some(rev));
    assert_eq!(patch(s.port, r#"{"general":{"maxFps":15}}"#).await.json()["settingsRev"].as_i64(), Some(rev + 1));
    // The creator, now holding that revision, saves an edit built before the patch: the patch is applied again.
    let base = created.header("x-config-base").unwrap().to_string();
    let edit = post(
        s.port,
        r#"{"version":11,"general":{"maxFps":60},"profiles":[{"id":"desk","name":"Edited"}]}"#,
        &baseline(&base, &rev.to_string()),
    )
    .await;
    assert_eq!(edit.status, 200, "{}", edit.text());
    assert_eq!(edit.rev(), Some(rev + 1));
    // The answer says what was applied again, so the client can take it with the new base.
    assert_eq!(edit.json()["replayed"], json!([{ "rev": rev + 1, "patch": { "general": { "maxFps": 15 } } }]));
    let level =
        post(s.port, &stored(s.port).await.to_string(), &baseline(edit.header("x-config-base").unwrap(), &(rev + 1).to_string())).await;
    assert_eq!((level.status, level.json().get("replayed").cloned()), (200, None), "nothing was applied again");
    let saved = stored(s.port).await;
    assert_eq!((saved["general"]["maxFps"].clone(), saved["profiles"][0]["name"].clone()), (json!(15), json!("Edited")));
    s.stop().await;
}

// D1: the base is the hash of the stored bytes on every route, so a file that is not UTF-8 can still be saved over.
#[tokio::test]
async fn a_config_that_is_not_utf8_has_one_base_on_every_route() {
    let s = start().await;
    std::fs::create_dir_all(s.data()).unwrap();
    std::fs::write(s.data().join("config.json"), b"{\"version\":11,\"profiles\":[{\"id\":\"desk\",\"name\":\"B\xfcro\"}]}").unwrap();
    let read = get(s.port, "/api/config").await;
    let (base, rev) = (read.header("x-config-base").unwrap().to_string(), read.rev().unwrap().to_string());
    let saved = post(s.port, r#"{"version":11,"profiles":[{"id":"desk","name":"Office"}]}"#, &baseline(&base, &rev)).await;
    assert_eq!(saved.status, 200, "{}", saved.text());

    // A patch over such a file records the same base the GET sent.
    std::fs::write(s.data().join("config.json"), b"{\"version\":11,\"profiles\":[{\"id\":\"desk\",\"name\":\"B\xfcro\"}]}").unwrap();
    let read = get(s.port, "/api/config").await;
    let (base, rev) = (read.header("x-config-base").unwrap().to_string(), read.rev().unwrap().to_string());
    assert_eq!(patch(s.port, r#"{"general":{"maxFps":15}}"#).await.status, 200);
    let saved = post(s.port, r#"{"version":11,"profiles":[{"id":"desk","name":"Office"}]}"#, &baseline(&base, &rev)).await;
    assert_eq!(saved.status, 200, "{}", saved.text());
    assert_eq!(stored(s.port).await["general"]["maxFps"], 15);
    s.stop().await;
}

// R1: a retry of a save the server committed (its answer was lost) is the same write, not a conflict with itself.
#[tokio::test]
async fn a_retry_of_a_committed_save_is_accepted_and_any_other_stale_save_is_not() {
    let s = start().await;
    assert_eq!(post(s.port, SEED, &[]).await.status, 200);
    let read = get(s.port, "/api/config").await;
    let (base, rev) = (read.header("x-config-base").unwrap().to_string(), read.rev().unwrap().to_string());
    let edit = r#"{"version":11,"general":{"maxFps":60},"profiles":[{"id":"desk","name":"Edited"}]}"#;
    assert_eq!(post(s.port, edit, &baseline(&base, &rev)).await.status, 200);
    let retry = post(s.port, edit, &baseline(&base, &rev)).await;
    assert_eq!(retry.status, 200, "{}", retry.text());
    let other =
        post(s.port, r#"{"version":11,"general":{"maxFps":60},"profiles":[{"id":"desk","name":"Other"}]}"#, &baseline(&base, &rev)).await;
    assert_eq!(other.status, 412);
    assert_eq!(stored(s.port).await["profiles"][0]["name"], "Edited");
    // A retry after a Settings patch carries the same replayed bytes, so it is still the same write.
    assert_eq!(patch(s.port, r#"{"general":{"maxFps":15}}"#).await.status, 200);
    let replayed = post(s.port, edit, &baseline(&base, &rev)).await;
    assert_eq!(replayed.status, 200, "{}", replayed.text());
    assert_eq!(stored(s.port).await["general"]["maxFps"], 15);
    s.stop().await;
}

// The studio sends an unanswered save again by itself. After a Settings patch that writes the very bytes stored, so nothing replaced the
// copy: the next edit, built on that save, is still only the patch behind.
#[tokio::test]
async fn a_retry_that_writes_the_stored_bytes_again_ends_no_lineage() {
    let s = start().await;
    assert_eq!(post(s.port, SEED, &[]).await.status, 200);
    let read = get(s.port, "/api/config").await;
    let (base, known) = (read.header("x-config-base").unwrap().to_string(), read.rev().unwrap());
    let first = r#"{"version":11,"general":{"maxFps":60},"profiles":[{"id":"desk","name":"First"}]}"#;
    let saved = post(s.port, first, &baseline(&base, &known.to_string())).await;
    assert_eq!(saved.status, 200, "{}", saved.text());
    let own = saved.header("x-config-base").unwrap().to_string();
    assert_eq!(patch(s.port, r#"{"general":{"maxFps":15}}"#).await.status, 200);
    let retry = post(s.port, first, &baseline(&base, &known.to_string())).await;
    assert_eq!(retry.status, 200, "{}", retry.text());
    // The studio took the patch too, and names the save it was on.
    let (held, at) = ((known + 1).to_string(), known.to_string());
    let on_own = [("X-Config-Base", own.as_str()), ("X-Settings-Rev", held.as_str()), ("X-Config-Base-Rev", at.as_str())];
    let second = r#"{"version":11,"general":{"maxFps":15},"profiles":[{"id":"desk","name":"Second"}]}"#;
    let next = post(s.port, second, &on_own).await;
    assert_eq!(next.status, 200, "{}", next.text());
    // That one did replace the copy.
    let third = r#"{"version":11,"general":{"maxFps":15},"profiles":[{"id":"desk","name":"Third"}]}"#;
    assert_eq!(post(s.port, third, &on_own).await.status, 412);
    let stored = stored(s.port).await;
    assert_eq!((stored["general"]["maxFps"].clone(), stored["profiles"][0]["name"].clone()), (json!(15), json!("Second")));
    s.stop().await;
}

// R3: a Settings-only lineage is accepted only for the revision span its base can stand for.
#[tokio::test]
async fn a_lineage_is_bound_to_the_revisions_its_base_can_stand_for() {
    let s = start().await;
    assert_eq!(post(s.port, SEED, &[]).await.status, 200);
    let read = get(s.port, "/api/config").await;
    let (base, known) = (read.header("x-config-base").unwrap().to_string(), read.rev().unwrap());
    assert_eq!(patch(s.port, r#"{"style":{"clock":"12"}}"#).await.status, 200);
    let edit = r#"{"version":11,"general":{"maxFps":60},"profiles":[{"id":"desk","name":"Edited"}]}"#;
    // No revision: a base reached only through the log is not this file.
    assert_eq!(post(s.port, edit, &[("X-Config-Base", &base)]).await.status, 412);
    // A revision the server never gave cannot claim the patches its base lacks.
    assert_eq!(post(s.port, edit, &baseline(&base, &(known + 5).to_string())).await.status, 412);
    assert_eq!(stored(s.port).await["style"]["clock"], "12");
    // The revision the base was read at: the patch is applied again.
    assert_eq!(post(s.port, edit, &baseline(&base, &known.to_string())).await.status, 200);
    let saved = stored(s.port).await;
    assert_eq!((saved["style"]["clock"].clone(), saved["profiles"][0]["name"].clone()), (json!("12"), json!("Edited")));
    // A whole-config save ends every lineage before it.
    let other = r#"{"version":11,"general":{"maxFps":60},"profiles":[{"id":"desk","name":"Other"}]}"#;
    assert_eq!(post(s.port, other, &baseline(&base, &known.to_string())).await.status, 412);
    s.stop().await;
}

// R3's lower bound: a base stands for the revision it was read at, so a claim older than that is refused even when the
// base is in the log, and the revision it was read at is taken.
#[tokio::test]
async fn a_lineage_that_claims_a_revision_older_than_its_base_is_refused() {
    let s = start().await;
    assert_eq!(post(s.port, SEED, &[]).await.status, 200);
    let first = get(s.port, "/api/config").await.rev().unwrap();
    assert_eq!(patch(s.port, r#"{"style":{"clock":"12"}}"#).await.status, 200);
    // The base after the first patch, read at its revision; the second patch's entry names it.
    let read = get(s.port, "/api/config").await;
    let (base, known) = (read.header("x-config-base").unwrap().to_string(), read.rev().unwrap());
    assert_eq!(known, first + 1);
    assert_eq!(patch(s.port, r#"{"general":{"maxFps":30}}"#).await.status, 200);
    let edit = r#"{"version":11,"general":{"maxFps":60},"profiles":[{"id":"desk","name":"Edited"}],"style":{"clock":"12"}}"#;
    let older = post(s.port, edit, &baseline(&base, &first.to_string())).await;
    assert_eq!(older.status, 412, "{}", older.text());
    assert_eq!(stored(s.port).await["general"]["maxFps"], 30);
    let held = post(s.port, edit, &baseline(&base, &known.to_string())).await;
    assert_eq!(held.status, 200, "{}", held.text());
    let saved = stored(s.port).await;
    assert_eq!((saved["general"]["maxFps"].clone(), saved["profiles"][0]["name"].clone()), (json!(30), json!("Edited")));
    s.stop().await;
}

// A setting changed and changed back gives the base's bytes again: the hash then says nothing of a push that does not hold
// the revision its base was at, and such a push is only taken while every change since is applied to it again.
#[tokio::test]
async fn a_base_whose_bytes_came_back_is_not_taken_for_a_push_that_holds_another_revision() {
    let s = start().await;
    assert_eq!(post(s.port, SEED, &[]).await.status, 200);
    assert_eq!(patch(s.port, r#"{"general":{"maxFps":60}}"#).await.status, 200);
    let read = get(s.port, "/api/config").await;
    let (base, at) = (read.header("x-config-base").unwrap().to_string(), read.rev().unwrap());
    // The push took the change to 15 over this base, and misses the one back to 60.
    let edit = r#"{"version":11,"general":{"maxFps":15},"profiles":[{"id":"desk","name":"Edited"}]}"#;
    let (held, based) = ((at + 1).to_string(), at.to_string());
    let claim = [("X-Config-Base", base.as_str()), ("X-Settings-Rev", held.as_str()), ("X-Config-Base-Rev", based.as_str())];
    let change = patch(s.port, r#"{"general":{"maxFps":15}}"#).await.json();
    assert_eq!(change["from"], base.as_str(), "a change names the copy it was applied to");
    let back = patch(s.port, r#"{"general":{"maxFps":60}}"#).await.json();
    assert_eq!((back["from"].clone(), back["to"].clone()), (change["to"].clone(), json!(base)), "the bytes came back");
    let feed = get(s.port, &format!("/api/config/settings?since={at}")).await.json();
    assert_eq!((feed["patches"][0]["to"].clone(), feed["patches"][1]["to"].clone()), (change["to"].clone(), json!(base)));
    // While the log keeps the change back, it is applied again.
    let taken = post(s.port, edit, &claim).await;
    assert_eq!(taken.status, 200, "{}", taken.text());
    assert_eq!(stored(s.port).await["general"]["maxFps"], 60);
    // Past the log (as after a restart) nothing can say what the push lacks: refused, and nothing is written.
    assert_eq!(post(s.port, SEED, &[]).await.status, 200);
    for fps in [60, 15].into_iter().cycle().take(51) {
        assert_eq!(patch(s.port, &format!(r#"{{"general":{{"maxFps":{fps}}}}}"#)).await.status, 200);
    }
    assert_eq!(get(s.port, "/api/config").await.header("x-config-base"), Some(base.as_str()), "the same bytes once more");
    assert_eq!(post(s.port, edit, &claim).await.status, 412);
    assert_eq!(stored(s.port).await["general"]["maxFps"], 60);
    // A push that holds its base exactly is taken whatever the revisions are now: a restart renumbers them.
    let level = [("X-Config-Base", base.as_str()), ("X-Settings-Rev", based.as_str()), ("X-Config-Base-Rev", based.as_str())];
    assert_eq!(post(s.port, &edit.replace("15", "60"), &level).await.status, 200);
    s.stop().await;
}

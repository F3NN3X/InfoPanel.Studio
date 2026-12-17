// The media routes over a real socket: /api/assets, /api/canvases, /api/library and /api/infopanel/installed, with every
// status they return and the bytes a client sees.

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

    async fn stop(self) {
        self.stop_keeping().await;
    }

    /// Stops, keeping the scratch folder for a next server.
    async fn stop_keeping(mut self) -> tempfile::TempDir {
        let _ = self.stop.take().unwrap().send(());
        tokio::time::timeout(Duration::from_secs(5), &mut self.done).await.expect("graceful stop").unwrap();
        self.dir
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

async fn start_in(dir: tempfile::TempDir) -> Server {
    let bound = bind_with_home(config(dir.path()), dir.path().join("home")).await.unwrap();
    let port = bound.port();
    let (stop, stopped) = oneshot::channel::<()>();
    let done = tokio::spawn(bound.serve(async {
        let _ = stopped.await;
    }));
    Server { port, dir, stop: Some(stop), done }
}

async fn start() -> Server {
    start_in(tempfile::tempdir().unwrap()).await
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
        serde_json::from_slice(&self.body).unwrap_or_else(|e| panic!("{e}: {}", self.text()))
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

fn parse(raw: &[u8], head_only: bool) -> Reply {
    let split = raw.windows(4).position(|w| w == b"\r\n\r\n").unwrap_or_else(|| panic!("no head in {:?}", String::from_utf8_lossy(raw)));
    let head = String::from_utf8_lossy(&raw[..split]).into_owned();
    let mut lines = head.split("\r\n");
    let status = lines.next().unwrap().split(' ').nth(1).unwrap().parse().unwrap();
    let headers: Vec<(String, String)> =
        lines.filter_map(|l| l.split_once(':')).map(|(k, v)| (k.trim().to_string(), v.trim().to_string())).collect();
    let rest = &raw[split + 4..];
    let chunked = headers.iter().any(|(k, v)| k.eq_ignore_ascii_case("transfer-encoding") && v == "chunked");
    let body = if head_only {
        Vec::new()
    } else if chunked {
        dechunk(rest)
    } else {
        rest.to_vec()
    };
    Reply { status, body, headers }
}

/// `method path` with `headers` (a Host is added) and the raw body, read to the end of the answer.
async fn send(port: u16, method: &str, path: &str, headers: &[(&str, &str)], body: &[u8]) -> Reply {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    let mut request = format!("{method} {path} HTTP/1.1\r\nConnection: close\r\nHost: 127.0.0.1:{port}\r\n");
    for (k, v) in headers {
        request.push_str(&format!("{k}: {v}\r\n"));
    }
    request.push_str(&format!("Content-Length: {}\r\n\r\n", body.len()));
    stream.write_all(request.as_bytes()).await.unwrap();
    stream.write_all(body).await.unwrap();
    let mut raw = Vec::new();
    tokio::time::timeout(Duration::from_secs(5), stream.read_to_end(&mut raw)).await.unwrap().unwrap();
    parse(&raw, method == "HEAD")
}

async fn get(port: u16, path: &str) -> Reply {
    send(port, "GET", path, &[], b"").await
}

const PNG: [u8; 12] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
const UPLOAD: [(&str, &str); 2] = [("Content-Type", "image/png"), ("X-Dashboard-Asset", "1")];
const ASSET_ONLY: [(&str, &str); 1] = [("X-Dashboard-Asset", "1")];

async fn upload(port: u16, headers: &[(&str, &str)], body: &[u8]) -> Reply {
    send(port, "POST", "/api/assets", headers, body).await
}

fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

#[tokio::test]
async fn uploads_serves_lists_and_deletes_assets() {
    let dir = tempfile::tempdir().unwrap();
    // The leftover of an upload a restart cut off goes at start.
    std::fs::create_dir_all(dir.path().join("data/assets")).unwrap();
    std::fs::write(dir.path().join("data/assets/.upload-old.tmp"), "x").unwrap();
    std::fs::write(dir.path().join("data/assets/keep.txt"), "x").unwrap();
    let s = start_in(dir).await;
    assert!(!s.data().join("assets/.upload-old.tmp").exists() && s.data().join("assets/keep.txt").exists());
    assert_eq!(get(s.port, "/api/assets").await.json(), json!([]));

    let mut png = PNG.to_vec();
    png.extend(b"IHDR-and-more-bytes");
    let saved = upload(s.port, &UPLOAD, &png).await;
    assert_eq!(saved.status, 200);
    let id = format!("{}.png", sha256_hex(&png));
    assert_eq!(saved.json(), json!({ "id": id, "url": format!("/api/assets/{id}"), "type": "image/png", "size": png.len() }));
    assert_eq!(saved.header("content-type"), Some("application/json; charset=utf-8"));
    assert_eq!(upload(s.port, &UPLOAD, &png).await.json()["id"], json!(id));
    assert_eq!(std::fs::read_dir(s.data().join("assets")).unwrap().count(), 2);

    let served = get(s.port, &format!("/api/assets/{id}")).await;
    assert_eq!((served.status, served.body.clone()), (200, png.clone()));
    assert_eq!(served.header("cache-control"), Some("public, max-age=31536000, immutable"));
    assert_eq!(served.header("content-type"), Some("image/png"));
    assert_eq!(served.header("x-content-type-options"), Some("nosniff"));
    assert_eq!(served.header("accept-ranges"), Some("bytes"));
    assert_eq!(served.header("content-length"), Some(png.len().to_string().as_str()));
    let listed = get(s.port, "/api/assets").await.json();
    assert_eq!(listed[0]["id"], json!(id));
    assert_eq!(
        (listed[0]["kind"].as_str(), listed[0]["type"].as_str(), listed[0]["size"].as_u64()),
        (Some("image"), Some("image/png"), Some(png.len() as u64))
    );

    let range = send(s.port, "GET", &format!("/api/assets/{id}"), &[("Range", "bytes=2-5")], b"").await;
    assert_eq!(
        (range.status, range.body.clone(), range.header("content-range").map(String::from)),
        (206, png[2..6].to_vec(), Some(format!("bytes 2-5/{}", png.len())))
    );
    let suffix = send(s.port, "GET", &format!("/api/assets/{id}"), &[("Range", "bytes=-3")], b"").await;
    assert_eq!((suffix.status, suffix.body), (206, png[png.len() - 3..].to_vec()));
    let past = send(s.port, "GET", &format!("/api/assets/{id}"), &[("Range", "bytes=999-")], b"").await;
    assert_eq!(
        (past.status, past.header("content-range").map(String::from), past.body.len()),
        (416, Some(format!("bytes */{}", png.len())), 0)
    );
    let whole = send(s.port, "GET", &format!("/api/assets/{id}"), &[("Range", "bytes=5-2")], b"").await;
    assert_eq!((whole.status, whole.body.len()), (200, png.len()));
    let head = send(s.port, "HEAD", &format!("/api/assets/{id}"), &[], b"").await;
    assert_eq!((head.status, head.header("content-length").map(String::from)), (200, Some(png.len().to_string())));

    // ?unused=1 keeps out what the config, a library item or a canvas names.
    assert_eq!(get(s.port, "/api/assets?unused=1").await.json().as_array().unwrap().len(), 1);
    std::fs::write(s.data().join("config.json"), format!("{{\"bg\":\"/api/assets/{id}\"}}")).unwrap();
    assert_eq!(get(s.port, "/api/assets?unused=1").await.json(), json!([]));
    std::fs::remove_file(s.data().join("config.json")).unwrap();
    std::fs::create_dir_all(s.data().join("library")).unwrap();
    std::fs::write(s.data().join("library/x.json"), &id).unwrap();
    assert_eq!(get(s.port, "/api/assets?unused=1").await.json(), json!([]));
    std::fs::remove_file(s.data().join("library/x.json")).unwrap();
    assert_eq!(get(s.port, "/api/assets?unused=0").await.json().as_array().unwrap().len(), 1);

    let url = format!("/api/assets/{id}");
    assert_eq!(send(s.port, "DELETE", &url, &[], b"").await.status, 403);
    assert_eq!(send(s.port, "DELETE", &url, &ASSET_ONLY, b"").await.status, 204);
    assert_eq!(send(s.port, "DELETE", &url, &ASSET_ONLY, b"").await.status, 404);
    assert_eq!(get(s.port, &url).await.status, 404);
    s.stop().await;
}

#[tokio::test]
async fn serves_svg_with_its_sandbox_and_an_empty_file_whole() {
    let s = start().await;
    let svg = br#"<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>"#;
    let saved = upload(s.port, &[("Content-Type", "image/svg+xml"), ("X-Dashboard-Asset", "1")], svg).await;
    let id = saved.json()["id"].as_str().unwrap().to_string();
    assert!(id.ends_with(".svg"));
    let served = get(s.port, &format!("/api/assets/{id}")).await;
    assert_eq!(served.header("content-security-policy"), Some("default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox"));
    assert_eq!(served.header("content-type"), Some("image/svg+xml"));
    // An empty stored file: a Range is unsatisfiable, no Range is an empty 200.
    let empty = format!("{}.png", "e".repeat(64));
    std::fs::write(s.data().join("assets").join(&empty), b"").unwrap();
    let whole = get(s.port, &format!("/api/assets/{empty}")).await;
    assert_eq!((whole.status, whole.body.len(), whole.header("content-length")), (200, 0, Some("0")));
    assert_eq!(send(s.port, "GET", &format!("/api/assets/{empty}"), &[("Range", "bytes=-1")], b"").await.status, 416);
    s.stop().await;
}

#[tokio::test]
async fn stores_an_svg_sanitised_and_a_clean_one_as_it_came() {
    let s = start().await;
    let svg_upload = [("Content-Type", "image/svg+xml"), ("X-Dashboard-Asset", "1")];
    // clean: the id is the hash of the bytes sent, so a URL to it never changes
    let clean = br##"<svg xmlns="http://www.w3.org/2000/svg"><path fill="url(#g)" d="M0 0h1v1z"/></svg>"##;
    let saved = upload(s.port, &svg_upload, clean).await;
    assert_eq!(saved.json()["id"].as_str().unwrap(), format!("{}.svg", sha256_hex(clean)));
    // a script, a handler and a link out are gone from the stored copy, whose id is its own hash
    let dirty = br#"<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><image href="https://evil.example/x.png"/><circle r="1"/></svg>"#;
    let saved = upload(s.port, &svg_upload, dirty).await;
    assert_eq!(saved.status, 200);
    let id = saved.json()["id"].as_str().unwrap().to_string();
    let stored = std::fs::read(s.data().join("assets").join(&id)).unwrap();
    assert_eq!(String::from_utf8(stored.clone()).unwrap(), r#"<svg xmlns="http://www.w3.org/2000/svg"><image/><circle r="1"/></svg>"#);
    assert_eq!((id, saved.json()["size"].as_u64()), (format!("{}.svg", sha256_hex(&stored)), Some(stored.len() as u64)));
    // one it can't read is refused and leaves nothing behind
    let unreadable = upload(s.port, &svg_upload, br#"<svg xmlns="http://www.w3.org/2000/svg"><!ENTITY x "y"><g/></svg>"#).await;
    assert_eq!(unreadable.status, 415);
    let names: Vec<String> =
        std::fs::read_dir(s.data().join("assets")).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
    assert_eq!(names.len(), 2, "{names:?}");
    s.stop().await;
}

const ICON: &str = "/api/assets/app-icon";
const ICON_HEADERS: [(&str, &str); 2] = [("Content-Type", "application/json"), ("X-Dashboard-Asset", "1")];

#[tokio::test]
async fn reads_an_app_icon_behind_its_guards() {
    let s = start().await;
    let p = s.port;
    let body = br#"{"exe":"notepad.exe"}"#;
    assert_eq!(get(p, ICON).await.status, 405);
    assert_eq!(send(p, "POST", ICON, &[("Content-Type", "application/json")], body).await.status, 403);
    assert_eq!(send(p, "POST", ICON, &[("X-Dashboard-Asset", "1"), ("Content-Type", "text/plain")], body).await.status, 415);
    // a cross-site write is refused by the request guard before the route
    assert_eq!(send(p, "POST", ICON, &[ICON_HEADERS[0], ICON_HEADERS[1], ("Origin", "http://evil.example")], body).await.status, 403);
    // a program is named by its file name only: never a path, a share or a device
    for exe in ["..\\\\notepad.exe", "C:\\\\Windows\\\\notepad.exe", "\\\\\\\\server\\\\share\\\\x.exe", "notepad", "con.txt", ""] {
        let named = send(p, "POST", ICON, &ICON_HEADERS, format!(r#"{{"exe":"{exe}"}}"#).as_bytes()).await;
        assert_eq!(named.status, 400, "{exe}");
    }
    assert_eq!(send(p, "POST", ICON, &ICON_HEADERS, b"not json").await.status, 400);
    if cfg!(windows) {
        // notepad.exe is on PATH (System32): its icon is stored as a PNG asset, then answered from the cache
        let read = send(p, "POST", ICON, &ICON_HEADERS, body).await;
        assert_eq!(read.status, 200, "{}", read.text());
        let id = read.json()["id"].as_str().unwrap().to_string();
        assert!(id.ends_with(".png"));
        let png = get(p, &format!("/api/assets/{id}")).await;
        assert_eq!((png.status, png.header("content-type")), (200, Some("image/png")));
        assert_eq!(sha256_hex(&png.body), id[..64]);
        assert_eq!(send(p, "POST", ICON, &ICON_HEADERS, br#"{"exe":"NOTEPAD.EXE"}"#).await.json()["id"].as_str(), Some(id.as_str()));
        assert_eq!(send(p, "POST", ICON, &ICON_HEADERS, br#"{"exe":"no-such-program-here.exe"}"#).await.status, 404);
    } else {
        assert_eq!(send(p, "POST", ICON, &ICON_HEADERS, body).await.status, 501);
    }
    s.stop().await;
}

#[tokio::test]
async fn refuses_uploads_the_way_node_does() {
    let s = start().await;
    let p = s.port;
    assert_eq!(upload(p, &[("Content-Type", "image/png")], &PNG).await.text(), "missing X-Dashboard-Asset header");
    assert_eq!(upload(p, &[("Content-Type", "image/png")], &PNG).await.status, 403);
    let unsupported = upload(p, &[("Content-Type", "text/html"), ("X-Dashboard-Asset", "1")], b"<html>").await;
    assert_eq!((unsupported.status, unsupported.text().starts_with("unsupported type: png, jpeg")), (415, true));
    assert_eq!(upload(p, &[("X-Dashboard-Asset", "1")], &PNG).await.status, 415);
    let mismatch = upload(p, &UPLOAD, b"GIF89a....").await;
    assert_eq!(
        (mismatch.status, mismatch.text().as_str(), mismatch.header("connection")),
        (415, "file content does not match its type", Some("close"))
    );
    let mut late = vec![0u8; 2048];
    late[..PNG.len()].copy_from_slice(&PNG);
    late.extend(b"<html>");
    assert_eq!(upload(p, &UPLOAD, &b"<html>".repeat(300)).await.status, 415);
    assert_eq!(upload(p, &UPLOAD, &late).await.status, 200);
    let empty = upload(p, &UPLOAD, b"").await;
    assert_eq!((empty.status, empty.text().as_str()), (400, "empty body"));
    // A body over the limit, announced: refused before it is read.
    let mut stream = TcpStream::connect(("127.0.0.1", p)).await.unwrap();
    let head = format!("POST /api/assets HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nContent-Type: image/svg+xml\r\nX-Dashboard-Asset: 1\r\nContent-Length: 300000\r\n\r\n");
    stream.write_all(head.as_bytes()).await.unwrap();
    let mut raw = Vec::new();
    tokio::time::timeout(Duration::from_secs(5), stream.read_to_end(&mut raw)).await.unwrap().ok();
    let big = parse(&raw, false);
    assert_eq!((big.status, big.header("connection"), big.body.len()), (413, Some("close"), 0));
    // Wrong methods and paths that are not ids.
    assert_eq!(send(p, "PUT", "/api/assets", &[], b"").await.status, 405);
    let id = format!("{}.png", "a".repeat(64));
    assert_eq!(send(p, "PUT", &format!("/api/assets/{id}"), &[], b"").await.status, 405);
    for bad in ["/api/assets/", "/api/assets/..%2fconfig.json", "/api/assets/nope.png", &format!("/api/assets/{}.PNG", "a".repeat(64))] {
        assert_eq!(get(p, bad).await.status, 404, "{bad}");
        assert_eq!(send(p, "PUT", bad, &[], b"").await.status, 404, "{bad}");
    }
    assert_eq!(send(p, "DELETE", &format!("/api/assets/{}", "../x"), &ASSET_ONLY, b"").await.status, 404);
    s.stop().await;
}

#[tokio::test]
async fn answers_429_while_two_uploads_are_running() {
    let s = start().await;
    let p = s.port;
    let mut open = Vec::new();
    for _ in 0..2 {
        let mut stream = TcpStream::connect(("127.0.0.1", p)).await.unwrap();
        let head = format!("POST /api/assets HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nContent-Type: image/png\r\nX-Dashboard-Asset: 1\r\nContent-Length: 100\r\n\r\n");
        stream.write_all(head.as_bytes()).await.unwrap();
        stream.write_all(&PNG).await.unwrap();
        open.push(stream);
    }
    tokio::time::sleep(Duration::from_millis(300)).await;
    let busy = upload(p, &UPLOAD, &PNG).await;
    assert_eq!((busy.status, busy.text().as_str(), busy.header("connection")), (429, "too many uploads in progress", Some("close")));
    drop(open);
    tokio::time::sleep(Duration::from_millis(300)).await;
    // The aborted uploads left no file and gave their slots back.
    assert_eq!(upload(p, &UPLOAD, &PNG).await.status, 200);
    let names: Vec<String> =
        std::fs::read_dir(s.data().join("assets")).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
    assert_eq!(names.len(), 1, "{names:?}");
    s.stop().await;
}

const CANVAS_WRITE: [(&str, &str); 2] = [("Content-Type", "application/json"), ("X-Dashboard-Canvas", "1")];

fn canvas(name: &str) -> String {
    json!({ "format": "infopanel-canvas", "version": 1, "source": { "name": name }, "items": [] }).to_string()
}

#[tokio::test]
async fn stores_canvases_by_content_and_checks_the_refs_of_a_config() {
    let s = start().await;
    let p = s.port;
    let text = canvas("ARCv2");
    let saved = send(p, "POST", "/api/canvases", &CANVAS_WRITE, text.as_bytes()).await;
    assert_eq!(saved.status, 200);
    let id = saved.json()["id"].as_str().unwrap().to_string();
    assert!(id.starts_with("cnv_") && id.len() == 36);
    assert_eq!(send(p, "POST", "/api/canvases", &CANVAS_WRITE, text.as_bytes()).await.json()["id"], json!(id));
    let read = get(p, &format!("/api/canvases/{id}")).await;
    assert_eq!((read.status, read.text(), read.header("content-type")), (200, text.clone(), Some("application/json; charset=utf-8")));
    assert_eq!(std::fs::read_to_string(s.data().join(format!("canvases/{id}.json"))).unwrap(), text);

    assert_eq!(
        send(p, "POST", "/api/canvases", &[("Content-Type", "application/json")], text.as_bytes()).await.text(),
        "missing X-Dashboard-Canvas header"
    );
    assert_eq!(send(p, "POST", "/api/canvases", &[("X-Dashboard-Canvas", "1")], text.as_bytes()).await.status, 415);
    assert_eq!(send(p, "POST", "/api/canvases", &CANVAS_WRITE, b"{}").await.text(), "expected a canvas (format \"infopanel-canvas\")");
    assert_eq!(send(p, "POST", "/api/canvases", &CANVAS_WRITE, b"{nope").await.text(), "expected JSON");
    let huge = vec![b' '; 8 * 1024 * 1024 + 1];
    let too_big = send(p, "POST", "/api/canvases", &CANVAS_WRITE, &huge).await;
    assert_eq!((too_big.status, too_big.header("connection")), (413, Some("close")));
    assert_eq!(get(p, "/api/canvases").await.status, 405);
    assert_eq!(send(p, "PUT", &format!("/api/canvases/{id}"), &CANVAS_WRITE, b"").await.status, 405);
    assert_eq!(send(p, "DELETE", &format!("/api/canvases/{id}"), &CANVAS_WRITE, b"").await.status, 405);
    for bad in ["/api/canvases/", "/api/canvases/..%2fconfig", "/api/canvases/cnv_00000000000000000000000000000000"] {
        assert_eq!(get(p, bad).await.status, 404, "{bad}");
    }
    assert_eq!(send(p, "PUT", "/api/canvases/nope", &[], b"").await.status, 404);

    let config = |r: &str| json!({ "version": 1, "profiles": [{ "pages": [{ "placements": [{ "canvasRef": r }] }] }] }).to_string();
    let headers = [("Content-Type", "application/json"), ("X-Dashboard-Config", "1")];
    let missing = format!("cnv_{}", "0".repeat(32));
    let refused = send(p, "POST", "/api/config", &headers, config(&missing).as_bytes()).await;
    assert_eq!((refused.status, refused.text()), (422, format!("canvas files missing from the store: {missing}")));
    assert_eq!(send(p, "POST", "/api/config", &headers, config(&id).as_bytes()).await.status, 200);
    s.stop().await;
}

const LIBRARY_WRITE: [(&str, &str); 2] = [("Content-Type", "application/json"), ("X-Dashboard-Library", "1")];

#[tokio::test]
async fn keeps_the_library_with_its_guards_and_statuses() {
    let s = start().await;
    let p = s.port;
    assert_eq!(get(p, "/api/library").await.json(), json!([]));
    let made =
        send(p, "POST", "/api/library", &LIBRARY_WRITE, br#"{"kind":"gauge","name":"  Arc ","data":{"shape":"arc"},"junk":1}"#).await;
    assert_eq!(made.status, 201);
    let item = made.json();
    let id = item["id"].as_str().unwrap().to_string();
    assert_eq!(item["name"], json!("Arc"));
    assert_eq!(
        item.as_object().unwrap().keys().collect::<Vec<_>>(),
        ["id", "kind", "name", "createdAt", "updatedAt", "files", "meta", "copies", "data"]
    );
    assert_eq!(std::fs::read_to_string(s.data().join(format!("library/{id}.json"))).unwrap(), serde_json::to_string(&item).unwrap());
    assert_eq!(get(p, "/api/library").await.json(), json!([item]));
    assert_eq!(get(p, &format!("/api/library/{id}")).await.json(), item);

    let updated = send(p, "PUT", &format!("/api/library/{id}"), &LIBRARY_WRITE, br#"{"name":"Arc 2"}"#).await;
    assert_eq!(
        (updated.status, updated.json()["name"].clone(), updated.json()["createdAt"].clone()),
        (200, json!("Arc 2"), item["createdAt"].clone())
    );
    assert_eq!(send(p, "PUT", &format!("/api/library/{id}"), &LIBRARY_WRITE, br#"{"kind":"image"}"#).await.text(), "kind cannot change");
    assert_eq!(send(p, "PUT", "/api/library/lib_missing0000", &LIBRARY_WRITE, br#"{"name":""}"#).await.status, 404);
    assert_eq!(send(p, "POST", "/api/library", &LIBRARY_WRITE, br#"{"kind":"nope","name":"x"}"#).await.status, 400);
    assert_eq!(send(p, "POST", "/api/library", &LIBRARY_WRITE, b"nope").await.text(), "expected a JSON body under 8 MB");
    assert_eq!(send(p, "POST", "/api/library", &LIBRARY_WRITE, b"null").await.text(), "expected an object");
    let huge = vec![b' '; 8 * 1024 * 1024 + 1025];
    assert_eq!(send(p, "POST", "/api/library", &LIBRARY_WRITE, &huge).await.text(), "expected a JSON body under 8 MB");

    assert_eq!(
        send(p, "POST", "/api/library", &[("Content-Type", "application/json")], b"{}").await.text(),
        "missing X-Dashboard-Library header"
    );
    assert_eq!(send(p, "POST", "/api/library", &[("X-Dashboard-Library", "1")], b"{}").await.status, 415);
    assert_eq!(send(p, "PATCH", "/api/library", &[], b"").await.status, 405);
    assert_eq!(send(p, "PATCH", &format!("/api/library/{id}"), &[], b"").await.status, 405);
    assert_eq!(get(p, "/api/library/nope").await.status, 404);
    assert_eq!(get(p, "/api/library/lib_missing0000").await.status, 404);
    assert_eq!(send(p, "DELETE", &format!("/api/library/{id}"), &[], b"").await.status, 403);
    assert_eq!(send(p, "DELETE", &format!("/api/library/{id}"), &[("X-Dashboard-Library", "1")], b"").await.status, 204);
    assert_eq!(send(p, "DELETE", &format!("/api/library/{id}"), &[("X-Dashboard-Library", "1")], b"").await.status, 404);
    s.stop().await;
}

const G1: &str = "70538526-f13f-4074-bb42-f6892d6e42d4";

#[tokio::test]
async fn serves_the_installed_infopanel_profiles_read_only() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("infopanel");
    std::fs::create_dir_all(root.join("profiles")).unwrap();
    std::fs::create_dir_all(root.join(format!("assets/{G1}"))).unwrap();
    std::fs::write(
        root.join("profiles.xml"),
        format!("<ArrayOfProfile><Profile><Guid>{G1}</Guid><Name>A &amp; B</Name></Profile></ArrayOfProfile>"),
    )
    .unwrap();
    std::fs::write(root.join(format!("profiles/{G1}.xml")), "<ArrayOfDisplayItem/>").unwrap();
    std::fs::write(root.join(format!("assets/{G1}/logo.png")), [1u8, 2, 3]).unwrap();
    std::fs::write(root.join(format!("assets/{G1}/a b.png")), "x").unwrap();
    let s = start_in(dir).await;
    let p = s.port;
    let listed = get(p, "/api/infopanel/installed").await;
    assert_eq!(listed.json(), json!([{ "guid": G1, "name": "A & B", "bytes": 21, "assets": ["a b.png", "logo.png"] }]));
    let base = format!("/api/infopanel/installed/{G1}");
    let profile = get(p, &format!("{base}/Profile.xml")).await;
    assert_eq!(profile.text(), format!("<Profile><Guid>{G1}</Guid><Name>A &amp; B</Name></Profile>"));
    assert_eq!(
        (profile.header("content-type"), profile.header("cache-control"), profile.header("x-content-type-options")),
        (Some("application/xml; charset=utf-8"), Some("no-store"), Some("nosniff"))
    );
    assert_eq!(get(p, &format!("{base}/DisplayItems.xml")).await.text(), "<ArrayOfDisplayItem/>");
    let asset = get(p, &format!("{base}/assets/logo.png")).await;
    assert_eq!((asset.body.clone(), asset.header("content-type")), (vec![1, 2, 3], Some("application/octet-stream")));
    assert_eq!(get(p, &format!("{base}/assets/a%20b.png")).await.text(), "x");
    for bad in [
        "/api/infopanel/installed/",
        base.as_str(),
        &format!("{base}/"),
        &format!("{base}/assets"),
        &format!("{base}/assets/gone.png"),
        &format!("{base}/assets/..%2fx"),
        &format!("{base}/assets/%ff"),
        &format!("{base}/assets/%"),
        &format!("{base}/assets/.."),
        &format!("{base}/Other.xml"),
        "/api/infopanel/installed/nope/Profile.xml",
        &format!("{base}/profile.xml"),
    ] {
        assert_eq!(get(p, bad).await.status, 404, "{bad}");
    }
    for method in ["POST", "PUT", "DELETE", "HEAD"] {
        assert_eq!(send(p, method, "/api/infopanel/installed", &[], b"").await.status, 405, "{method}");
    }
    s.stop().await;

    // No profiles.xml at all: an empty list.
    let s = start().await;
    assert_eq!(get(s.port, "/api/infopanel/installed").await.json(), json!([]));
    s.stop().await;
}

/// The unused list is what a clean up offers to delete, so an image only a migration backup shows is not on it, and there is
/// no list while a file that could name one cannot be read.
#[tokio::test]
async fn an_asset_only_a_migration_backup_names_is_not_unused() {
    let s = start().await;
    let saved =
        upload(s.port, &[("Content-Type", "image/svg+xml"), ("X-Dashboard-Asset", "1")], br#"<svg xmlns="http://www.w3.org/2000/svg"/>"#)
            .await;
    let id = saved.json()["id"].as_str().unwrap().to_string();
    let unused = async || get(s.port, "/api/assets?unused=1").await.json().as_array().unwrap().len();
    let (live, backup) = (s.data().join("config.json"), s.data().join("config.backup-before-v21.json"));
    let naming = format!("{{\"bg\":\"/api/assets/{id}\"}}");
    std::fs::write(&live, &naming).unwrap();
    assert_eq!(unused().await, 0, "the saved config names it");
    std::fs::write(&live, "{}").unwrap();
    std::fs::write(&backup, &naming).unwrap();
    assert_eq!(unused().await, 0, "only the backup names it");
    std::fs::write(&live, &naming).unwrap();
    assert_eq!(unused().await, 0, "the backup was restored");
    std::fs::write(&live, "{}").unwrap();
    std::fs::remove_file(&backup).unwrap();
    assert_eq!(unused().await, 1, "nothing names it");
    // Each kind of file that can name an asset, in a state that cannot be read.
    let folder = s.data().join("library");
    std::fs::create_dir_all(&folder).unwrap();
    for unreadable in [backup, folder.join("x.json")] {
        std::fs::create_dir(&unreadable).unwrap();
        assert_eq!(get(s.port, "/api/assets?unused=1").await.status, 503, "{} cannot be read", unreadable.display());
        std::fs::remove_dir(&unreadable).unwrap();
    }
    // A folder that cannot be listed (here a file in its place) is not an empty one.
    std::fs::remove_dir(&folder).unwrap();
    std::fs::write(&folder, "").unwrap();
    assert_eq!(get(s.port, "/api/assets?unused=1").await.status, 503, "the library folder cannot be read");
    std::fs::remove_file(&folder).unwrap();
    assert_eq!(unused().await, 1);
    s.stop().await;
}

const CLEAN_UP: &str = "/api/assets/clean-up";

async fn clean_up(port: u16, ids: &[&str]) -> Reply {
    send(port, "POST", CLEAN_UP, &ASSET_ONLY, json!({ "ids": ids }).to_string().as_bytes()).await
}

/// A clean up deletes a file only if nothing names it at that moment, whatever its list said when it was read. A delete
/// is meant for the file it names.
#[tokio::test]
async fn a_clean_up_keeps_a_file_that_came_into_use() {
    let s = start().await;
    let store = async |name: &str| {
        let svg = format!(r#"<svg xmlns="http://www.w3.org/2000/svg" id="{name}"/>"#);
        let saved = upload(s.port, &[("Content-Type", "image/svg+xml"), ("X-Dashboard-Asset", "1")], svg.as_bytes()).await;
        saved.json()["id"].as_str().unwrap().to_string()
    };
    let id = store("kept").await;
    let url = format!("/api/assets/{id}");
    assert_eq!(get(s.port, "/api/assets?unused=1").await.json().as_array().unwrap().len(), 1, "the list says unused");
    let naming = format!("{{\"bg\":\"{url}\"}}");
    std::fs::create_dir_all(s.data().join("library")).unwrap();
    for (n, file) in ["config.json", "config.backup-before-v21.json", "library/x.json"].iter().enumerate() {
        let file = s.data().join(file);
        std::fs::write(&file, &naming).unwrap();
        let orphan = store(&format!("orphan{n}")).await;
        let done = clean_up(s.port, &[&id, &orphan]).await;
        assert_eq!((done.status, done.json()), (200, json!({ "deleted": [orphan], "used": [id], "failed": [] })), "{}", file.display());
        assert_eq!(get(s.port, &url).await.status, 200);
        std::fs::remove_file(&file).unwrap();
    }
    // What names it cannot be known: kept, and said.
    let unreadable = s.data().join("config.backup-before-v21.json");
    std::fs::create_dir(&unreadable).unwrap();
    assert_eq!(clean_up(s.port, &[&id]).await.status, 503);
    assert_eq!(get(s.port, &url).await.status, 200);
    std::fs::remove_dir(&unreadable).unwrap();
    // Guarded like any delete, and only for ids.
    let body = json!({ "ids": [id] }).to_string();
    assert_eq!(send(s.port, "POST", CLEAN_UP, &[], body.as_bytes()).await.status, 403);
    assert_eq!(send(s.port, "GET", CLEAN_UP, &[], b"").await.status, 405);
    for bad in ["", "{}", r#"{"ids":[1]}"#, r#"{"ids":["../config.json"]}"#] {
        assert_eq!(send(s.port, "POST", CLEAN_UP, &ASSET_ONLY, bad.as_bytes()).await.status, 400, "{bad}");
    }
    assert_eq!(clean_up(s.port, &[&id]).await.json()["deleted"], json!([id]));
    assert_eq!(clean_up(s.port, &[&id]).await.json(), json!({ "deleted": [], "used": [], "failed": [] }), "already gone");
    s.stop().await;
}

/// `item`: what would be unused without that library item, so a file something else uses is known before the item goes.
#[tokio::test]
async fn the_unused_list_can_leave_one_library_item_out() {
    let s = start().await;
    let id = upload(s.port, &UPLOAD, &PNG).await.json()["id"].as_str().unwrap().to_string();
    let item = json!({ "kind": "image", "name": "a", "files": [id] }).to_string();
    let made = async || {
        let made = send(s.port, "POST", "/api/library", &LIBRARY_WRITE, item.as_bytes()).await.json();
        made["id"].as_str().unwrap().to_string()
    };
    let first = made().await;
    let unused = async |query: String| get(s.port, &format!("/api/assets?unused=1{query}")).await.json().as_array().unwrap().len();
    assert_eq!(unused(String::new()).await, 0);
    assert_eq!(unused(format!("&item={first}")).await, 1);
    made().await;
    assert_eq!(unused(format!("&item={first}")).await, 0, "a second item holds it");
    s.stop().await;
}

/// `current`: a file only a backup or an older version of a canvas names can go when someone asks for that; one a screen, a
/// canvas on it or a library item names by now never does.
#[tokio::test]
async fn a_clean_up_of_what_is_not_current_keeps_what_a_screen_shows() {
    let s = start().await;
    let id = upload(s.port, &UPLOAD, &PNG).await.json()["id"].as_str().unwrap().to_string();
    let current =
        async || send(s.port, "POST", CLEAN_UP, &ASSET_ONLY, json!({ "ids": [id], "current": true }).to_string().as_bytes()).await;
    let listed = async |query: &str| get(s.port, &format!("/api/assets?unused=1{query}")).await.json().as_array().unwrap().len();
    let canvas = format!("cnv_{}", "a".repeat(32));
    std::fs::create_dir_all(s.data().join("canvases")).unwrap();
    std::fs::create_dir_all(s.data().join("library")).unwrap();
    std::fs::write(s.data().join(format!("canvases/{canvas}.json")), &id).unwrap();
    std::fs::write(s.data().join("config.backup-before-v21.json"), &id).unwrap();
    let (config, item) = (s.data().join("config.json"), s.data().join("library/x.json"));
    for (file, text) in [
        (&config, format!("{{\"profiles\":[{{\"bg\":\"/api/assets/{id}\"}}]}}")),
        (&config, format!("{{\"profiles\":[{{\"canvasRef\":\"{canvas}\"}}]}}")),
        (&item, id.clone()),
    ] {
        std::fs::write(file, text).unwrap();
        assert_eq!(listed("&current=1").await, 0, "{}", file.display());
        assert_eq!(current().await.json()["used"], json!([id]), "{}", file.display());
        std::fs::remove_file(file).unwrap();
    }
    // A config that is not one: what its screens show is unknown.
    std::fs::write(&config, "{").unwrap();
    assert_eq!(current().await.status, 503);
    std::fs::write(&config, "{\"profiles\":[]}").unwrap();
    assert_eq!((listed("").await, listed("&current=1").await), (0, 1));
    assert_eq!(clean_up(s.port, &[&id]).await.json()["used"], json!([id]), "not asked for: kept");
    assert_eq!(current().await.json()["deleted"], json!([id]));
    s.stop().await;
}

/// A library item or a canvas saved while a clean up looks for what is used waits for it: it is stored and keeps its file, or
/// the file went first and the item is refused (a canvas is when a screen first shows it). The big canvases make that look long enough to save in the middle of it.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_save_during_a_clean_up_never_loses_its_file() {
    let s = start().await;
    let canvases = s.data().join("canvases");
    std::fs::create_dir_all(&canvases).unwrap();
    for n in 0..24 {
        std::fs::write(canvases.join(format!("cnv_{n:032x}.json")), "x".repeat(1024 * 1024)).unwrap();
    }
    let port = s.port;
    let held = send(port, "POST", "/api/library", &LIBRARY_WRITE, br#"{"kind":"gauge","name":"g"}"#).await.json();
    let item = format!("/api/library/{}", held["id"].as_str().unwrap());
    for n in 0..12u8 {
        let mut png = PNG.to_vec();
        png.push(n);
        let id = upload(port, &UPLOAD, &png).await.json()["id"].as_str().unwrap().to_string();
        let cleaning = tokio::spawn({
            let id = id.clone();
            async move { clean_up(port, &[&id]).await }
        });
        tokio::time::sleep(Duration::from_millis(5 + 10 * u64::from(n / 3))).await;
        let (method, path, headers, body) = if n % 3 == 0 {
            ("POST", "/api/library", LIBRARY_WRITE, json!({ "kind": "image", "name": "a", "files": [id] }))
        } else if n % 3 == 1 {
            ("PUT", item.as_str(), LIBRARY_WRITE, json!({ "files": [id] }))
        } else {
            let canvas = json!({ "format": "infopanel-canvas", "version": 1, "items": [], "assets": [{ "hash": id[..64] }] });
            ("POST", "/api/canvases", [("Content-Type", "application/json"), ("X-Dashboard-Canvas", "1")], canvas)
        };
        let saved = send(port, method, path, &headers, body.to_string().as_bytes()).await;
        let there = get(port, &format!("/api/assets/{id}")).await.status == 200;
        let stored = there || path == "/api/canvases";
        assert_eq!(saved.status < 300, stored, "round {n}: {method} {path} answered {} and the file is there: {there}", saved.status);
        assert!(stored || saved.status == 422, "{}", saved.status);
        let done = cleaning.await.unwrap();
        assert_eq!(done.status, 200);
        assert_eq!(
            get(port, &format!("/api/assets/{id}")).await.status == 200,
            there,
            "round {n}: deleted after {method} {path} had stored its use"
        );
    }
    s.stop().await;
}

const CONFIG_WRITE: [(&str, &str); 2] = [("Content-Type", "application/json"), ("X-Dashboard-Config", "1")];

async fn save_config(port: u16, config: &Value) -> Reply {
    send(port, "POST", "/api/config", &CONFIG_WRITE, config.to_string().as_bytes()).await
}

async fn save_item(port: u16, method: &str, path: &str, item: &Value) -> Reply {
    send(port, method, path, &LIBRARY_WRITE, item.to_string().as_bytes()).await
}

/// A PNG of its own per `mark`: its id.
async fn png(port: u16, mark: u8) -> String {
    let mut bytes = PNG.to_vec();
    bytes.push(mark);
    upload(port, &UPLOAD, &bytes).await.json()["id"].as_str().unwrap().to_string()
}

fn screen(id: &str) -> Value {
    json!({ "version": 1, "profiles": [{ "id": "p", "background": { "src": format!("/api/assets/{id}") } }] })
}

/// The other order of the same race: the clean up goes first, and the edit that picked the file before is saved after. Saving
/// it as it is would leave a screen, a library item or a canvas without its file, so nothing is written and the answer names it.
#[tokio::test]
async fn a_save_that_brings_in_a_file_deleted_since_is_refused() {
    let s = start().await;
    let p = s.port;
    let id = png(p, 1).await;
    let hash = &id[..64];
    let empty = json!({ "version": 1, "profiles": [] });
    assert_eq!(save_config(p, &empty).await.status, 200);
    // Stored while the image was there, and not on a screen yet.
    let canvas = json!({ "format": "infopanel-canvas", "version": 1, "items": [], "assets": [{ "hash": hash, "type": "png" }] });
    let item = save_item(p, "POST", "/api/library", &json!({ "kind": "gauge", "name": "g" })).await.json();
    assert_eq!(clean_up(p, &[&id]).await.json()["deleted"], json!([id]));

    let refused = save_config(p, &screen(&id)).await;
    assert_eq!((refused.status, &refused.json()["missing"]), (422, &json!([hash])));
    assert_eq!(get(p, "/api/config").await.json(), empty, "nothing was written");

    let stored = send(p, "POST", "/api/canvases", &CANVAS_WRITE, canvas.to_string().as_bytes()).await.json();
    let placed = json!({ "version": 1, "profiles": [{ "id": "p", "canvasRef": stored["id"] }] });
    let refused = save_config(p, &placed).await;
    assert_eq!((refused.status, &refused.json()["missing"]), (422, &json!([hash])), "the config names only the canvas");

    let refused = save_item(p, "POST", "/api/library", &json!({ "kind": "image", "name": "a", "files": [id] })).await;
    assert_eq!(refused.status, 422);
    let path = format!("/api/library/{}", item["id"].as_str().unwrap());
    assert_eq!(save_item(p, "PUT", &path, &json!({ "files": [id] })).await.status, 422);
    assert_eq!(get(p, &path).await.json(), item, "nor is the item changed");

    // Sending the same file again brings it back, for all of them.
    assert_eq!(png(p, 1).await, id);
    assert_eq!(save_config(p, &screen(&id)).await.status, 200);
    assert_eq!(save_item(p, "PUT", &path, &json!({ "files": [id] })).await.status, 200);
    assert_eq!(clean_up(p, &[&id]).await.json()["used"], json!([id]), "and then the clean up keeps it");
    s.stop().await;
}

/// "Delete anyway" goes past a canvas no screen shows, so a screen that shows that canvas afterwards lacks the image too.
#[tokio::test]
async fn a_canvas_stored_before_its_image_was_deleted_is_checked_when_a_screen_shows_it() {
    let s = start().await;
    let p = s.port;
    let id = png(p, 1).await;
    assert_eq!(save_config(p, &json!({ "version": 1, "profiles": [] })).await.status, 200);
    let canvas = json!({ "format": "infopanel-canvas", "version": 1, "items": [], "assets": [{ "hash": id[..64], "type": "png" }] });
    let stored = send(p, "POST", "/api/canvases", &CANVAS_WRITE, canvas.to_string().as_bytes()).await.json();
    let gone = send(p, "POST", CLEAN_UP, &ASSET_ONLY, json!({ "ids": [id], "current": true }).to_string().as_bytes()).await;
    assert_eq!(gone.json()["deleted"], json!([id]));
    let placed = json!({ "version": 1, "profiles": [{ "id": "p", "canvasRef": stored["id"] }] });
    assert_eq!(save_config(p, &placed).await.status, 422);
    s.stop().await;
}

/// Only a file this server deleted, and only where the saved copy does not name it yet: what was broken before stays editable.
#[tokio::test]
async fn files_missing_from_before_never_stop_a_save() {
    let s = start().await;
    let p = s.port;
    let id = png(p, 1).await;
    let hash = &id[..64];
    let canvas = |name: &str| json!({ "format": "infopanel-canvas", "version": 1, "name": name, "items": [], "assets": [{ "hash": hash, "type": "png" }] });
    let store = async |name: &str| {
        let saved = send(p, "POST", "/api/canvases", &CANVAS_WRITE, canvas(name).to_string().as_bytes()).await;
        saved.json()["id"].as_str().unwrap().to_string()
    };
    let one = store("one").await;
    let mut config = screen(&id);
    config["profiles"][0]["canvasRef"] = json!(one);
    assert_eq!(save_config(p, &config).await.status, 200);
    let item = save_item(p, "POST", "/api/library", &json!({ "kind": "image", "name": "a", "files": [id] })).await.json();
    // Deleted on purpose, used as it is.
    assert_eq!(send(p, "DELETE", &format!("/api/assets/{id}"), &ASSET_ONLY, b"").await.status, 204);

    // A screen that shows it can be edited and copied, and its canvas too (each edit of one is a new file).
    config["profiles"][0]["name"] = json!("Renamed");
    assert_eq!(save_config(p, &config).await.status, 200);
    let mut copy = config["profiles"][0].clone();
    copy["id"] = json!("p2");
    copy["canvasRef"] = json!(store("two").await);
    config["profiles"].as_array_mut().unwrap().push(copy);
    assert_eq!(save_config(p, &config).await.status, 200);
    // So can the library item: renamed, duplicated, kept as a backup before a format update.
    let path = format!("/api/library/{}", item["id"].as_str().unwrap());
    assert_eq!(save_item(p, "PUT", &path, &json!({ "name": "b" })).await.status, 200);
    assert_eq!(save_item(p, "POST", "/api/library", &json!({ "kind": "image", "name": "b copy", "files": [id] })).await.status, 201);
    // A file this server never had (an import whose upload failed, a config from another computer).
    let never = format!("{}.png", "e".repeat(64));
    config["profiles"][0]["background"] = json!({ "src": format!("/api/assets/{never}") });
    assert_eq!(save_config(p, &config).await.status, 200);
    assert_eq!(save_item(p, "POST", "/api/library", &json!({ "kind": "image", "name": "n", "files": [never] })).await.status, 201);
    s.stop().await;
}

/// The way on without the file: the save names the refusal it read. It stands for those files alone, also after a restart.
#[tokio::test]
async fn a_refused_save_goes_through_when_it_accepts_exactly_the_files_it_was_told_of() {
    let s = start().await;
    let p = s.port;
    let (one, two) = (png(p, 1).await, png(p, 2).await);
    assert_eq!(save_config(p, &json!({ "version": 1, "profiles": [] })).await.status, 200);
    clean_up(p, &[&one]).await;
    let accepting = async |port: u16, config: &Value, token: &str| {
        let headers = [CONFIG_WRITE[0], CONFIG_WRITE[1], ("X-Accept-Missing", token)];
        send(port, "POST", "/api/config", &headers, config.to_string().as_bytes()).await
    };
    let token = save_config(p, &screen(&one)).await.json()["accept"].as_str().unwrap().to_string();
    // Another file goes before the answer is used: the save is asked about again.
    clean_up(p, &[&two]).await;
    let mut both = screen(&one);
    both["profiles"].as_array_mut().unwrap().push(json!({ "id": "q", "background": { "src": format!("/api/assets/{two}") } }));
    let again = accepting(p, &both, &token).await;
    assert_eq!(again.status, 422);
    assert_eq!(again.json()["missing"].as_array().unwrap().len(), 2);

    let Server { port: _, dir, stop, done } = s;
    stop.unwrap().send(()).unwrap();
    done.await.unwrap();
    let s = start_in(dir).await;
    assert_eq!(save_config(s.port, &screen(&one)).await.status, 422, "known to be deleted after a restart");
    assert_eq!(accepting(s.port, &screen(&one), &token).await.status, 200);
    assert_eq!(save_config(s.port, &screen(&one)).await.status, 200, "and from then on it was missing before");
    s.stop().await;
}

/// A library item has the same way on: work that is on no screen (a gauge open in the editor) can be saved without the file.
#[tokio::test]
async fn a_refused_library_save_goes_through_when_it_accepts_the_files_it_was_told_of() {
    let s = start().await;
    let p = s.port;
    let id = png(p, 1).await;
    clean_up(p, &[&id]).await;
    let item = json!({ "kind": "image", "name": "a", "files": [id] });
    let token = save_item(p, "POST", "/api/library", &item).await.json()["accept"].as_str().unwrap().to_string();
    let with = [LIBRARY_WRITE[0], LIBRARY_WRITE[1], ("X-Accept-Missing", token.as_str())];
    assert_eq!(send(p, "POST", "/api/library", &with, item.to_string().as_bytes()).await.status, 201);
    assert_eq!(save_item(p, "PUT", "/api/library/lib_missing0000", &json!({ "files": [id] })).await.status, 404);
    s.stop().await;
}

/// Undo can bring back a widget whose file went after it was taken off, and a broken library item can be placed: the saved
/// screens do not name the file then, so it is asked about, and the answer is taken.
#[tokio::test]
async fn bringing_back_a_file_the_saved_screens_no_longer_name_is_asked_about() {
    let s = start().await;
    let p = s.port;
    let id = png(p, 1).await;
    assert_eq!(save_config(p, &screen(&id)).await.status, 200);
    assert_eq!(save_item(p, "POST", "/api/library", &json!({ "kind": "image", "name": "a", "files": [id] })).await.status, 201);
    assert_eq!(send(p, "DELETE", &format!("/api/assets/{id}"), &ASSET_ONLY, b"").await.status, 204);
    assert_eq!(save_config(p, &json!({ "version": 1, "profiles": [] })).await.status, 200);
    let asked = save_config(p, &screen(&id)).await;
    assert_eq!(asked.status, 422);
    let token = asked.json()["accept"].as_str().unwrap().to_string();
    let with = [CONFIG_WRITE[0], CONFIG_WRITE[1], ("X-Accept-Missing", token.as_str())];
    assert_eq!(send(p, "POST", "/api/config", &with, screen(&id).to_string().as_bytes()).await.status, 200);
    s.stop().await;
}

/// Puts a plain file where the folder `dir` is, so it can't be listed; gives the folder back by the path it was moved to.
fn unlistable(dir: &Path) -> PathBuf {
    let aside = dir.with_extension("aside");
    std::fs::rename(dir, &aside).unwrap();
    std::fs::write(dir, "").unwrap();
    aside
}

/// The other way round of `unlistable`.
fn listable(dir: &Path, aside: &Path) {
    std::fs::remove_file(dir).unwrap();
    std::fs::rename(aside, dir).unwrap();
}

/// The config `config`, saved in spite of the refusal `token` names.
async fn save_anyway(port: u16, config: &Value, token: &Value) -> Reply {
    let headers = [CONFIG_WRITE[0], CONFIG_WRITE[1], ("X-Accept-Missing", token.as_str().unwrap())];
    send(port, "POST", "/api/config", &headers, config.to_string().as_bytes()).await
}

/// While the notes can't be read, what a save brings in and the store doesn't have may have been deleted: the save is asked about, in
/// words that don't say it was. Everything else saves.
#[tokio::test]
async fn a_save_is_asked_about_when_the_deleted_files_cannot_be_checked() {
    let s = start().await;
    let p = s.port;
    let (gone, there) = (png(p, 1).await, png(p, 2).await);
    let empty = json!({ "version": 1, "profiles": [] });
    assert_eq!(save_config(p, &empty).await.status, 200);
    assert_eq!(clean_up(p, &[&gone]).await.json()["deleted"], json!([gone]));
    let notes = s.data().join("deleted-assets");
    let aside = unlistable(&notes);

    let asked = save_config(p, &screen(&gone)).await;
    assert_eq!(asked.status, 422);
    let asked = asked.json();
    assert_eq!((&asked["missing"], &asked["unchecked"]), (&json!([gone[..64]]), &json!(true)));
    assert_eq!(asked["error"], "the server can't check right now whether a file it uses was deleted");
    assert_eq!(get(p, "/api/config").await.json(), empty, "nothing was written");
    let item = json!({ "kind": "image", "name": "a", "files": [gone] });
    let refused = save_item(p, "POST", "/api/library", &item).await;
    assert_eq!((refused.status, &refused.json()["unchecked"]), (422, &json!(true)));

    assert_eq!(save_config(p, &screen(&there)).await.status, 200, "a file the store has was not deleted");
    assert_eq!(save_item(p, "POST", "/api/library", &json!({ "kind": "gauge", "name": "g" })).await.status, 201, "nothing is brought in");

    // The same question after a restart, and the same way on.
    let dir = s.stop_keeping().await;
    let s = start_in(dir).await;
    let p = s.port;
    assert_eq!(save_config(p, &screen(&gone)).await.json(), asked);
    // Read again, the note says it was deleted: having been told "can't check" is no answer to that.
    listable(&notes, &aside);
    let told = save_anyway(p, &screen(&gone), &asked["accept"]).await;
    assert_eq!(told.status, 422);
    assert_eq!((&told.json()["missing"], told.json().get("unchecked")), (&json!([gone[..64]]), None));
    let aside = unlistable(&notes);
    assert_eq!(save_anyway(p, &screen(&gone), &asked["accept"]).await.status, 200);
    assert_eq!(save_config(p, &screen(&gone)).await.status, 200, "from then on it is no news");
    listable(&notes, &aside);
    assert_eq!(save_config(p, &screen(&gone)).await.status, 200);
    s.stop().await;
}

/// A note is there and the stored files can't be listed: the file may have been sent again since.
#[tokio::test]
async fn a_save_is_asked_about_when_the_stored_files_cannot_be_listed() {
    let s = start().await;
    let p = s.port;
    let id = png(p, 1).await;
    assert_eq!(save_config(p, &json!({ "version": 1, "profiles": [] })).await.status, 200);
    clean_up(p, &[&id]).await;
    let files = s.data().join("assets");
    let aside = unlistable(&files);
    let asked = save_config(p, &screen(&id)).await;
    assert_eq!((asked.status, &asked.json()["unchecked"]), (422, &json!(true)));
    // No note names this one, so it was not deleted here, whatever the folder holds.
    assert_eq!(save_config(p, &screen(&format!("{}.png", "e".repeat(64)))).await.status, 200);
    listable(&files, &aside);
    let told = save_config(p, &screen(&id)).await;
    assert_eq!((told.status, told.json().get("unchecked")), (422, None));
    s.stop().await;
}

/// No notes folder is a server that deleted nothing, and one note that can't be opened is there all the same.
#[tokio::test]
async fn a_missing_notes_folder_names_nothing_and_a_note_nobody_can_open_still_counts() {
    let s = start().await;
    let p = s.port;
    let id = png(p, 1).await;
    assert_eq!(save_config(p, &json!({ "version": 1, "profiles": [] })).await.status, 200);
    clean_up(p, &[&id]).await;
    let notes = s.data().join("deleted-assets");
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        let held = std::fs::OpenOptions::new().read(true).share_mode(0).open(notes.join(&id[..64])).unwrap();
        let told = save_config(p, &screen(&id)).await;
        assert_eq!((told.status, told.json().get("unchecked")), (422, None));
        drop(held);
    }
    std::fs::remove_dir_all(&notes).unwrap();
    assert_eq!(save_config(p, &screen(&id)).await.status, 200);
    s.stop().await;
}

/// One window deletes the file, another brings it in: that one is told, saves anyway, and the first is behind, not told of the file.
#[tokio::test]
async fn two_windows_are_each_told_what_concerns_them() {
    let s = start().await;
    let p = s.port;
    let id = png(p, 1).await;
    let first = json!({ "version": 1, "profiles": [] });
    let base = save_config(p, &first).await.header("x-config-base").unwrap().to_string();
    clean_up(p, &[&id]).await;
    let based = async |config: &Value, token: Option<&str>| {
        let mut headers = vec![CONFIG_WRITE[0], CONFIG_WRITE[1], ("X-Config-Base", base.as_str())];
        headers.extend(token.map(|t| ("X-Accept-Missing", t)));
        send(p, "POST", "/api/config", &headers, config.to_string().as_bytes()).await
    };
    let told = based(&screen(&id), None).await;
    assert_eq!(told.status, 422);
    let token = told.json()["accept"].as_str().unwrap().to_string();
    assert_eq!(based(&screen(&id), Some(&token)).await.status, 200);
    let mut other = screen(&id);
    other["profiles"][0]["name"] = json!("Mine");
    assert_eq!(based(&other, Some(&token)).await.status, 412, "the other window saved first");
    assert_eq!(get(p, "/api/config").await.json(), screen(&id));
    s.stop().await;
}

/// A delete that cannot be noted is not made: a save could not be told of it later.
#[tokio::test]
async fn a_file_whose_delete_cannot_be_noted_stays() {
    let s = start().await;
    let id = png(s.port, 1).await;
    std::fs::write(s.data().join("deleted-assets"), "").unwrap();
    assert_eq!(clean_up(s.port, &[&id]).await.json(), json!({ "deleted": [], "used": [], "failed": [id] }));
    assert_eq!(send(s.port, "DELETE", &format!("/api/assets/{id}"), &ASSET_ONLY, b"").await.status, 500);
    assert_eq!(get(s.port, &format!("/api/assets/{id}")).await.status, 200);
    s.stop().await;
}

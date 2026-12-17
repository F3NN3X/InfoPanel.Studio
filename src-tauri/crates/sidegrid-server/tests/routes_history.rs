// Sensor history over a real socket: a server whose data folder holds a damaged studio.db and whose config draws a sparkline
// of a Ping time, the Ping aimed at a local listener, and references a canvas not saved yet. Checks that the server starts
// anyway with the damaged file moved aside, that the server records the key from its own Ping source and answers it on
// GET /api/history, that saving the canvas adds its graph's key, that the status reports the file and the tiers, and that a
// clear needs this computer and the control write headers. Nothing here leaves this computer.

use std::time::Duration;

use serde_json::{json, Value};
use sidegrid_server::{bind_with_home, ServerConfig};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;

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

/// The status and body of `method path` with `headers` and `body`.
async fn send_body(port: u16, method: &str, path: &str, headers: &[(&str, &str)], body: &str) -> (u16, String) {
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
    let head = String::from_utf8_lossy(&raw[..split]).to_ascii_lowercase();
    let status = head.split(' ').nth(1).unwrap().parse().unwrap();
    let rest = &raw[split + 4..];
    let body = if head.contains("transfer-encoding: chunked") { dechunk(rest) } else { rest.to_vec() };
    (status, String::from_utf8_lossy(&body).into_owned())
}

async fn send(port: u16, method: &str, path: &str, headers: &[(&str, &str)]) -> (u16, String) {
    send_body(port, method, path, headers, "").await
}

async fn get_json(port: u16, path: &str) -> Value {
    let (status, body) = send(port, "GET", path, &[]).await;
    assert_eq!(status, 200, "{path}: {body}");
    serde_json::from_str(&body).unwrap()
}

#[tokio::test]
async fn records_a_graphed_key_answers_it_and_survives_a_damaged_file() {
    let target = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let open = target.local_addr().unwrap().port();
    let key = format!("ping.127-0-0-1-{open}.ms");
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("dist")).unwrap();
    let data = dir.path().join("data");
    std::fs::create_dir_all(&data).unwrap();
    std::fs::write(data.join("studio.db"), vec![0x5au8; 4096]).unwrap();
    let canvas =
        json!({ "format": "infopanel-canvas", "version": 1, "items": [{ "kind": "Graph", "$": { "key": "libre.cpu.load" } }] }).to_string();
    let config = json!({ "version": 21, "profiles": [{ "id": "p", "placements": [
        { "id": "a", "module": "Ping", "settings": { "host": "127.0.0.1", "port": open, "interval": 1 } },
        { "id": "b", "module": "panel", "panel": { "widgets": [{ "id": "w", "kind": "sparkline", "sensor": key }] } },
        { "id": "c", "module": "infopanel", "canvasRef": sidegrid_server::canvases::canvas_id_of(&canvas) }
    ] }] });
    std::fs::write(data.join("config.json"), config.to_string()).unwrap();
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
        data_dir: data.clone(),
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

    let aside = std::fs::read_dir(&data)
        .unwrap()
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .filter(|n| n.starts_with("studio.db.corrupt-"))
        .count();
    assert_eq!(aside, 1, "the damaged file is moved aside");
    let status = get_json(port, "/api/history/status").await;
    assert_eq!(status["enabled"], true);
    assert_eq!(status["keep"], json!({ "raw": 6 * 3_600_000, "minute": 7 * 86_400_000_i64 }));

    // The canvas saved after its config: its graph's key joins the ones recorded.
    let recording = || async { get_json(port, "/api/history/status").await["recording"].as_u64().unwrap() };
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    while recording().await != 1 {
        assert!(tokio::time::Instant::now() < deadline, "the sparkline's key is never recorded");
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    let headers = [("Content-Type", "application/json"), ("X-Dashboard-Canvas", "1")];
    assert_eq!(send_body(port, "POST", "/api/canvases", &headers, &canvas).await.0, 200);
    while recording().await != 2 {
        assert!(tokio::time::Instant::now() < deadline, "the canvas's graph key is never recorded");
        tokio::time::sleep(Duration::from_millis(200)).await;
    }

    // The recorder writes every few seconds; wait for the first rows.
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64;
    let path = format!("/api/history?key={key}&key=gpu.load&points=60&from={}&to={}", now - 60_000, now + 60_000);
    let deadline = tokio::time::Instant::now() + Duration::from_secs(20);
    let answer = loop {
        let answer = get_json(port, &path).await;
        if answer["series"][&key].as_array().is_some_and(|points| !points.is_empty()) {
            break answer;
        }
        assert!(tokio::time::Instant::now() < deadline, "nothing recorded in time: {answer}");
        tokio::time::sleep(Duration::from_millis(500)).await;
    };
    assert_eq!((answer["enabled"].clone(), answer["tier"].clone()), (json!(true), json!("raw")));
    assert_eq!(answer["series"]["gpu.load"], json!([]), "a key nothing records has no points");
    let first = &answer["series"][&key][0];
    assert!(first[0].as_i64().is_some() && first.as_array().unwrap().len() >= 2, "{first}");
    assert!(get_json(port, "/api/history/status").await["bytes"].as_u64().unwrap() > 0);

    assert_eq!(send(port, "GET", "/api/history", &[]).await.0, 400, "a read names its keys");
    assert_eq!(send(port, "PUT", "/api/history", &[]).await.0, 405);
    assert_eq!(
        send(port, "DELETE", "/api/history", &[("Content-Type", "application/json")]).await.0,
        403,
        "a clear takes X-Dashboard-Control"
    );
    let headers = [("Content-Type", "application/json"), ("X-Dashboard-Control", "1")];
    let (status, body) = send(port, "DELETE", "/api/history", &headers).await;
    assert_eq!((status, serde_json::from_str::<Value>(&body).unwrap()["keys"].clone()), (200, json!(0)));

    let _ = stop.send(());
    tokio::time::timeout(Duration::from_secs(5), done).await.expect("graceful stop").unwrap();
    drop(target);
}

// The now-playing routes over a real socket: a server bound for a test never reads this PC's media session, so the cover
// route has nothing to serve (404, and only GET) and the stream sends an empty `media.` set. What a snapshot maps to is
// covered in src/media_session_tests.rs.

use std::time::Duration;

use serde_json::Value;
use sidegrid_server::{bind_with_home, ServerConfig};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::oneshot;

fn config(dir: &std::path::Path) -> ServerConfig {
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

async fn status_of(port: u16, method: &str, path: &str) -> u16 {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    let request = format!("{method} {path} HTTP/1.1\r\nConnection: close\r\nHost: 127.0.0.1:{port}\r\nContent-Length: 0\r\n\r\n");
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut raw = Vec::new();
    tokio::time::timeout(Duration::from_secs(5), stream.read_to_end(&mut raw)).await.unwrap().unwrap();
    String::from_utf8_lossy(&raw).split(' ').nth(1).unwrap().parse().unwrap()
}

#[tokio::test]
async fn nothing_playing_means_no_cover_and_an_empty_stream() {
    let dir = tempfile::tempdir().unwrap();
    let cfg = config(dir.path());
    let home = cfg.data_dir.with_file_name("home");
    let bound = bind_with_home(cfg, home).await.unwrap();
    let port = bound.port();
    let (stop, stopped) = oneshot::channel::<()>();
    let done = tokio::spawn(bound.serve(async {
        let _ = stopped.await;
    }));

    assert_eq!(status_of(port, "GET", "/api/media/art").await, 404);
    assert_eq!(status_of(port, "GET", "/api/media/art?t=abc").await, 404);
    assert_eq!(status_of(port, "POST", "/api/media/art").await, 405);

    let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    stream.write_all(format!("GET /events/media?prefix=media. HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n").as_bytes()).await.unwrap();
    let mut raw = Vec::new();
    let mut buf = [0u8; 4096];
    let first = loop {
        let n = tokio::time::timeout(Duration::from_secs(5), stream.read(&mut buf)).await.expect("no event in time").unwrap();
        assert!(n > 0, "the stream closed first");
        raw.extend_from_slice(&buf[..n]);
        let text = String::from_utf8_lossy(&raw).into_owned();
        if let Some(data) = text.split("data: ").nth(1).filter(|d| d.contains("\n\n")) {
            break data.split("\n\n").next().unwrap().to_string();
        }
    };
    let event: Value = serde_json::from_str(&first).unwrap();
    assert_eq!(event["sensors"].as_object().map(|o| o.len()), Some(0));

    let _ = stop.send(());
    tokio::time::timeout(Duration::from_secs(5), done).await.expect("graceful stop").unwrap();
}

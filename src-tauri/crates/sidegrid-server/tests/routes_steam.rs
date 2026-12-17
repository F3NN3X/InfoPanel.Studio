// Steam over a real socket: a server whose stored config places a Steam widget, a local fake Steam in place of the Web API
// (STEAM_BASE_URL, which only a debug build reads), and raw HTTP/1.1. Its own test binary: the variable is process-wide.
// Checks that a key saved in Settings reaches Steam and nothing else (the settings view, the source's state, the config, the
// stream), that the readings stream in the Data API's shape, and the routes' guards. Nothing here reaches the network or
// reads this PC's Steam client.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use sidegrid_server::{bind_with_home, ServerConfig};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;

const ME: &str = "76561197960287930";
const KEY: &str = "0123456789ABCDEF0123456789ABCDEF";

/// The fake Steam: a public profile playing Dota 2, everything else empty; the request lines it got.
async fn steam() -> (String, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    let hits = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&hits);
    tokio::spawn(async move {
        loop {
            let Ok((mut stream, _)) = listener.accept().await else { return };
            let seen = Arc::clone(&seen);
            tokio::spawn(async move {
                let mut raw = Vec::new();
                let mut buf = [0u8; 4096];
                while !raw.windows(4).any(|w| w == b"\r\n\r\n") {
                    match stream.read(&mut buf).await {
                        Ok(0) | Err(_) => return,
                        Ok(n) => raw.extend_from_slice(&buf[..n]),
                    }
                }
                let line = String::from_utf8_lossy(&raw).lines().next().unwrap_or("").to_string();
                seen.lock().unwrap().push(line.clone());
                let body = if line.contains("GetPlayerSummaries") {
                    json!({ "response": { "players": [{ "steamid": ME, "personaname": "Player One", "personastate": 1, "gameid": "570", "gameextrainfo": "Dota 2", "communityvisibilitystate": 3 }] } })
                } else if line.contains("GetSteamLevel") {
                    json!({ "response": { "player_level": 42 } })
                } else {
                    json!({ "response": {} })
                }
                .to_string();
                let answer = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(answer.as_bytes()).await;
            });
        }
    });
    (base, hits)
}

/// The status, headers (lowercase) and body of one request (the body de-chunked when it is one chunk, as these answers are).
async fn ask(port: u16, method: &str, path: &str, headers: &str, body: &str) -> (u16, String, String) {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    let request = format!(
        "{method} {path} HTTP/1.1\r\nConnection: close\r\nHost: 127.0.0.1:{port}\r\n{headers}Content-Length: {}\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut raw = Vec::new();
    tokio::time::timeout(Duration::from_secs(10), stream.read_to_end(&mut raw)).await.unwrap().unwrap();
    let text = String::from_utf8_lossy(&raw).into_owned();
    let (head, rest) = text.split_once("\r\n\r\n").unwrap();
    let status = head.split(' ').nth(1).unwrap().parse().unwrap();
    let body = if head.to_ascii_lowercase().contains("transfer-encoding: chunked") {
        rest.lines().nth(1).unwrap_or("").to_string()
    } else {
        rest.to_string()
    };
    (status, head.to_ascii_lowercase(), body)
}

async fn get(port: u16, path: &str) -> (u16, String) {
    let (status, _, body) = ask(port, "GET", path, "", "").await;
    (status, body)
}

/// The first event of a stream, raw.
async fn first_event(port: u16, path: &str) -> String {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    stream.write_all(format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n").as_bytes()).await.unwrap();
    let mut raw = Vec::new();
    let mut buf = [0u8; 8192];
    loop {
        let n = tokio::time::timeout(Duration::from_secs(5), stream.read(&mut buf)).await.unwrap().unwrap();
        raw.extend_from_slice(&buf[..n]);
        let text = String::from_utf8_lossy(&raw).into_owned();
        if let Some(at) = text.find("data: ") {
            if let Some(end) = text[at..].find("\n\n") {
                return text[at + 6..at + end].to_string();
            }
        }
    }
}

#[tokio::test]
async fn a_saved_key_reaches_steam_only_and_the_readings_stream() {
    let (base, hits) = steam().await;
    std::env::set_var("STEAM_BASE_URL", &base);
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("dist")).unwrap();
    let data = dir.path().join("data");
    std::fs::create_dir_all(&data).unwrap();
    let config = json!({ "version": 19, "profiles": [{ "id": "p", "placements": [{ "id": "a", "module": "SteamGame" }] }] });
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
        data_dir: data,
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

    // Not connected: an empty set, so the widgets fall back to the plugin; nothing asked of Steam.
    let status: Value = serde_json::from_str(&get(port, "/api/steam").await.1).unwrap();
    assert_eq!((status["connected"].as_bool(), status["status"].as_str()), (Some(false), Some("off")));
    assert!(first_event(port, "/events/steam?prefix=steam.").await.contains("\"sensors\":{}"));

    // Settings saves the key and the account.
    let write = "Content-Type: application/json\r\nX-Dashboard-Config: 1\r\n";
    let patch = json!({ "steam": { "key": KEY.to_lowercase(), "steamId": ME } }).to_string();
    let (code, _, view) = ask(port, "PUT", "/api/integrations", write, &patch).await;
    assert_eq!(code, 200, "{view}");
    let view: Value = serde_json::from_str(&view).unwrap();
    assert_eq!(view["steam"], json!({ "steamId": ME, "hasKey": true }));
    assert_eq!(ask(port, "PUT", "/api/integrations", write, &json!({ "steam": { "key": "nope" } }).to_string()).await.0, 400);

    let mut status = Value::Null;
    for _ in 0..200 {
        status = serde_json::from_str(&get(port, "/api/steam").await.1).unwrap();
        if status["player"] == "Player One" && hits.lock().unwrap().iter().any(|h| h.contains("GetSteamLevel")) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(
        (status["connected"].as_bool(), status["polling"].as_bool(), status["history"].as_bool()),
        (Some(true), Some(true), Some(true))
    );
    let event = first_event(port, "/events/steam?prefix=steam.SteamAPI-Profile.").await;
    let sensors = serde_json::from_str::<Value>(&event).unwrap()["sensors"].clone();
    assert_eq!(sensors["steam.SteamAPI-Profile.player-name"], json!({ "text": "Player One", "unit": "" }));
    assert!(sensors.as_object().unwrap().keys().all(|k| k.starts_with("steam.SteamAPI-Profile.")));
    let all = first_event(port, "/events/steam").await;
    assert!(all.contains("\"steam.SteamAPI-Session.current-game\":{\"text\":\"Dota 2\""), "{all}");

    // The key went to Steam, upper-cased, in the query; never into anything the server says.
    assert!(hits.lock().unwrap().iter().filter(|h| !h.contains("GetNewsForApp")).all(|h| h.contains(&format!("key={KEY}"))));
    let lower = KEY.to_lowercase();
    for path in ["/api/integrations", "/api/steam", "/api/config", "/api/extras"] {
        let body = get(port, path).await.1;
        assert!(!body.contains(KEY) && !body.contains(&lower), "{path}: {body}");
    }
    assert!(!all.contains(KEY) && !all.contains(&lower));

    // The routes' guards: this computer only where it reads the PC, the write headers on the writes, a used or forged state refused.
    let (code, accounts) = get(port, "/api/steam/accounts").await;
    assert_eq!(
        (code, serde_json::from_str::<Value>(&accounts).unwrap()["installed"].as_bool()),
        (200, Some(false)),
        "a test never reads the Steam client"
    );
    assert_eq!(
        ask(
            port,
            "POST",
            "/api/steam/signin",
            "Content-Type: application/json
",
            "{}"
        )
        .await
        .0,
        403,
        "no X-Dashboard-Control"
    );
    let control = "Content-Type: application/json\r\nX-Dashboard-Control: 1\r\n";
    let (code, _, signin) = ask(port, "POST", "/api/steam/signin", control, "{}").await;
    assert_eq!(code, 200);
    assert!(serde_json::from_str::<Value>(&signin).unwrap()["authUrl"].as_str().unwrap().contains("openid.mode=checkid_setup"));
    let forged = format!(
        "/api/steam/callback?state=nope&openid.mode=id_res&openid.claimed_id=https%3A%2F%2Fsteamcommunity.com%2Fopenid%2Fid%2F{ME}"
    );
    let (code, head, page) = ask(port, "GET", &forged, "", "").await;
    assert_eq!(code, 400);
    assert!(head.contains("text/html") && page.contains("isn"));
    let (code, _, resolved) = ask(
        port,
        "POST",
        "/api/steam/resolve",
        control,
        &json!({ "input": format!("https://steamcommunity.com/profiles/{ME}") }).to_string(),
    )
    .await;
    assert_eq!((code, serde_json::from_str::<Value>(&resolved).unwrap()["steamId"].as_str()), (200, Some(ME)));
    assert_eq!(ask(port, "POST", "/api/steam/resolve", control, "[]").await.0, 400);
    assert_eq!(ask(port, "PUT", "/api/steam", "", "").await.0, 405);

    // Removing the key disconnects: the stream empties.
    assert_eq!(ask(port, "PUT", "/api/integrations", write, &json!({ "steam": { "key": "" } }).to_string()).await.0, 200);
    let mut empty = false;
    for _ in 0..100 {
        if first_event(port, "/events/steam").await.contains("\"sensors\":{}") {
            empty = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(empty, "no key, no readings");

    let _ = stop.send(());
    done.await.unwrap();
}

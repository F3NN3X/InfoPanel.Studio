// Widget QA under `npm run dev` (qa_notes.rs and qa_images.rs `DEV_ENV`): a server started for the Vite dev page (tools/start.mjs
// `--dev`) keeps the notes and images the dev page writes in the repo (src/qa/data/notes.json, src/qa/data/images), not the data
// folder's. So qa_inbox reads those notes with their pictures, and a confirmed proposal marks the note fixed in that file. Its own test
// binary: the two variables are the process's, read when the server starts.

use std::path::Path;
use std::time::Duration;

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sidegrid_server::{bind_with_home, ServerConfig};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::oneshot;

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
        debug: true,
        version: "9.9.9".into(),
    }
}

/// Sends `method path` with `headers` and reads the whole answer: its status and body (a chunked one undone).
async fn send(port: u16, method: &str, path: &str, headers: &[(&str, &str)], body: &str) -> (u16, Value) {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    let mut request = format!("{method} {path} HTTP/1.1\r\nConnection: close\r\nHost: 127.0.0.1:{port}\r\n");
    for (k, v) in headers {
        request.push_str(&format!("{k}: {v}\r\n"));
    }
    request.push_str(&format!("Content-Length: {}\r\n\r\n{body}", body.len()));
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut raw = Vec::new();
    tokio::time::timeout(Duration::from_secs(30), stream.read_to_end(&mut raw)).await.unwrap().unwrap();
    let split = raw.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
    let head = String::from_utf8_lossy(&raw[..split]).to_ascii_lowercase();
    let status = head.split(' ').nth(1).unwrap().parse().unwrap();
    let mut rest = &raw[split + 4..];
    let mut body = Vec::new();
    if head.contains("transfer-encoding: chunked") {
        while let Some(end) = rest.windows(2).position(|w| w == b"\r\n") {
            let size = usize::from_str_radix(std::str::from_utf8(&rest[..end]).unwrap().trim(), 16).unwrap();
            if size == 0 {
                break;
            }
            body.extend_from_slice(&rest[end + 2..end + 2 + size]);
            rest = &rest[end + 4 + size..];
        }
    } else {
        body = rest.to_vec();
    }
    (status, serde_json::from_slice(&body).unwrap_or(Value::Null))
}

async fn call(port: u16, tool: &str, args: Value) -> Value {
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": tool, "arguments": args } }).to_string();
    let headers = [("Content-Type", "application/json"), ("Accept", "application/json, text/event-stream")];
    let (status, answer) = send(port, "POST", "/mcp", &headers, &body).await;
    assert_eq!(status, 200);
    answer["result"].clone()
}

/// A small PNG the image store takes: a 2x2 RGBA image.
fn png() -> Vec<u8> {
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, 2, 2);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.write_header().unwrap().write_image_data(&[200; 16]).unwrap();
    out
}

#[tokio::test]
async fn a_dev_server_reads_and_marks_the_notes_and_pictures_the_dev_page_keeps() {
    let dir = tempfile::tempdir().unwrap();
    // the repo's files, as the Vite dev page left them: a note with a reference picture and a tweak, CRLF line ends as a Windows checkout has
    let repo = dir.path().join("repo");
    let (notes, images) = (repo.join("src/qa/data/notes.json"), repo.join("src/qa/data/images"));
    std::fs::create_dir_all(&images).unwrap();
    let picture = png();
    let hash: String = Sha256::digest(&picture).iter().map(|b| format!("{b:02x}")).collect();
    std::fs::write(images.join(format!("{hash}.png")), &picture).unwrap();
    let file = json!({ "Clock": { "2x1": "The seconds clip.", "2x1~2": { "text": "Bigger time, see the sketch.", "images": [hash] } } });
    std::fs::write(&notes, serde_json::to_string_pretty(&file).unwrap().replace('\n', "\r\n") + "\r\n").unwrap();
    std::env::set_var("DASHBOARD_QA_NOTES", &notes);
    std::env::set_var("DASHBOARD_QA_IMAGES", &images);

    let cfg = config(dir.path());
    let data = cfg.data_dir.clone();
    let home = cfg.data_dir.with_file_name("home");
    let bound = bind_with_home(cfg, home).await.unwrap();
    // a proposal's ask for its proof has no page to answer it here: a short wait
    bound.qa_channel().set_wait(Duration::from_secs(2));
    let port = bound.port();
    let (stop, stopped) = oneshot::channel::<()>();
    let done = tokio::spawn(bound.serve(async {
        let _ = stopped.await;
    }));

    // the page's notes route reads the repo's file
    let (status, read) = send(port, "GET", "/api/qa/notes", &[("X-QA-Notes", "1")], "").await;
    assert_eq!((status, read), (200, file.clone()));

    // Send to agent names the note with a picture; qa_inbox reads it from the repo's file, with the picture from the repo's folder
    let item = json!({ "text": "See the second note.", "context": "Widget QA · Clock", "notes": [{ "widget": "Clock", "key": "2x1~2" }] });
    let write = [("Content-Type", "application/json"), ("X-QA-Notes", "1")];
    assert_eq!(send(port, "POST", "/api/qa/inbox", &write, &item.to_string()).await.0, 200);
    let inbox = call(port, "qa_inbox", json!({})).await;
    assert_eq!(inbox["isError"], false);
    let text = inbox["content"][0]["text"].as_str().unwrap();
    assert!(text.contains("- Clock 2x1~2: \"Bigger time, see the sketch.\""), "{text}");
    assert!(text.contains("reference images: reference 1: image 1"), "{text}");
    let image = inbox["content"].as_array().unwrap().iter().find(|c| c["type"] == "image");
    assert!(image.is_some_and(|c| c["mimeType"] == "image/png"), "{inbox}");
    assert_eq!(inbox["structuredContent"]["notes"][0]["key"], "2x1~2");

    // qa_resolve proposes on that note, and the owner's confirm marks it fixed in the repo's file, keeping its line ends
    let proposed =
        call(port, "qa_resolve", json!({ "widget": "Clock", "span": "2x1~2", "noteId": "note-1", "message": "Larger now." })).await;
    assert_eq!(proposed["isError"], false, "{proposed}");
    let (_, listed) = send(port, "GET", "/api/qa/proposals", &[("X-QA-Notes", "1")], "").await;
    let id = listed["proposals"][0]["id"].as_str().unwrap().to_string();
    let own = format!("http://127.0.0.1:{port}");
    let owner = [("Content-Type", "application/json"), ("X-QA-Notes", "1"), ("Sec-Fetch-Site", "same-origin"), ("Origin", own.as_str())];
    let (status, settled) = send(port, "POST", "/api/qa/proposals", &owner, &json!({ "id": id, "action": "confirm" }).to_string()).await;
    assert_eq!(status, 200, "{settled}");
    let written = std::fs::read_to_string(&notes).unwrap();
    assert!(written.contains("\r\n") && !written.replace("\r\n", "").contains('\n'), "{written}");
    let marked: Value = serde_json::from_str(&written).unwrap();
    assert_eq!(marked["Clock"]["2x1~2"], json!({ "text": "Bigger time, see the sketch.", "status": "fixed", "images": [hash] }));
    assert_eq!(marked["Clock"]["2x1"], "The seconds clip.");
    // the data folder holds no notes or images of its own
    assert!(!data.join("qa-notes.json").exists() && !data.join("qa-images").exists());

    let _ = stop.send(());
    tokio::time::timeout(Duration::from_secs(5), done).await.expect("graceful stop").unwrap();
}

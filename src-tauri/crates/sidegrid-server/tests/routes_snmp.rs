// SNMP connections over a real socket (/api/connections, /api/sources, connections.rs, connector.rs, snmp/): an SNMP widget
// package is installed, v2c and SNMPv3 agents (snmp::agent, on UDP) are saved as its connections, and its connector reads them
// with connector.snmp: only inside snmp.oids, reads only, the community and passphrases sealed and never shown or returned.

// the harness is routes_packages.rs's; not every part of it is used here
#![allow(dead_code, unused_imports)]

use std::path::{Path, PathBuf};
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
const ID: &str = "plugin.test.pve";
const TOKEN: &str = "0f2c1e8a-secret-token-uuid";

fn parsed(r: &Reply) -> Value {
    serde_json::from_slice(&r.body).unwrap_or(Value::Null)
}

const COMMUNITY: &str = "nas-community-42";
const AUTH_PASS: &str = "auth-passphrase-1";
const PRIV_PASS: &str = "priv-passphrase-2";

/// An SNMP widget: v2c or v3 by type, the system group and HOST-RESOURCES, and a connector that reads them.
fn snmp_package(id: &str, script: &str) -> Value {
    let manifest = json!({
        "apiVersion": 1, "id": id, "title": "NAS", "version": "1.0.0",
        "view": { "script": "widget.js" }, "size": { "default": [3, 2], "min": [1, 1] },
        "sources": { "max": 2, "protocol": "snmp", "auth": "snmp-community",
            "types": [{ "id": "v2c", "label": "SNMP v2c" }, { "id": "v3", "label": "SNMP v3", "auth": "snmp-usm" }] },
        "snmp": { "oids": ["1.3.6.1.2.1.1", "1.3.6.1.2.1.25"] },
        "displayName": { "serverField": "system.name" },
        "connector": { "entry": "connector.js", "commands": ["probe"] },
        "permissions": ["snmp"]
    });
    let file = |path: &str, text: &str| json!({ "path": path, "data": STANDARD.encode(text) });
    json!({ "files": [
        file("widget.json", &manifest.to_string()),
        file("widget.js", "widget.define({ view: () => h('text', null, 'x') });\n"),
        file("connector.js", script),
    ] })
}

const CONNECTOR: &str = r#"
async function poll() {
  var sys = await connector.snmp.get(["1.3.6.1.2.1.1.5.0", "1.3.6.1.2.1.1.4.0"]);
  var walk = await connector.snmp.walk("1.3.6.1.2.1.1");
  var outside = await connector.snmp.get("1.3.6.1.2.1.2.2.1.2.1").then(function () { return "read"; }, function (e) { return e.message; });
  var fetched = await fetch("api/x").then(function () { return "fetched"; }, function (e) { return e.message; });
  connector.emit({ system: { name: sys[0].value }, contact: sys[1].value, walked: walk.length, outside: outside, fetched: fetched,
    address: connector.connection.address, kind: connector.connection.type });
}
poll().catch(function (e) { connector.emit({ failed: e.message }); });
connector.onCommand("probe", async function (args) {
  return await connector.snmp.next(args.oid, { timeout: 1000, retries: 0 });
});
"#;

async fn emitted(s: &Server, id: &str, cid: &str) -> Value {
    let mut last = Value::Null;
    for _ in 0..100 {
        let r = parsed(&get(s.port, &format!("/api/sources/{id}?connection={cid}")).await);
        if r["routes"]["connector"]["ok"] == true {
            return r;
        }
        last = r;
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("the connector never emitted: {last}");
}

fn agent_state() -> sidegrid_server::snmp::agent::State {
    use sidegrid_server::snmp::agent::{sample_mib, State, User};
    use sidegrid_server::snmp::ber::Value as V;
    use sidegrid_server::snmp::usm::{AuthProtocol, PrivProtocol};
    let mut mib = sample_mib();
    // a device that echoes its community in a value: the connector sees it masked
    mib.insert(vec![1, 3, 6, 1, 2, 1, 1, 4, 0], V::OctetString(format!("ro {COMMUNITY}").into_bytes()));
    let user = User {
        name: b"studio".to_vec(),
        auth: Some((AuthProtocol::Sha256, AUTH_PASS.as_bytes().to_vec())),
        privacy: Some((PrivProtocol::Aes128, PRIV_PASS.as_bytes().to_vec())),
    };
    State::new(mib, COMMUNITY, vec![user])
}

#[tokio::test(flavor = "multi_thread")]
async fn an_snmp_connector_reads_its_agent_within_its_subtrees_and_never_sees_the_secret() {
    let s = start().await;
    let (agent, state) = sidegrid_server::snmp::agent::spawn(agent_state()).await;
    let id = "plugin.test.nas-snmp";
    let installed = send(s.port, "POST", "/api/packages", &WRITE, &snmp_package(id, CONNECTOR).to_string()).await;
    assert_eq!(installed.status, 200, "{}", installed.text());

    // v2c: the address is host:port, the community is the credential; an empty name is the server's own
    let conn =
        json!({ "package": id, "type": "v2c", "name": "", "address": format!("127.0.0.1:{}", agent.port()), "credential": COMMUNITY });
    let saved = send(s.port, "POST", "/api/connections", &WRITE, &conn.to_string()).await;
    assert_eq!(saved.status, 200, "{}", saved.text());
    let saved = parsed(&saved);
    assert_eq!(saved["address"], format!("127.0.0.1:{}", agent.port()));
    assert_eq!(saved["hasCredential"], true);
    assert!(!saved.to_string().contains(COMMUNITY));
    let cid = saved["id"].as_str().unwrap().to_string();

    let tested = parsed(&send(s.port, "POST", &format!("/api/connections/{cid}/test"), &WRITE, "").await);
    assert_eq!(tested["ok"], true, "{tested}");
    assert_eq!(tested["system"]["name"], "nas");
    assert_eq!(tested["system"]["contact"], "ro ****************", "{tested}");

    let r = emitted(&s, id, &cid).await;
    let j = &r["routes"]["connector"]["json"];
    assert_eq!(j["system"]["name"], "nas", "{r}");
    assert_eq!(j["contact"], "ro ****************");
    assert_eq!(j["walked"], 6);
    assert_eq!(j["outside"], "1.3.6.1.2.1.2.2.1.2.1 isn't inside the widget's snmp.oids");
    assert!(j["fetched"].as_str().unwrap().contains("connector.snmp"), "{j}");
    assert_eq!(j["address"], format!("127.0.0.1:{}", agent.port()));
    assert_eq!(r["connection"]["name"], "nas", "the server's own name, from displayName.serverField");
    assert!(!r.to_string().contains(COMMUNITY));

    let probed = send(
        s.port,
        "POST",
        &format!("/api/sources/{id}/actions/probe?connection={cid}"),
        &WRITE,
        r#"{"params":{"oid":"1.3.6.1.2.1.1.6.0"}}"#,
    )
    .await;
    let probed = parsed(&probed);
    assert_eq!(probed["json"][0], json!({ "oid": "1.3.6.1.2.1.1.6.0", "type": "endOfMibView", "value": null }), "a step outside: {probed}");

    // a wrong community: the Test says so, after its tries
    let wrong = json!({ "id": cid, "package": id, "type": "v2c", "name": "Closet", "address": format!("127.0.0.1:{}", agent.port()), "credential": "not-it" });
    send(s.port, "POST", "/api/connections", &WRITE, &wrong.to_string()).await;
    let failed = parsed(&send(s.port, "POST", &format!("/api/connections/{cid}/test"), &WRITE, "").await);
    assert_eq!(failed["ok"], false);
    assert!(failed["results"][0]["error"].as_str().unwrap().contains("community"), "{failed}");

    let seen = state.lock().unwrap().seen.clone();
    use sidegrid_server::snmp::ber::Kind;
    assert!(seen.iter().all(|(_, k)| matches!(k, Some(Kind::Get | Kind::GetNext | Kind::GetBulk))), "reads only: {seen:?}");
    s.stop().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn an_snmpv3_connection_keeps_its_passphrases_sealed_and_reads_with_them() {
    let s = start().await;
    let (agent, _) = sidegrid_server::snmp::agent::spawn(agent_state()).await;
    let id = "plugin.test.nas-snmp3";
    send(s.port, "POST", "/api/packages", &WRITE, &snmp_package(id, CONNECTOR).to_string()).await;
    let address = format!("127.0.0.1:{}", agent.port());

    // the form's checks: a level needs its passphrases and known protocols
    for (body, why) in [
        (json!({ "snmp": { "level": "authPriv", "auth": "SHA-256", "priv": "AES-128" }, "credential": AUTH_PASS }), "privacy passphrase"),
        (json!({ "snmp": { "level": "authPriv", "auth": "SHA-3", "priv": "AES-128" } }), "authentication protocol"),
        (
            json!({ "snmp": { "level": "authPriv", "auth": "SHA-256", "priv": "AES-128" }, "credential": "short", "privacy": PRIV_PASS }),
            "8–256",
        ),
        (json!({ "snmp": { "level": "everything" } }), "security level"),
    ] {
        let mut b = json!({ "package": id, "type": "v3", "name": "NAS", "address": address, "username": "studio" });
        for (k, v) in body.as_object().unwrap() {
            b[k] = v.clone();
        }
        let r = send(s.port, "POST", "/api/connections", &WRITE, &b.to_string()).await;
        assert_eq!(r.status, 400, "{b}");
        assert!(r.text().contains(why), "{why}: {}", r.text());
    }
    let conn = json!({ "package": id, "type": "v3", "name": "NAS", "address": address, "username": "studio",
        "snmp": { "level": "authPriv", "auth": "SHA-256", "priv": "AES-128" }, "credential": AUTH_PASS, "privacy": PRIV_PASS });
    let saved = parsed(&send(s.port, "POST", "/api/connections", &WRITE, &conn.to_string()).await);
    assert_eq!((saved["hasCredential"].as_bool(), saved["hasPrivacy"].as_bool()), (Some(true), Some(true)), "{saved}");
    assert_eq!(saved["snmp"], json!({ "level": "authPriv", "auth": "SHA-256", "priv": "AES-128" }));
    let cid = saved["id"].as_str().unwrap().to_string();
    let listed = get(s.port, &format!("/api/connections?package={id}")).await.text();
    let on_disk = std::fs::read_to_string(s.dir.path().join("data/connections.json")).unwrap()
        + &std::fs::read_to_string(s.dir.path().join("data/connections-secrets.json")).unwrap_or_default();
    for text in [&listed, &on_disk] {
        assert!(!text.contains(AUTH_PASS) && !text.contains(PRIV_PASS), "no passphrase in the clear: {text}");
    }

    let tested = parsed(&send(s.port, "POST", &format!("/api/connections/{cid}/test"), &WRITE, "").await);
    assert_eq!(tested["system"]["name"], "nas", "{tested}");
    let r = emitted(&s, id, &cid).await;
    assert_eq!(r["routes"]["connector"]["json"]["walked"], 6, "{r}");
    assert_eq!(r["connection"]["name"], "NAS", "the user's name comes first");

    // an edit that sends no passphrase keeps both; changing the auth one keeps the privacy one
    let edit = json!({ "id": cid, "package": id, "type": "v3", "name": "NAS", "address": address, "username": "studio",
        "snmp": { "level": "authPriv", "auth": "SHA-256", "priv": "AES-128" } });
    let kept = parsed(&send(s.port, "POST", "/api/connections", &WRITE, &edit.to_string()).await);
    assert_eq!((kept["hasCredential"].as_bool(), kept["hasPrivacy"].as_bool()), (Some(true), Some(true)), "{kept}");
    let again = parsed(&send(s.port, "POST", &format!("/api/connections/{cid}/test"), &WRITE, "").await);
    assert_eq!(again["ok"], true, "{again}");
    let mut wrong = edit.clone();
    wrong["credential"] = json!("another-auth-pass");
    send(s.port, "POST", "/api/connections", &WRITE, &wrong.to_string()).await;
    let refused = parsed(&send(s.port, "POST", &format!("/api/connections/{cid}/test"), &WRITE, "").await);
    assert!(refused["results"][0]["error"].as_str().unwrap().contains("refused the authentication"), "{refused}");
    s.stop().await;
}

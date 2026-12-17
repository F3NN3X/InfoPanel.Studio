// Package connections (widget packages, Phase 5: docs/package-format.md, Sources): a widget package that declares `sources` talks
// to the user's own server (an address, maybe a username and an API key) through this server, which adds the credential itself.
// The widget's script never sees the key, the address's credentials or any request: it gets the JSON its `data` routes answer and
// asks for its `actions` by id.
//
// GET    /api/connections?package=<id>          the connections saved for a package (no secret: `hasCredential` says whether one is)
// POST   /api/connections                       save one: `{ id?, package, type?, name, address, username?, credential?,
//                                                ownCertificate? }` (accept the server's self-signed certificate); a missing
//                                                `credential` keeps the saved one, `null` removes it
// DELETE /api/connections/<id>                  forget one, with its secret
// POST   /api/connections/<id>/test             asks the package's `test` routes with it: `{ ok, results: [{ path, status?, error? }] }`
// GET    /api/sources/<package>?connection=<id> the package's `data` routes, each fetched at most every `every` seconds:
//                                                `{ routes: { <id>: { ok, json?, status?, error?, at } }, connection: { name } }`
// GET    /api/sources/<package>/image?connection=<id>&path=<path>   a picture on the connection (or `path` an https URL on a
//                                                connector host), when the manifest's `images` allow it and it asks for `images`
// GET    /api/sources/<package>/stream/<id>?connection=<id>&<name>=<value>   one of its `streams`, relayed as it comes (`stream`)
// GET    /api/sources/<package>/media?connection=<id>&path=<path>   a file its `media` patterns allow, with Range (`media`)
// GET    /api/sources/<package>/log                    its connector's console lines and errors, for the widget's Console
// POST   /api/sources/<package>/actions/<id>?connection=<id>   one of its `actions`, `{ params }` filling the `{name}` placeholders
//                                                (or, for a connector package, its command `<id>`, on every listed connection)
//
// A package whose `sources.protocol` is `snmp` saves SNMP agents instead (snmp/mod.rs): the address is `host[:port]` (kept as
// `snmp://host:port`), the credential a v2c community or, for `snmp-usm`, the SNMPv3 user's two passphrases (`credential` and
// `privacy`) beside its non-secret `snmp: { level, auth, priv }`. Its Test reads the agent's system group; nothing on it is HTTP.
//
// The secret is sealed by the vault (vault.rs: DPAPI on Windows) in DATA_DIR/connections-secrets.json; the rest is
// DATA_DIR/connections.json. Requests go only to the connection's own origin, with no redirects, a 15 s timeout and an 8 MiB cap; an
// answer that echoes the credential has it blanked. Writes need `X-Dashboard-Package: 1` from this computer (packages.rs
// `write_refusal`); reading routes is open to the LAN's kiosks, as the package's files are. A `login` connection signs in with its
// fields (`{user}`, `{key}`), keeps the session (a cookie, or a token at a JSON pointer) for 20 minutes, and signs in again once
// when a request is refused.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::body::Body;
use axum::http::{Method, Response};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::{json, Map, Value};

use crate::guarded_net::{self, GuardedClient};
use crate::http::{self, Req};
use crate::App;

const TIMEOUT: Duration = Duration::from_secs(15);
/// The largest answer a route or a connector's fetch may read: ESPN's scoreboards run to 2 MB.
const ANSWER_MAX: usize = 8 * 1024 * 1024;
/// The largest picture an `images` route may answer.
const IMAGE_MAX: usize = 4 * 1024 * 1024;
const CONNECTIONS_MAX: usize = 64;
const BODY_MAX: usize = 16 * 1024;
/// After a refused sign-in, the next waits this long (unless the connection is saved again).
const SIGN_IN_BACKOFF: Duration = Duration::from_secs(15);
/// A `login` session is made again after this long, or at once when the server refuses it.
const SESSION_FOR: Duration = Duration::from_secs(20 * 60);
/// A secret shorter than this is not blanked out of answers (it would blank ordinary text).
const SCRUB_MIN: usize = 6;

pub struct Connections {
    file: PathBuf,
    secrets: PathBuf,
    write: Mutex<()>,
    /// The last answer of each (connection, route), and when it came.
    cache: Mutex<HashMap<(String, String), (Instant, Value)>>,
    client: Arc<GuardedClient>,
    /// For a connection that accepts its server's own certificate (`ownCertificate`).
    lenient: Arc<GuardedClient>,
    /// A client per connection that saved its server's certificate (`ca`), with the PEM it was made for.
    pinned: Mutex<HashMap<String, (String, Arc<GuardedClient>)>>,
    /// When a `login` connection's sign-in was last refused: it waits SIGN_IN_BACKOFF before the next try.
    refused: Mutex<HashMap<String, Instant>>,
    /// A connector's fetches to its declared hosts: public addresses only.
    public_client: GuardedClient,
    /// A `login` connection's session, by connection id: the header it is sent in, its value, and when it was made.
    sessions: Mutex<HashMap<String, (String, String, Instant)>>,
}

/// A connection as stored (and as the studio sees it, with `hasCredential`).
#[derive(Clone, Debug)]
pub struct Saved {
    id: String,
    package: String,
    kind: Option<String>,
    name: String,
    address: url::Url,
    username: Option<String>,
    /// Accept the server's own certificate (self-signed, a private CA), as homelab servers often have: off unless the user says.
    own_certificate: bool,
    /// The server's own CA or certificate (PEM) the user saved: trusted for this connection only, with TLS still checked.
    ca: Option<String>,
    /// An SNMPv3 connection's security level and protocols: `{ level, auth, priv }` (never a passphrase).
    snmp: Option<Value>,
}

impl Saved {
    pub fn package_is(&self, package: &str) -> bool {
        self.package == package
    }

    /// What a connector may know of it: never the secret. A name left empty (for the server's own) is the host here.
    pub fn name(&self) -> &str {
        if self.name.is_empty() {
            self.address.host_str().unwrap_or("")
        } else {
            &self.name
        }
    }
    pub fn address_text(&self) -> String {
        if self.is_snmp() {
            return self.snmp_address();
        }
        self.address.to_string()
    }
    /// Whether it is an SNMP agent (`snmp://host:port`), which only `connector.snmp` reads.
    pub fn is_snmp(&self) -> bool {
        self.address.scheme() == "snmp"
    }
    /// An SNMP agent's `host:port`.
    fn snmp_address(&self) -> String {
        format!("{}:{}", self.address.host_str().unwrap_or(""), self.address.port().unwrap_or(crate::snmp::PORT))
    }
    pub fn kind_text(&self) -> Option<String> {
        self.kind.clone()
    }
    /// Whether `url` is on this connection's origin.
    pub fn origin_is(&self, url: &url::Url) -> bool {
        url.origin() == self.address.origin()
    }

    fn of(v: &Value) -> Option<Saved> {
        Some(Saved {
            id: v.get("id")?.as_str()?.to_string(),
            package: v.get("package")?.as_str()?.to_string(),
            kind: v.get("type").and_then(Value::as_str).map(str::to_string),
            name: v.get("name").and_then(Value::as_str).unwrap_or("").to_string(),
            address: url::Url::parse(v.get("address")?.as_str()?).ok()?,
            username: v.get("username").and_then(Value::as_str).map(str::to_string),
            own_certificate: v.get("ownCertificate").and_then(Value::as_bool).unwrap_or(false),
            ca: v.get("ca").and_then(Value::as_str).map(str::to_string),
            snmp: v.get("snmp").filter(|x| x.is_object()).cloned(),
        })
    }

    fn json(&self) -> Value {
        let mut v = json!({ "id": self.id, "package": self.package, "type": self.kind, "name": self.name, "address": self.address.as_str(), "username": self.username, "ownCertificate": self.own_certificate, "ca": self.ca });
        if let Some(snmp) = &self.snmp {
            v["snmp"] = snmp.clone();
        }
        v
    }
}

/// One request to make on a connection: its method, path, body, the caller's own headers and the largest answer read.
pub struct Ask<'a> {
    pub method: reqwest::Method,
    pub path: &'a str,
    pub body: Option<&'a Value>,
    pub extra: &'a [(String, String)],
    pub max: usize,
    /// How long it may take: 15 s unless a connector asked for longer (at most 120 s).
    pub timeout: Option<Duration>,
}

/// How a connection signs its requests (the manifest's `auth`).
#[derive(Debug, PartialEq)]
enum Auth {
    None,
    Bearer,
    Basic,
    Header {
        name: String,
        format: String,
    },
    Query(String),
    /// The manifest's `login` object: where to sign in, with which fields, and how the session comes back.
    Login(Value),
    /// Several headers, each a template with `{key}` and `{user}` (an API that wants its key id and secret apart).
    Headers(Vec<(String, String)>),
    /// Values from a JSON file of the user's (a sign-in another app keeps), read at each request and sent only to `origin`: each
    /// header a template with `{/json/pointer}` into the file.
    File {
        path: String,
        origin: String,
        headers: Vec<(String, String)>,
    },
}

/// The largest credentials file the `file` auth reads.
const AUTH_FILE_MAX: u64 = 64 * 1024;

/// `~/…` under the user's home (USERPROFILE on Windows, HOME elsewhere), as the `file` auth names it; nothing else is read.
fn home_file(path: &str) -> Result<PathBuf, String> {
    let rest = path.strip_prefix("~/").ok_or("the file auth reads a file under ~/ only")?;
    if rest.split('/').any(|seg| seg.is_empty() || seg == "." || seg == "..") {
        return Err("the file auth's path has an empty, . or .. part".into());
    }
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).ok_or("there is no home folder to read from")?;
    let mut out = PathBuf::from(home);
    for seg in rest.split('/') {
        out.push(seg);
    }
    Ok(out)
}

/// The JSON in the `file` auth's file: a regular file (not a link) of at most AUTH_FILE_MAX bytes.
fn read_auth_file(path: &str) -> Result<Value, String> {
    let file = home_file(path)?;
    let meta = std::fs::symlink_metadata(&file).map_err(|_| format!("{path} isn't there: sign in with its app first"))?;
    if !meta.is_file() || meta.len() > AUTH_FILE_MAX {
        return Err(format!("{path} isn't a file of at most 64 KiB"));
    }
    let text = std::fs::read_to_string(&file).map_err(|e| format!("{path} can't be read: {e}"))?;
    serde_json::from_str(&text).map_err(|_| format!("{path} isn't JSON"))
}

/// A header template filled from the file's JSON: each `{/pointer}` is the string (or number) there.
fn fill_from_file(template: &str, json: &Value) -> Result<String, String> {
    let mut out = String::new();
    let mut rest = template;
    while let Some(start) = rest.find("{/") {
        let Some(end) = rest[start..].find('}') else { break };
        let pointer = &rest[start + 1..start + end];
        let value = match json.pointer(pointer) {
            Some(Value::String(v)) if !v.is_empty() => v.clone(),
            Some(Value::Number(n)) => n.to_string(),
            _ => return Err(format!("the file has nothing at {pointer}: sign in with its app again")),
        };
        out.push_str(&rest[..start]);
        out.push_str(&value);
        rest = &rest[start + end + 1..];
    }
    out.push_str(rest);
    Ok(out)
}

/// A `headers` auth's (or a `file` auth's) map, in the manifest's order.
fn header_templates(v: Option<&Value>) -> Vec<(String, String)> {
    v.and_then(Value::as_object)
        .map(|o| o.iter().filter_map(|(k, v)| v.as_str().map(|t| (k.clone(), t.to_string()))).collect())
        .unwrap_or_default()
}

fn auth_of(v: Option<&Value>) -> Auth {
    match v {
        Some(Value::String(s)) if s == "bearer" => Auth::Bearer,
        Some(Value::String(s)) if s == "basic" => Auth::Basic,
        Some(Value::Object(o)) if o.contains_key("header") => Auth::Header {
            name: o["header"].as_str().unwrap_or("").to_string(),
            format: o.get("format").and_then(Value::as_str).unwrap_or("{key}").to_string(),
        },
        Some(Value::Object(o)) if o.contains_key("query") => Auth::Query(o["query"].as_str().unwrap_or("").to_string()),
        Some(Value::Object(o)) if o.contains_key("login") => Auth::Login(o["login"].clone()),
        Some(Value::Object(o)) if o.contains_key("headers") => Auth::Headers(header_templates(o.get("headers"))),
        Some(Value::Object(o)) if o.contains_key("file") => Auth::File {
            path: o["file"]["path"].as_str().unwrap_or("").to_string(),
            origin: o["file"]["origin"].as_str().unwrap_or("").trim_end_matches('/').to_string(),
            headers: header_templates(o["file"].get("headers")),
        },
        _ => Auth::None,
    }
}

fn error(status: u16, message: impl Into<String>) -> Response<Body> {
    http::json(status, &json!({ "error": message.into() }))
}

/// An address the user gave: http or https, a host, no credentials or fragment in it.
fn address_of(s: &str) -> Result<url::Url, String> {
    let u = url::Url::parse(s.trim()).map_err(|_| "the address isn't a URL (http://host:port/...)".to_string())?;
    if !matches!(u.scheme(), "http" | "https") || u.host_str().is_none() {
        return Err("the address must be http:// or https:// with a host".into());
    }
    if !u.username().is_empty() || u.password().is_some() || u.fragment().is_some() {
        return Err("the address carries no username, password or #fragment: put them in their own fields".into());
    }
    Ok(u)
}

/// A `{name}` placeholder's value: 1-128 of `[A-Za-z0-9._:-]`, not dots alone (docs/package-format.md, actions).
fn placeholder_ok(v: &str) -> bool {
    (1..=128).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b)) && !v.bytes().all(|b| b == b'.')
}

fn fill(template: &str, params: &Map<String, Value>, encode: bool) -> Result<String, String> {
    let mut out = String::new();
    let mut rest = template;
    while let Some(start) = rest.find('{') {
        let Some(end) = rest[start..].find('}') else { break };
        let name = &rest[start + 1..start + end];
        let value = params.get(name).and_then(|v| v.as_str().map(str::to_string).or_else(|| v.as_i64().map(|n| n.to_string())));
        let Some(value) = value.filter(|v| placeholder_ok(v)) else {
            return Err(format!("{{{name}}} needs a value of letters, digits and . _ : -"));
        };
        out.push_str(&rest[..start]);
        out.push_str(&if encode { url::form_urlencoded::byte_serialize(value.as_bytes()).collect::<String>() } else { value });
        rest = &rest[start + end + 1..];
    }
    out.push_str(rest);
    Ok(out)
}

/// An action's body with its placeholders filled: every string, at any depth.
fn fill_body(v: &Value, params: &Map<String, Value>) -> Result<Value, String> {
    Ok(match v {
        Value::String(s) => Value::String(fill(s, params, false)?),
        Value::Array(a) => Value::Array(a.iter().map(|x| fill_body(x, params)).collect::<Result<_, _>>()?),
        Value::Object(o) => Value::Object(o.iter().map(|(k, x)| Ok((k.clone(), fill_body(x, params)?))).collect::<Result<_, String>>()?),
        other => other.clone(),
    })
}

impl Connections {
    pub fn new(data_dir: &std::path::Path) -> Self {
        // the user's own servers are usually on the LAN or this computer: any address, but only the one each connection names
        let client = Arc::new(GuardedClient::with(guarded_net::os_lookup(), std::sync::Arc::new(|_| false)).expect("a client"));
        let lenient =
            Arc::new(GuardedClient::with_own_certificates(guarded_net::os_lookup(), std::sync::Arc::new(|_| false)).expect("a client"));
        Self {
            file: data_dir.join("connections.json"),
            secrets: data_dir.join("connections-secrets.json"),
            write: Mutex::new(()),
            cache: Mutex::new(HashMap::new()),
            client,
            lenient,
            pinned: Mutex::new(HashMap::new()),
            refused: Mutex::new(HashMap::new()),
            public_client: GuardedClient::new(true).expect("a client"),
            sessions: Mutex::new(HashMap::new()),
        }
    }

    fn all(&self) -> Vec<Saved> {
        crate::store::read_json(&self.file)
            .and_then(|v: Value| v.get("connections").and_then(Value::as_array).cloned())
            .unwrap_or_default()
            .iter()
            .filter_map(Saved::of)
            .collect()
    }

    fn save_all(&self, list: &[Saved]) -> std::io::Result<()> {
        if let Some(dir) = self.file.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let items: Vec<Value> = list.iter().map(Saved::json).collect();
        crate::store::write_atomic(&self.file, json!({ "connections": items }).to_string().as_bytes())
    }

    fn sealed(&self) -> Map<String, Value> {
        crate::key_file::read_secret(&self.secrets, 4 * 1024 * 1024)
            .ok()
            .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
            .and_then(|v| v.as_object().cloned())
            .unwrap_or_default()
    }

    fn save_sealed(&self, map: &Map<String, Value>) -> std::io::Result<()> {
        crate::key_file::write_secret(&self.secrets, Value::Object(map.clone()).to_string().as_bytes())
    }

    fn secret(&self, id: &str) -> Option<String> {
        let sealed = self.sealed().get(id)?.as_str()?.to_string();
        String::from_utf8(crate::vault::open(&sealed)?).ok()
    }

    fn view(&self, c: &Saved) -> Value {
        let mut v = c.json();
        if c.is_snmp() {
            // an SNMP agent shows as it was typed; its USM secret is two passphrases, each said only to be there or not
            v["address"] = json!(c.snmp_address());
            let (auth, privacy) = usm_secret(self.secret(&c.id).as_deref());
            if c.snmp.is_some() {
                v["hasCredential"] = json!(auth.is_some());
                v["hasPrivacy"] = json!(privacy.is_some());
                return v;
            }
        }
        v["hasCredential"] = json!(self.sealed().contains_key(&c.id));
        v
    }

    /// `c` as it is saved now (an edit since a connector took its copy applies), or `c` itself once it is deleted.
    pub fn current(&self, c: &Saved) -> Saved {
        self.find(&c.id).unwrap_or_else(|| c.clone())
    }

    fn find(&self, id: &str) -> Option<Saved> {
        self.all().into_iter().find(|c| c.id == id)
    }

    /// The URL of `path` on connection `c`, as the manifest's `address` says paths are relative ("path": to the address, the
    /// default; "origin": to its origin), on that origin only.
    fn url(c: &Saved, sources: &Value, path: &str) -> Result<url::Url, String> {
        let mut base = c.address.clone();
        if sources.get("address").and_then(Value::as_str) == Some("origin") {
            base.set_path("/");
        } else if !base.path().ends_with('/') {
            let p = format!("{}/", base.path());
            base.set_path(&p);
        }
        base.set_query(None);
        let url = base.join(path).map_err(|e| e.to_string())?;
        if url.origin() != c.address.origin() {
            return Err("a route left the connection's address".into());
        }
        Ok(url)
    }

    /// The client for a request on `c`: one that trusts its saved certificate, one that checks none (the user's last resort), or
    /// the usual one.
    fn client_for(&self, c: &Saved, url: &url::Url) -> Arc<GuardedClient> {
        if url.scheme() == "https" {
            if let Some(pem) = &c.ca {
                let mut pinned = self.pinned.lock().unwrap_or_else(|e| e.into_inner());
                if let Some((held, client)) = pinned.get(&c.id).filter(|(held, _)| held == pem) {
                    let _ = held;
                    return Arc::clone(client);
                }
                if let Ok(client) = GuardedClient::with_root(guarded_net::os_lookup(), std::sync::Arc::new(|_| false), pem) {
                    let client = Arc::new(client);
                    pinned.insert(c.id.clone(), (pem.clone(), Arc::clone(&client)));
                    return client;
                }
            }
            if c.own_certificate {
                return Arc::clone(&self.lenient);
            }
        }
        Arc::clone(&self.client)
    }

    /// One request to `url` on connection `c`'s origin, whatever it answers (no redirect is followed), within the timeout.
    #[allow(clippy::too_many_arguments)]
    async fn send(
        &self,
        c: &Saved,
        method: reqwest::Method,
        url: &url::Url,
        headers: &[(String, String)],
        json: Option<&str>,
        max: usize,
        wait: Duration,
    ) -> Result<guarded_net::Fetched, String> {
        let host = url.host_str().unwrap_or("").to_string();
        let refs: Vec<(&str, &str)> = headers.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
        let client = self.client_for(c, url);
        let request = async {
            client.check_listed(url, &[host]).await?;
            client.request(method, url, &refs, json, max).await
        };
        tokio::time::timeout(wait, request).await.unwrap_or_else(|_| Err("timed out".into()))
    }

    /// A `login` connection's session (made now when there is none, or `fresh`): the header and value its requests carry.
    async fn session(&self, c: &Saved, sources: &Value, login: &Value, key: Option<&str>, fresh: bool) -> Result<(String, String), String> {
        if !fresh {
            let held =
                self.sessions.lock().unwrap_or_else(|e| e.into_inner()).get(&c.id).filter(|(_, _, at)| at.elapsed() < SESSION_FOR).cloned();
            if let Some((name, value, _)) = held {
                return Ok((name, value));
            }
        }
        let key = key.ok_or_else(|| "this connection has no password or key saved".to_string())?;
        // a refused sign-in waits before the next, so a wrong password never locks the account
        if let Some(at) = self.refused.lock().unwrap_or_else(|e| e.into_inner()).get(&c.id).copied() {
            if at.elapsed() < SIGN_IN_BACKOFF {
                return Err(format!("signing in was refused; trying again in {} s", (SIGN_IN_BACKOFF - at.elapsed()).as_secs().max(1)));
            }
        }
        let user = c.username.as_deref().unwrap_or("");
        let path = login.get("path").and_then(Value::as_str).ok_or("the package's login has no path")?;
        let url = Self::url(c, sources, path)?;
        let fields: Vec<(String, String)> = login
            .get("fields")
            .and_then(Value::as_object)
            .map(|f| f.iter().map(|(k, v)| (k.clone(), v.as_str().unwrap_or("").replace("{user}", user).replace("{key}", key))).collect())
            .unwrap_or_default();
        let mut headers = vec![
            ("Accept".to_string(), "application/json".to_string()),
            ("User-Agent".to_string(), format!("InfoPanel-Studio/{}", crate::env::version())),
        ];
        let json_body = login.get("body").and_then(Value::as_str) == Some("json");
        let got = if json_body {
            let body = Value::Object(fields.iter().map(|(k, v)| (k.clone(), json!(v))).collect()).to_string();
            self.send(c, reqwest::Method::POST, &url, &headers, Some(&body), ANSWER_MAX, TIMEOUT).await?
        } else {
            headers.push(("Content-Type".into(), "application/x-www-form-urlencoded".into()));
            let host = url.host_str().unwrap_or("").to_string();
            let client = self.client_for(c, &url);
            let refs: Vec<(&str, &str)> = headers.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
            let pairs: Vec<(&str, &str)> = fields.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
            let call = async {
                client.check_listed(&url, &[host]).await?;
                client.post_form(&url, &refs, &pairs, ANSWER_MAX).await
            };
            tokio::time::timeout(TIMEOUT, call).await.unwrap_or_else(|_| Err("timed out".into()))?
        };
        if !(200..300).contains(&got.status) {
            self.refused.lock().unwrap_or_else(|e| e.into_inner()).insert(c.id.clone(), Instant::now());
            return Err(format!("signing in was refused (HTTP {})", got.status));
        }
        let session = match login.get("session") {
            Some(Value::String(s)) if s == "cookie" => {
                let cookies: Vec<String> = got
                    .headers
                    .get_all("set-cookie")
                    .iter()
                    .filter_map(|v| v.to_str().ok())
                    .filter_map(|v| v.split(';').next().map(|p| p.trim().to_string()))
                    .filter(|p| p.contains('='))
                    .collect();
                if cookies.is_empty() {
                    return Err("signing in gave no session cookie".into());
                }
                ("Cookie".to_string(), cookies.join("; "))
            }
            Some(Value::Object(t)) => {
                let answer: Value = serde_json::from_slice(&got.body).map_err(|_| "signing in didn't answer JSON".to_string())?;
                let pointer = t.get("token").and_then(Value::as_str).unwrap_or("");
                let token = answer
                    .pointer(pointer)
                    .and_then(|v| v.as_str().map(str::to_string))
                    .ok_or_else(|| format!("signing in gave no token at {pointer}"))?;
                let name = t.get("header").and_then(Value::as_str).unwrap_or("Authorization").to_string();
                let format = t.get("format").and_then(Value::as_str).unwrap_or("Bearer {token}");
                (name, format.replace("{token}", &token))
            }
            _ => return Err("the package's login names no session".into()),
        };
        self.sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(c.id.clone(), (session.0.clone(), session.1.clone(), Instant::now()));
        Ok(session)
    }

    /// One request on connection `c`, signed with its credential (a `login` one signed in first, and again once when its session
    /// is refused): the raw answer when it is a 2xx, and the secrets to blank from it; else the status and why.
    async fn signed(&self, c: &Saved, sources: &Value, ask: Ask<'_>) -> Result<(guarded_net::Fetched, Vec<String>), (Option<u16>, String)> {
        let Ask { method, path, body, extra, max, timeout } = ask;
        if c.is_snmp() {
            return Err((None, SNMP_NOT_HTTP.into()));
        }
        let wait = timeout.unwrap_or(TIMEOUT);
        let kind = c.kind.as_deref().and_then(|k| {
            sources.get("types").and_then(Value::as_array).and_then(|ts| ts.iter().find(|t| t.get("id").and_then(Value::as_str) == Some(k)))
        });
        let auth = auth_of(kind.and_then(|t| t.get("auth")).or_else(|| sources.get("auth")));
        let key = self.secret(&c.id);
        let mut url = Self::url(c, sources, path).map_err(|e| (None, e))?;
        let mut headers: Vec<(String, String)> = vec![
            ("Accept".into(), "application/json, image/*".into()),
            ("User-Agent".into(), format!("InfoPanel-Studio/{}", crate::env::version())),
        ];
        headers.extend(extra.iter().cloned());
        let need = |key: &Option<String>| key.clone().ok_or_else(|| (None, "this connection has no API key saved".to_string()));
        match &auth {
            Auth::None | Auth::Login(_) => {}
            Auth::Bearer => headers.push(("Authorization".into(), format!("Bearer {}", need(&key)?))),
            Auth::Basic => {
                let pair = format!("{}:{}", c.username.clone().unwrap_or_default(), need(&key)?);
                headers.push(("Authorization".into(), format!("Basic {}", STANDARD.encode(pair))));
            }
            Auth::Header { name, format } => {
                let value = format.replace("{key}", &need(&key)?).replace("{user}", c.username.as_deref().unwrap_or(""));
                headers.push((name.clone(), value));
            }
            Auth::Query(name) => {
                url.query_pairs_mut().append_pair(name, &need(&key)?);
            }
            Auth::Headers(list) => {
                let k = need(&key)?;
                for (name, format) in list {
                    headers.push((name.clone(), format.replace("{key}", &k).replace("{user}", c.username.as_deref().unwrap_or(""))));
                }
            }
            Auth::File { .. } => {}
        }
        // a string body goes as it is (a connector's form or text); anything else as JSON
        let text = body.map(|b| b.as_str().map_or_else(|| b.to_string(), str::to_string));
        let mut secrets: Vec<String> = key.iter().cloned().collect();
        if let Auth::File { path, origin, headers: list } = &auth {
            if url.origin().ascii_serialization() != *origin {
                return Err((None, format!("this connection's sign-in goes to {origin} only")));
            }
            let json = read_auth_file(path).map_err(|e| (None, e))?;
            for (name, template) in list {
                let value = fill_from_file(template, &json).map_err(|e| (None, e))?;
                secrets.extend(value.rsplit(' ').next().map(str::to_string));
                headers.push((name.clone(), value));
            }
        }
        let got = if let Auth::Login(login) = &auth {
            let mut answer = None;
            for fresh in [false, true] {
                let session = self.session(c, sources, login, key.as_deref(), fresh).await.map_err(|e| (None, e))?;
                secrets.push(session.1.rsplit([' ', '=']).next().unwrap_or("").to_string());
                let mut with = headers.clone();
                with.push(session);
                let g = self.send(c, method.clone(), &url, &with, text.as_deref(), max, wait).await.map_err(|e| (None, e))?;
                if (g.status == 401 || g.status == 403) && !fresh {
                    self.sessions.lock().unwrap_or_else(|e| e.into_inner()).remove(&c.id);
                    continue;
                }
                answer = Some(g);
                break;
            }
            answer.ok_or((None, "signing in didn't hold".to_string()))?
        } else {
            self.send(c, method, &url, &headers, text.as_deref(), max, wait).await.map_err(|e| (None, e))?
        };
        if (300..400).contains(&got.status) {
            return Err((Some(got.status), "the server answered with a redirect, which isn't followed".into()));
        }
        Ok((got, secrets))
    }

    /// The saved connection `id` (for the connector, which signs its fetches through it).
    pub fn saved(&self, id: &str) -> Option<Saved> {
        self.find(id)
    }

    /// A connector's fetch on its connection: signed like a data route, the script's own headers added (never one that carries a
    /// credential or that the client sets), the answer with the secrets blanked: `{ status, headers: { content-type }, text }`.
    #[allow(clippy::too_many_arguments)]
    pub async fn for_connector(
        &self,
        c: &Saved,
        sources: &Value,
        method: reqwest::Method,
        path: &str,
        headers: Option<&Value>,
        body: Option<&Value>,
        timeout: Option<Duration>,
    ) -> Result<Value, String> {
        let extra = script_headers(headers);
        let (got, secrets) =
            self.signed(c, sources, Ask { method, path, body, extra: &extra, max: ANSWER_MAX, timeout }).await.map_err(|(_, e)| e)?;
        Ok(answer_of(&got, &secrets))
    }

    /// A WebSocket on connection `c`: its URL (`path` on it, the query parameter auth added) and the credential headers, for a
    /// connector's socket. A sign-in connection's socket carries its session when one is held.
    pub fn socket_request(&self, c: &Saved, sources: &Value, path: &str) -> Result<(url::Url, Vec<(String, String)>), String> {
        if c.is_snmp() {
            return Err(SNMP_NOT_HTTP.into());
        }
        let mut url = Self::url(c, sources, path)?;
        let kind = c.kind.as_deref().and_then(|k| {
            sources.get("types").and_then(Value::as_array).and_then(|ts| ts.iter().find(|t| t.get("id").and_then(Value::as_str) == Some(k)))
        });
        let auth = auth_of(kind.and_then(|t| t.get("auth")).or_else(|| sources.get("auth")));
        let key = self.secret(&c.id);
        let need = || key.clone().ok_or_else(|| "this connection has no API key saved".to_string());
        let mut headers = vec![("User-Agent".to_string(), format!("InfoPanel-Studio/{}", crate::env::version()))];
        match &auth {
            Auth::None => {}
            Auth::Bearer => headers.push(("Authorization".into(), format!("Bearer {}", need()?))),
            Auth::Basic => {
                let pair = format!("{}:{}", c.username.clone().unwrap_or_default(), need()?);
                headers.push(("Authorization".into(), format!("Basic {}", STANDARD.encode(pair))));
            }
            Auth::Header { name, format } => {
                headers.push((name.clone(), format.replace("{key}", &need()?).replace("{user}", c.username.as_deref().unwrap_or(""))))
            }
            Auth::Query(name) => {
                url.query_pairs_mut().append_pair(name, &need()?);
            }
            Auth::Login(_) => {
                let held = self.sessions.lock().unwrap_or_else(|e| e.into_inner()).get(&c.id).map(|(n, v, _)| (n.clone(), v.clone()));
                headers.extend(held);
            }
            Auth::Headers(list) => {
                let k = need()?;
                for (name, format) in list {
                    headers.push((name.clone(), format.replace("{key}", &k).replace("{user}", c.username.as_deref().unwrap_or(""))));
                }
            }
            Auth::File { path, origin, headers: list } => {
                let http = url.origin().ascii_serialization().replacen("wss://", "https://", 1).replacen("ws://", "http://", 1);
                if http != *origin {
                    return Err(format!("this connection's sign-in goes to {origin} only"));
                }
                let json = read_auth_file(path)?;
                for (name, template) in list {
                    headers.push((name.clone(), fill_from_file(template, &json)?));
                }
            }
        }
        Ok((url, headers))
    }

    /// A live stream or a media file on connection `c` (`streams`, `media`): signed as its socket is, sent as a GET with the
    /// page's `Range`, the answer's body left to the caller to relay as it comes (no size or time limit but the client's own).
    async fn stream_request(&self, c: &Saved, sources: &Value, path: &str, range: Option<&str>) -> Result<reqwest::Response, String> {
        let (url, mut headers) = self.socket_request(c, sources, path)?;
        if let Some(r) = range.filter(|r| r.len() <= 100 && r.starts_with("bytes=")) {
            headers.push(("Range".into(), r.to_string()));
        }
        let refs: Vec<(&str, &str)> = headers.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
        let host = url.host_str().unwrap_or("").to_string();
        let client = self.client_for(c, &url);
        let head = async {
            client.check_listed(&url, &[host]).await?;
            client.send(&url, &refs).await
        };
        tokio::time::timeout(TIMEOUT, head).await.unwrap_or_else(|_| Err("timed out".into()))
    }

    /// Whether a connector's socket to one of its declared hosts may open: the same public-address check its `fetch` gets.
    pub async fn check_public(&self, url: &url::Url) -> Result<(), String> {
        let mut http = url.clone();
        let _ = http.set_scheme(if url.scheme() == "wss" { "https" } else { "http" });
        let host = http.host_str().unwrap_or("").to_string();
        self.public_client.check_listed(&http, &[host]).await
    }

    /// Connection `c`'s saved key, for blanking it out of a connector's socket frames (never handed to the script).
    pub fn secret_of(&self, c: &Saved) -> Option<String> {
        self.secret(&c.id)
    }

    /// An SNMP connection's agent and credentials, as its auth (the type's, else the widget's) says: where to send, who to be,
    /// and the secrets to mask in what comes back. The address is looked up now.
    pub async fn snmp_target(
        &self,
        c: &Saved,
        sources: &Value,
    ) -> Result<(std::net::SocketAddr, crate::snmp::Credentials, Vec<Vec<u8>>), String> {
        use crate::snmp::usm::{AuthProtocol, PrivProtocol};
        if !c.is_snmp() {
            return Err("that connection isn't an SNMP agent".into());
        }
        let addr = crate::snmp::resolve(c.address.host_str().unwrap_or(""), c.address.port().unwrap_or(crate::snmp::PORT)).await?;
        let usm = auth_named(sources, c.kind.as_deref()) == Some("snmp-usm");
        let secret = self.secret(&c.id);
        if !usm {
            let community = secret.filter(|s| !s.is_empty()).ok_or("this connection has no community saved")?;
            return Ok((addr, crate::snmp::Credentials::Community(community.clone().into_bytes()), vec![community.into_bytes()]));
        }
        let user = c.username.clone().filter(|u| !u.is_empty()).ok_or("this connection has no SNMPv3 username saved")?;
        let settings = c.snmp.clone().unwrap_or(Value::Null);
        let level = settings.get("level").and_then(Value::as_str).unwrap_or("authPriv");
        let (auth_pass, priv_pass) = usm_secret(secret.as_deref());
        let auth = if level == "noAuthNoPriv" {
            None
        } else {
            let proto = settings
                .get("auth")
                .and_then(Value::as_str)
                .and_then(AuthProtocol::of)
                .ok_or("this connection names no authentication protocol")?;
            Some((proto, auth_pass.clone().ok_or("this connection has no authentication passphrase saved")?.into_bytes()))
        };
        let privacy = if level == "authPriv" {
            let proto = settings
                .get("priv")
                .and_then(Value::as_str)
                .and_then(PrivProtocol::of)
                .ok_or("this connection names no privacy protocol")?;
            Some((proto, priv_pass.clone().ok_or("this connection has no privacy passphrase saved")?.into_bytes()))
        } else {
            None
        };
        let secrets = [auth_pass, priv_pass].into_iter().flatten().map(String::into_bytes).collect();
        Ok((addr, crate::snmp::Credentials::Usm { user: user.into_bytes(), auth, privacy }, secrets))
    }

    /// A connector's fetch on one of its declared hosts: unsigned, public addresses only, no redirects, 15 s, 1 MiB.
    pub async fn public(
        &self,
        method: reqwest::Method,
        url: &url::Url,
        headers: Option<&Value>,
        body: Option<&Value>,
        timeout: Option<Duration>,
    ) -> Result<Value, String> {
        let mut all = vec![
            ("Accept".to_string(), "application/json".to_string()),
            ("User-Agent".to_string(), format!("InfoPanel-Studio/{}", crate::env::version())),
        ];
        all.extend(script_headers(headers));
        let refs: Vec<(&str, &str)> = all.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
        let text = body.map(|b| b.as_str().map_or_else(|| b.to_string(), str::to_string));
        let host = url.host_str().unwrap_or("").to_string();
        let call = async {
            self.public_client.check_listed(url, &[host]).await?;
            self.public_client.request(method, url, &refs, text.as_deref(), ANSWER_MAX).await
        };
        let got = tokio::time::timeout(timeout.unwrap_or(TIMEOUT), call).await.unwrap_or_else(|_| Err("timed out".into()))?;
        if (300..400).contains(&got.status) {
            return Err("the host answered with a redirect, which isn't followed".into());
        }
        Ok(answer_of(&got, &[]))
    }

    /// One request on connection `c`: the answer's JSON (any 2xx), with the credential and a session token blanked.
    async fn call(&self, c: &Saved, sources: &Value, method: reqwest::Method, path: &str, body: Option<&Value>) -> Value {
        let at = jiff::Timestamp::now().to_string();
        let fail = |status: Option<u16>, message: String| json!({ "ok": false, "status": status, "error": message, "at": at });
        let (got, secrets) = match self.signed(c, sources, Ask { method, path, body, extra: &[], max: ANSWER_MAX, timeout: None }).await {
            Ok(done) => done,
            Err((status, why)) => return fail(status, why),
        };
        if !(200..300).contains(&got.status) {
            return fail(Some(got.status), format!("HTTP {}", got.status));
        }
        let mut answer = String::from_utf8_lossy(&got.body).into_owned();
        for k in secrets.iter().filter(|k| k.len() >= SCRUB_MIN) {
            answer = answer.replace(k.as_str(), "•••");
        }
        let parsed = if answer.trim().is_empty() { Ok(Value::Null) } else { serde_json::from_str::<Value>(&answer) };
        match parsed {
            Ok(v) => json!({ "ok": true, "status": got.status, "json": v, "at": at }),
            Err(_) => fail(Some(got.status), "the answer isn't JSON".into()),
        }
    }
}

const SNMP_NOT_HTTP: &str = "an SNMP connection is an agent, read with connector.snmp: it takes no HTTP request";

/// Whether a manifest's `sources` are SNMP agents.
pub fn is_snmp_sources(sources: &Value) -> bool {
    sources.get("protocol").and_then(Value::as_str) == Some("snmp")
}

/// The named auth a connection of type `kind` uses (the type's, else the widget's).
fn auth_named<'a>(sources: &'a Value, kind: Option<&str>) -> Option<&'a str> {
    let t = kind.and_then(|k| sources.get("types").and_then(Value::as_array)?.iter().find(|t| t["id"] == k));
    t.and_then(|t| t.get("auth")).or_else(|| sources.get("auth")).and_then(Value::as_str)
}

/// An SNMPv3 connection's sealed secret: its authentication and privacy passphrases.
fn usm_secret(secret: Option<&str>) -> (Option<String>, Option<String>) {
    let v: Value = secret.and_then(|s| serde_json::from_str(s).ok()).unwrap_or(Value::Null);
    let get = |k: &str| v.get(k).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
    (get("auth"), get("priv"))
}

/// A connector's own request headers, without any that carry a credential or that the client sets itself.
fn script_headers(headers: Option<&Value>) -> Vec<(String, String)> {
    const KEPT_OUT: [&str; 9] =
        ["authorization", "cookie", "host", "content-length", "transfer-encoding", "connection", "proxy-authorization", "upgrade", "te"];
    headers
        .and_then(Value::as_object)
        .map(|h| {
            h.iter()
                .filter(|(k, v)| {
                    v.is_string()
                        && k.len() <= 64
                        && k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
                        && !KEPT_OUT.contains(&k.to_ascii_lowercase().as_str())
                })
                .take(16)
                .map(|(k, v)| (k.clone(), v.as_str().unwrap_or("").chars().take(1024).collect()))
                .collect()
        })
        .unwrap_or_default()
}

/// An answer as a connector sees it, with `secrets` blanked.
fn answer_of(got: &guarded_net::Fetched, secrets: &[String]) -> Value {
    let scrub = |mut text: String| {
        for k in secrets.iter().filter(|k| k.len() >= SCRUB_MIN) {
            text = text.replace(k.as_str(), "•••");
        }
        text
    };
    // every header, its value blanked like the body (a server can echo a key in a header too)
    let mut headers = Map::new();
    for (name, value) in &got.headers {
        if let Ok(v) = value.to_str() {
            headers.insert(name.as_str().to_ascii_lowercase(), json!(scrub(v.to_string())));
        }
    }
    match String::from_utf8(got.body.clone()) {
        Ok(text) => json!({ "status": got.status, "headers": headers, "text": scrub(text) }),
        // a picture or other bytes: as base64 (the prelude's arrayBuffer)
        Err(_) => json!({ "status": got.status, "headers": headers, "base64": STANDARD.encode(&got.body) }),
    }
}

/// The package's manifest, when it runs and declares `sources`.
fn sourced(app: &App, package: &str) -> Result<Value, Box<Response<Body>>> {
    if !crate::packages::is_package_id(package) {
        return Err(Box::new(error(400, "not a package id")));
    }
    let m = app
        .packages
        .runnable_manifest(package, &crate::packages::ring_of(app))
        .map_err(|e| Box::new(error(503, e.to_string())))?
        .ok_or_else(|| Box::new(error(404, format!("{package} isn't installed, or doesn't run"))))?;
    if m.get("sources").is_none() && m.get("connector").is_none() {
        return Err(Box::new(error(400, format!("{package} declares no sources or connector"))));
    }
    Ok(m)
}

async fn body_json(req: &mut Req) -> Result<Value, Box<Response<Body>>> {
    let text = req.read_body(BODY_MAX).await.map_err(|_| Box::new(http::closing(http::text(413, "the body is too large"))))?;
    Ok(if text.trim().is_empty() { json!({}) } else { serde_json::from_str(&text).unwrap_or(Value::Null) })
}

async fn handle_save(app: &App, req: &mut Req) -> std::io::Result<Response<Body>> {
    let c = &app.connections;
    let b = match body_json(req).await {
        Ok(b) => b,
        Err(r) => return Ok(*r),
    };
    let s = |k: &str, max: usize| b.get(k).and_then(Value::as_str).map(|v| v.trim().chars().take(max).collect::<String>());
    let Some(package) = s("package", 90) else { return Ok(error(400, "send { package, name, address, ... }")) };
    let manifest = match sourced(app, &package) {
        Ok(m) => m,
        Err(r) => return Ok(*r),
    };
    let snmp = is_snmp_sources(&manifest["sources"]);
    let typed = s("address", 2000).unwrap_or_default();
    let address = if snmp {
        match crate::snmp::parse_address(&typed)
            .and_then(|(h, p)| url::Url::parse(&format!("snmp://{h}:{p}")).map_err(|_| "the address isn't host[:port]".into()))
        {
            Ok(a) => a,
            Err(e) => return Ok(error(400, e)),
        }
    } else {
        match address_of(&typed) {
            Ok(a) => a,
            Err(e) => return Ok(error(400, e)),
        }
    };
    let kind = s("type", 64).filter(|t| !t.is_empty());
    if let Some(k) = &kind {
        let known = manifest["sources"].get("types").and_then(Value::as_array).is_some_and(|ts| ts.iter().any(|t| t["id"] == k.as_str()));
        if !known {
            return Ok(error(400, format!("{package} has no connection type {k}")));
        }
    }
    let usm = snmp && auth_named(&manifest["sources"], kind.as_deref()) == Some("snmp-usm");
    // an SNMPv3 user's level and protocols, checked against what this app speaks
    let security = if usm {
        let sec = b.get("snmp").cloned().unwrap_or(Value::Null);
        let level = sec.get("level").and_then(Value::as_str).unwrap_or("authPriv");
        if !["noAuthNoPriv", "authNoPriv", "authPriv"].contains(&level) {
            return Ok(error(400, "the security level is noAuthNoPriv, authNoPriv or authPriv"));
        }
        let auth = sec.get("auth").and_then(Value::as_str).filter(|_| level != "noAuthNoPriv");
        let privacy = sec.get("priv").and_then(Value::as_str).filter(|_| level == "authPriv");
        if level != "noAuthNoPriv" && auth.and_then(crate::snmp::usm::AuthProtocol::of).is_none() {
            return Ok(error(400, "the authentication protocol is MD5, SHA-1, SHA-224, SHA-256, SHA-384 or SHA-512"));
        }
        if level == "authPriv" && privacy.and_then(crate::snmp::usm::PrivProtocol::of).is_none() {
            return Ok(error(400, "the privacy protocol is DES, AES-128, AES-192 or AES-256"));
        }
        let user = s("username", 200).unwrap_or_default();
        if user.is_empty() || user.len() > 32 {
            return Ok(error(400, "an SNMPv3 connection needs its username (up to 32 characters)"));
        }
        Some(json!({ "level": level, "auth": auth, "priv": privacy }))
    } else {
        None
    };
    let _held = c.write.lock().unwrap_or_else(|e| e.into_inner());
    let mut list = c.all();
    let id =
        s("id", 64).filter(|i| list.iter().any(|x| &x.id == i && x.package == package)).unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    // left empty, it is the server's own name when the manifest says where the connector reports it, else the host
    let server_named = manifest["displayName"]["serverField"].is_string() && manifest.get("connector").is_some();
    let name =
        s("name", 60).filter(|n| !n.is_empty() || server_named).unwrap_or_else(|| address.host_str().unwrap_or("Connection").to_string());
    let own_certificate = !snmp && b.get("ownCertificate").and_then(Value::as_bool).unwrap_or(false);
    // the server's certificate, pasted as PEM: kept when the form sends none, removed with null
    let previous = list.iter().find(|x| x.id == id).and_then(|x| x.ca.clone());
    let ca = match b.get("ca") {
        Some(Value::String(pem)) if !pem.trim().is_empty() => {
            let pem = pem.trim().to_string();
            if pem.len() > 16 * 1024
                || !pem.contains("-----BEGIN CERTIFICATE-----")
                || reqwest::Certificate::from_pem(pem.as_bytes()).is_err()
            {
                return Ok(error(400, "the certificate isn't a PEM certificate (-----BEGIN CERTIFICATE-----)"));
            }
            Some(pem)
        }
        Some(Value::Null) | Some(Value::String(_)) => None,
        _ => previous,
    };
    let ca = ca.filter(|_| !snmp);
    // an SNMPv3 user's two passphrases, sealed together: each kept when the form sends none, removed with null
    let usm_sealed = if let Some(sec) = &security {
        let held = usm_secret(c.secret(&id).as_deref());
        let pick = |field: &str, held: Option<String>| match b.get(field) {
            Some(Value::String(v)) if !v.is_empty() => Ok(Some(v.clone())),
            Some(Value::Null) => Ok(None),
            _ => Ok::<_, String>(held),
        };
        let (auth, privacy) = match (pick("credential", held.0), pick("privacy", held.1)) {
            (Ok(a), Ok(p)) => (a, p),
            _ => unreachable!(),
        };
        for p in [&auth, &privacy].into_iter().flatten() {
            if p.len() < 8 || p.len() > 256 {
                return Ok(error(400, "an SNMPv3 passphrase is 8–256 characters"));
            }
        }
        if sec["level"] != "noAuthNoPriv" && auth.is_none() {
            return Ok(error(400, "this security level needs the authentication passphrase"));
        }
        if sec["level"] == "authPriv" && privacy.is_none() {
            return Ok(error(400, "this security level needs the privacy passphrase"));
        }
        Some(json!({ "auth": auth, "priv": privacy }).to_string())
    } else {
        None
    };
    let saved = Saved {
        id: id.clone(),
        package,
        kind,
        name,
        address,
        username: s("username", 200).filter(|u| !u.is_empty()),
        own_certificate,
        ca,
        snmp: security,
    };
    list.retain(|x| x.id != id);
    if list.len() >= CONNECTIONS_MAX {
        return Ok(error(413, format!("{CONNECTIONS_MAX} connections are saved; remove one first")));
    }
    list.push(saved.clone());
    c.save_all(&list)?;
    if let Some(sealed_text) = usm_sealed {
        let mut sealed = c.sealed();
        sealed.insert(id.clone(), json!(crate::vault::seal(sealed_text.as_bytes())?));
        c.save_sealed(&sealed)?;
    } else {
        match b.get("credential") {
            Some(Value::String(secret)) if !secret.is_empty() => {
                if secret.len() > 4096 {
                    return Ok(error(400, "the key is too long"));
                }
                let mut sealed = c.sealed();
                sealed.insert(id.clone(), json!(crate::vault::seal(secret.as_bytes())?));
                c.save_sealed(&sealed)?;
            }
            Some(Value::Null) => {
                let mut sealed = c.sealed();
                if sealed.remove(&id).is_some() {
                    c.save_sealed(&sealed)?;
                }
            }
            _ => {}
        }
    }
    c.cache.lock().unwrap_or_else(|e| e.into_inner()).retain(|(cid, _), _| *cid != id);
    // a changed address or password signs in again, at once
    c.sessions.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
    c.refused.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
    Ok(http::json(200, &c.view(&saved)))
}

async fn handle_test(app: &App, id: &str) -> Response<Body> {
    let c = &app.connections;
    let Some(conn) = c.find(id) else { return error(404, "no such connection") };
    let manifest = match sourced(app, &conn.package) {
        Ok(m) => m,
        Err(r) => return *r,
    };
    let sources = &manifest["sources"];
    if conn.is_snmp() {
        // an agent's Test reads its system group, whatever subtrees the widget reads
        let got = match c.snmp_target(&conn, sources).await {
            Ok((addr, creds, secrets)) => crate::snmp::system(addr, &creds, &secrets).await,
            Err(e) => Err(e),
        };
        return http::json(
            200,
            &match got {
                Ok(system) => json!({ "ok": true, "results": [{ "path": "1.3.6.1.2.1.1", "ok": true }], "system": system }),
                Err(e) => json!({ "ok": false, "results": [{ "path": "1.3.6.1.2.1.1", "ok": false, "error": e }] }),
            },
        );
    }
    let kind = conn.kind.as_deref().and_then(|k| sources.get("types").and_then(Value::as_array)?.iter().find(|t| t["id"] == k).cloned());
    let tests: Vec<String> = kind
        .as_ref()
        .and_then(|t| t.get("test"))
        .or_else(|| sources.get("test"))
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|t| t.as_str().map(str::to_string)).collect())
        .unwrap_or_default();
    // no test routes: the first data route stands in
    let tests = if tests.is_empty() {
        manifest
            .get("data")
            .and_then(Value::as_array)
            .and_then(|d| d.first())
            .and_then(|d| d["path"].as_str())
            .map(|p| vec![p.to_string()])
            .unwrap_or_default()
    } else {
        tests
    };
    let mut results = Vec::new();
    for path in &tests {
        let got = c.call(&conn, sources, reqwest::Method::GET, path, None).await;
        results.push(json!({ "path": path, "ok": got["ok"], "status": got["status"], "error": got["error"] }));
    }
    let ok = !results.is_empty() && results.iter().all(|r| r["ok"] == true);
    http::json(200, &json!({ "ok": ok, "results": results }))
}

async fn handle_routes(app: &App, package: &str, connection: Option<String>) -> Response<Body> {
    let c = &app.connections;
    let manifest = match sourced(app, package) {
        Ok(m) => m,
        Err(r) => return *r,
    };
    if manifest.get("connector").is_some() {
        // a connector's emits are its routes; a package with sources needs its connection, one without runs on its hosts alone
        // one instance serves the placement's connections together: `connection` may list several, comma-separated, in order
        let ids: Vec<String> = connection
            .unwrap_or_default()
            .split(',')
            .filter(|id| c.find(id).is_some_and(|x| x.package == package))
            .map(str::to_string)
            .collect();
        if manifest.get("sources").is_some() && ids.is_empty() {
            return error(404, "no such connection for this package");
        }
        let first = ids.first().and_then(|id| c.find(id));
        let routes = crate::connector::sources(app, package, &ids, &manifest);
        // the user's name for it, else the server's own (`displayName.serverField` in what the connector emits), else its host
        let name = first.map(|x| {
            if !x.name.is_empty() {
                return x.name.clone();
            }
            let field = manifest["displayName"]["serverField"].as_str().unwrap_or("");
            let own = (!field.is_empty())
                .then(|| field.split('.').try_fold(&routes["connector"]["json"], |v, k| v.get(k)))
                .flatten()
                .and_then(Value::as_str)
                .map(|s| s.chars().filter(|c| !c.is_control()).take(60).collect::<String>())
                .filter(|s| !s.trim().is_empty());
            own.unwrap_or_else(|| x.address.host_str().unwrap_or("Connection").to_string())
        });
        let mut reply = http::json(200, &json!({ "routes": routes, "connection": { "name": name } }));
        reply.headers_mut().insert("Cache-Control", axum::http::HeaderValue::from_static("no-store"));
        return reply;
    }
    let Some(conn) = connection.and_then(|id| c.find(&id)).filter(|x| x.package == package) else {
        return error(404, "no such connection for this package");
    };
    let mut routes = Map::new();
    for d in manifest.get("data").and_then(Value::as_array).cloned().unwrap_or_default() {
        let (Some(rid), Some(path)) = (d["id"].as_str(), d["path"].as_str()) else { continue };
        let every = Duration::from_secs(d["every"].as_u64().unwrap_or(5).clamp(2, 3600));
        let key = (conn.id.clone(), rid.to_string());
        let hit =
            c.cache.lock().unwrap_or_else(|e| e.into_inner()).get(&key).filter(|(at, _)| at.elapsed() < every).map(|(_, v)| v.clone());
        let v = match hit {
            Some(v) => v,
            None => {
                let v = c.call(&conn, &manifest["sources"], reqwest::Method::GET, path, None).await;
                c.cache.lock().unwrap_or_else(|e| e.into_inner()).insert(key, (Instant::now(), v.clone()));
                v
            }
        };
        routes.insert(rid.to_string(), v);
    }
    // the connection's name, for a widget that shows several (`ctx.connections`)
    let mut reply = http::json(200, &json!({ "routes": routes, "connection": { "name": conn.name } }));
    reply.headers_mut().insert("Cache-Control", axum::http::HeaderValue::from_static("no-store"));
    reply
}

async fn handle_action(app: &App, package: &str, action: &str, req: &mut Req) -> Response<Body> {
    let c = &app.connections;
    let manifest = match sourced(app, package) {
        Ok(m) => m,
        Err(r) => return *r,
    };
    if manifest.get("connector").is_some() {
        let ids: Vec<String> = req
            .query("connection")
            .unwrap_or_default()
            .split(',')
            .filter(|id| c.find(id).is_some_and(|x| x.package == package))
            .map(str::to_string)
            .collect();
        if manifest.get("sources").is_some() && ids.is_empty() {
            return error(404, "no such connection for this package");
        }
        let b = match body_json(req).await {
            Ok(b) => b,
            Err(r) => return *r,
        };
        let params = b.get("params").cloned().filter(Value::is_object).unwrap_or(json!({}));
        let got = crate::connector::command(app, package, &ids, &manifest, action, params).await;
        return http::json(if got["ok"] == true { 200 } else { 502 }, &got);
    }
    let Some(conn) = req.query("connection").and_then(|id| c.find(&id)).filter(|x| x.package == package) else {
        return error(404, "no such connection for this package");
    };
    let Some(a) = manifest.get("actions").and_then(Value::as_array).and_then(|a| a.iter().find(|x| x["id"] == action)).cloned() else {
        return error(404, format!("{package} has no action {action}"));
    };
    let b = match body_json(req).await {
        Ok(b) => b,
        Err(r) => return *r,
    };
    let params = b.get("params").and_then(Value::as_object).cloned().unwrap_or_default();
    let path = match fill(a["path"].as_str().unwrap_or(""), &params, true) {
        Ok(p) => p,
        Err(e) => return error(400, e),
    };
    let body = match a.get("body").map(|t| fill_body(t, &params)).transpose() {
        Ok(b) => b,
        Err(e) => return error(400, e),
    };
    let method = match a["method"].as_str() {
        Some("PUT") => reqwest::Method::PUT,
        Some("DELETE") => reqwest::Method::DELETE,
        _ => reqwest::Method::POST,
    };
    let got = c.call(&conn, &manifest["sources"], method, &path, body.as_ref()).await;
    // what the routes said may have changed: read them again next time
    c.cache.lock().unwrap_or_else(|e| e.into_inner()).retain(|(cid, _), _| *cid != conn.id);
    http::json(if got["ok"] == true { 200 } else { 502 }, &got)
}

/// Whether `path` (no query) matches a manifest `images` pattern: the same segments, `*` matching within one segment.
fn image_allowed(patterns: &[String], path: &str) -> bool {
    let segs: Vec<&str> = path.split('/').collect();
    if segs.iter().any(|s| s.is_empty() || *s == "." || *s == "..") {
        return false;
    }
    patterns.iter().any(|pat| {
        let ps: Vec<&str> = pat.split('?').next().unwrap_or("").split('/').collect();
        ps.len() == segs.len() && ps.iter().zip(&segs).all(|(p, s)| segment_matches(p, s))
    })
}

/// One segment against a pattern segment where `*` is any run of characters (none of them `/`).
fn segment_matches(pattern: &str, segment: &str) -> bool {
    let parts: Vec<&str> = pattern.split('*').collect();
    if parts.len() == 1 {
        return pattern == segment;
    }
    let (first, last) = (parts[0], parts[parts.len() - 1]);
    if !segment.starts_with(first) || !segment.ends_with(last) || segment.len() < first.len() + last.len() {
        return false;
    }
    let mut rest = &segment[first.len()..segment.len() - last.len()];
    for mid in &parts[1..parts.len() - 1] {
        match rest.find(mid) {
            Some(i) => rest = &rest[i + mid.len()..],
            None => return false,
        }
    }
    true
}

/// An image the widget names (`source:<path>` on its connection, or `source:https://…` on one of its connector's hosts), when the
/// manifest's `images` patterns allow it and it asks for the `images` permission: PNG, JPEG, WebP or GIF only (an SVG is a
/// document), at most 4 MiB, cached by the page briefly. A URL is fetched without a credential, through the guarded client.
async fn handle_image(app: &App, package: &str, connection: Option<String>, path: Option<String>) -> Response<Body> {
    let c = &app.connections;
    let manifest = match sourced(app, package) {
        Ok(m) => m,
        Err(r) => return *r,
    };
    let asks = manifest.get("permissions").and_then(Value::as_array).is_some_and(|p| p.iter().any(|x| x == "images"));
    let patterns: Vec<String> = manifest
        .get("images")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
        .unwrap_or_default();
    let Some(path) = path.filter(|p| p.len() <= 600) else {
        return error(400, "send ?path=<the image's path on the connection, or its https:// URL>");
    };
    let got = if let Some(rest) = path.strip_prefix("https://") {
        let Ok(url) = url::Url::parse(&path) else { return error(400, "that isn't a URL") };
        let origin = url.origin().ascii_serialization();
        let hosts: Vec<String> = manifest["connector"]["hosts"]
            .as_array()
            .map(|a| a.iter().filter_map(|h| h.as_str().map(|h| h.trim_end_matches('/').to_string())).collect())
            .unwrap_or_default();
        let bare = format!("https://{}", rest.split(['?', '#']).next().unwrap_or(""));
        let by_url: Vec<String> = patterns.iter().filter_map(|p| p.strip_prefix("https://").map(str::to_string)).collect();
        let tail = bare.trim_start_matches("https://");
        if !asks || !hosts.contains(&origin) || !image_allowed(&by_url, tail) {
            return error(403, format!("{package} may not load {bare}: not one of its images URLs on its hosts"));
        }
        let host = url.host_str().unwrap_or("").to_string();
        let call = async {
            c.public_client.check_listed(&url, &[host]).await?;
            c.public_client.request(reqwest::Method::GET, &url, &[("Accept", "image/*")], None, IMAGE_MAX).await
        };
        match tokio::time::timeout(TIMEOUT, call).await.unwrap_or_else(|_| Err("timed out".into())) {
            Ok(f) => Ok(f),
            Err(e) => Err((None, e)),
        }
    } else {
        if path.contains("//") || path.starts_with('/') {
            return error(400, "send ?path=<the image's path on the connection, or its https:// URL>");
        }
        let bare = path.split('?').next().unwrap_or("");
        let routes: Vec<String> = patterns.iter().filter(|p| !p.starts_with("https://")).cloned().collect();
        if !asks || !image_allowed(&routes, bare) {
            return error(403, format!("{package} may not load {bare}: not one of its images routes"));
        }
        let Some(conn) = connection.and_then(|id| c.find(&id)).filter(|x| x.package == package) else {
            return error(404, "no such connection for this package");
        };
        c.signed(
            &conn,
            &manifest["sources"],
            Ask { method: reqwest::Method::GET, path: &path, body: None, extra: &[], max: IMAGE_MAX, timeout: None },
        )
        .await
        .map(|(f, _)| f)
    };
    match got {
        Err((_, why)) => error(502, why),
        Ok(got) if !(200..300).contains(&got.status) => error(if got.status == 404 { 404 } else { 502 }, format!("HTTP {}", got.status)),
        Ok(got) => {
            let kind = got
                .headers
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .split(';')
                .next()
                .unwrap_or("")
                .trim()
                .to_ascii_lowercase();
            if !["image/png", "image/jpeg", "image/webp", "image/gif"].contains(&kind.as_str()) {
                return error(415, format!("the answer is {kind}, not a picture"));
            }
            Response::builder()
                .status(200)
                .header("Content-Type", kind)
                .header("Cache-Control", "private, max-age=300")
                .header("X-Content-Type-Options", "nosniff")
                .header("Content-Security-Policy", "default-src 'none'; sandbox")
                .body(Body::from(got.body))
                .unwrap_or_default()
        }
    }
}

/// Relays open at once (live streams and media files together): each holds one until its answer ends or the page lets go.
const RELAYS_MAX: usize = 8;
static RELAYS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(RELAYS_MAX);

/// What a relay may answer: video, audio, a JPEG (a snapshot) or an MJPEG stream; never a document.
fn relayable(kind: &str) -> bool {
    kind.starts_with("video/")
        || kind.starts_with("audio/")
        || kind == "image/jpeg"
        || kind == "multipart/x-mixed-replace"
        || kind == "application/octet-stream"
}

/// A `video` node's source: `stream:<id>?name=value` (the manifest's `streams`, its `{name}`s filled, the `stream` permission) or
/// `media:<path>` (a file the `media` patterns allow, the `media` permission), on the placement's connection, relayed as it comes
/// with the page's `Range` (so a clip can seek). The credential stays here; the answer must be video, audio or a JPEG.
/// The request's parts a relay reads (taken before any await: a `Req` doesn't cross one).
struct RelayAsk {
    search: String,
    connection: Option<String>,
    path: Option<String>,
    range: Option<String>,
}

impl RelayAsk {
    fn of(req: &Req) -> Self {
        RelayAsk { search: req.search.clone(), connection: req.query("connection"), path: req.query("path"), range: req.header("range") }
    }
}

async fn handle_relay(app: &App, package: &str, what: &str, req: RelayAsk) -> Response<Body> {
    let c = &app.connections;
    let manifest = match sourced(app, package) {
        Ok(m) => m,
        Err(r) => return *r,
    };
    let has = |p: &str| manifest.get("permissions").and_then(Value::as_array).is_some_and(|l| l.iter().any(|x| x == p));
    let path = if let Some(id) = what.strip_prefix("stream/") {
        let Some(stream) = manifest["streams"].as_array().and_then(|l| l.iter().find(|s| s["id"] == id)) else {
            return error(404, format!("{package} has no stream {id}"));
        };
        if !has("stream") {
            return error(403, format!("{package} may not relay streams: it doesn't ask for the stream permission"));
        }
        if stream["transport"] == "websocket" {
            return error(501, "a websocket stream plays through its connector's socket, not this relay");
        }
        let query = req.search.strip_prefix('?').unwrap_or(&req.search);
        let params: Map<String, Value> = url::form_urlencoded::parse(query.as_bytes())
            .filter(|(k, _)| k != "connection")
            .map(|(k, v)| (k.into_owned(), Value::String(v.into_owned())))
            .collect();
        match fill(stream["path"].as_str().unwrap_or(""), &params, true) {
            Ok(p) => p,
            Err(e) => return error(400, e),
        }
    } else if let Some(url_text) = req.path.clone().filter(|p| p.starts_with("https://") && p.len() <= 600) {
        // a file on one of the connector's hosts: no connection, no credential, the guarded public client
        let Ok(url) = url::Url::parse(&url_text) else { return error(400, "that isn't a URL") };
        let origin = url.origin().ascii_serialization();
        let hosts: Vec<String> = manifest["connector"]["hosts"]
            .as_array()
            .map(|a| a.iter().filter_map(|h| h.as_str().map(|h| h.trim_end_matches('/').to_string())).collect())
            .unwrap_or_default();
        let by_url: Vec<String> = manifest["media"]
            .as_array()
            .map(|a| a.iter().filter_map(|x| x.as_str().and_then(|x| x.strip_prefix("https://")).map(str::to_string)).collect())
            .unwrap_or_default();
        let tail = format!("{}{}", url.host_str().unwrap_or(""), url.path());
        if !has("media") || !hosts.contains(&origin) || !image_allowed(&by_url, &tail) {
            return error(403, format!("{package} may not play {origin}{}: not one of its media URLs on its hosts", url.path()));
        }
        let Ok(permit) = RELAYS.try_acquire() else {
            return error(503, format!("{RELAYS_MAX} streams are playing; stop one first"));
        };
        let mut headers: Vec<(&str, &str)> = vec![("User-Agent", "InfoPanel-Studio")];
        let range = req.range.clone().filter(|r| r.len() <= 100 && r.starts_with("bytes="));
        if let Some(r) = range.as_deref() {
            headers.push(("Range", r));
        }
        let host = url.host_str().unwrap_or("").to_string();
        let head = async {
            c.public_client.check_listed(&url, &[host]).await?;
            c.public_client.send(&url, &headers).await
        };
        return match tokio::time::timeout(TIMEOUT, head).await.unwrap_or_else(|_| Err("timed out".into())) {
            Ok(got) => relay_answer(got, permit),
            Err(e) => error(502, e),
        };
    } else {
        let Some(path) = req.path.clone().filter(|p| p.len() <= 400 && !p.contains("//") && !p.starts_with('/') && !p.contains(".."))
        else {
            return error(400, "send ?path=<the file's path on the connection>");
        };
        let patterns: Vec<String> =
            manifest["media"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default();
        if !has("media") || !image_allowed(&patterns, path.split('?').next().unwrap_or("")) {
            return error(403, format!("{package} may not play {path}: not one of its media routes"));
        }
        path
    };
    let Some(conn) = req.connection.clone().and_then(|id| c.find(&id)).filter(|x| x.package == package) else {
        return error(404, "no such connection for this package");
    };
    let Ok(permit) = RELAYS.try_acquire() else {
        return error(503, format!("{RELAYS_MAX} streams are playing; stop one first"));
    };
    let range = req.range.clone();
    match c.stream_request(&conn, &manifest["sources"], &path, range.as_deref()).await {
        Ok(got) => relay_answer(got, permit),
        Err(e) => error(502, e),
    }
}

/// A relay's answer to the page: its status, type and range headers, and its body as it comes, holding `permit` until it ends.
fn relay_answer(mut got: reqwest::Response, permit: tokio::sync::SemaphorePermit<'static>) -> Response<Body> {
    let status = got.status().as_u16();
    if !(200..300).contains(&status) {
        return error(if status == 404 { 404 } else { 502 }, format!("HTTP {status}"));
    }
    let kind = got.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let bare = kind.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    if !relayable(&bare) {
        return error(415, format!("the answer is {bare}, not video, audio or a picture"));
    }
    let mut out = Response::builder()
        .status(status)
        .header("Content-Type", kind.as_str())
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Security-Policy", "default-src 'none'; sandbox");
    for h in ["content-length", "content-range", "accept-ranges"] {
        if let Some(v) = got.headers().get(h).cloned() {
            out = out.header(h, v);
        }
    }
    // the body as it comes, holding the relay's permit until it ends (or the page stops reading)
    let body = futures_util::stream::unfold((got_body(&mut got), Some(permit)), |(mut src, permit)| async move {
        match src.chunk().await {
            Ok(Some(bytes)) => Some((Ok::<_, std::io::Error>(bytes), (src, permit))),
            _ => None,
        }
    });
    out.body(Body::from_stream(body)).unwrap_or_default()
}

/// The answer, moved out for its body to be read chunk by chunk.
fn got_body(got: &mut reqwest::Response) -> reqwest::Response {
    std::mem::replace(got, reqwest::Response::from(axum::http::Response::new(reqwest::Body::from(Vec::<u8>::new()))))
}

/// /api/connections and /api/sources, and below.
pub async fn handle(app: &App, mut req: Req) -> std::io::Result<Response<Body>> {
    let path = req.path.clone();
    let write = matches!(req.method, Method::POST | Method::DELETE | Method::PUT);
    if write {
        if let Some(refusal) = app.packages.write_refusal(&req) {
            return Ok(http::text(403, refusal));
        }
    }
    let c = &app.connections;
    if path == "/api/connections" {
        return match req.method {
            Method::GET => {
                let package = req.query("package").unwrap_or_default();
                let list: Vec<Value> = c.all().iter().filter(|x| package.is_empty() || x.package == package).map(|x| c.view(x)).collect();
                Ok(http::json(200, &Value::Array(list)))
            }
            Method::POST => handle_save(app, &mut req).await,
            _ => Ok(http::empty(405)),
        };
    }
    if let Some(rest) = path.strip_prefix("/api/connections/") {
        let (id, tail) = rest.split_once('/').map_or((rest, ""), |(a, b)| (a, b));
        let id = id.to_string();
        return match (&req.method, tail) {
            (&Method::DELETE, "") => {
                let _held = c.write.lock().unwrap_or_else(|e| e.into_inner());
                let list: Vec<Saved> = c.all().into_iter().filter(|x| x.id != id).collect();
                c.save_all(&list)?;
                let mut sealed = c.sealed();
                if sealed.remove(&id).is_some() {
                    c.save_sealed(&sealed)?;
                }
                c.cache.lock().unwrap_or_else(|e| e.into_inner()).retain(|(cid, _), _| *cid != id);
                c.sessions.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
                Ok(http::empty(204))
            }
            (&Method::POST, "test") => Ok(handle_test(app, &id).await),
            _ => Ok(http::empty(405)),
        };
    }
    if let Some(rest) = path.strip_prefix("/api/sources/") {
        let parts: Vec<String> = rest.split('/').map(str::to_string).collect();
        return match (&req.method, parts.as_slice()) {
            (&Method::GET, [package]) => Ok(handle_routes(app, package, req.query("connection")).await),
            (&Method::GET, [package, image]) if image == "image" => {
                Ok(handle_image(app, package, req.query("connection"), req.query("path")).await)
            }
            (&Method::GET, [package, kind, id]) if kind == "stream" => {
                Ok(handle_relay(app, package, &format!("stream/{id}"), RelayAsk::of(&req)).await)
            }
            (&Method::GET, [package, kind]) if kind == "media" => Ok(handle_relay(app, package, "media", RelayAsk::of(&req)).await),
            // the connector's console lines and errors, for the widget's Console (newest last)
            (&Method::GET, [package, log]) if log == "log" => {
                let mut lines = app.connectors.log_of(package);
                lines.sort_by(|a, b| a["at"].as_str().cmp(&b["at"].as_str()));
                let mut reply = http::json(200, &json!({ "lines": lines }));
                reply.headers_mut().insert("Cache-Control", axum::http::HeaderValue::from_static("no-store"));
                Ok(reply)
            }
            (&Method::POST, [package, kind, action]) if kind == "actions" => Ok(handle_action(app, package, action, &mut req).await),
            _ => Ok(http::empty(405)),
        };
    }
    Ok(http::empty(404))
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_file_sign_in_reads_only_under_home_and_fills_pointers() {
        assert!(home_file("/etc/passwd").is_err());
        assert!(home_file("~/../x.json").is_err());
        assert!(home_file("~/a//b.json").is_err());
        assert!(home_file("~/.claude/.credentials.json").unwrap().ends_with(".credentials.json"));
        let json = json!({ "claudeAiOauth": { "accessToken": "sk-ant-oat-123" }, "n": 7 });
        assert_eq!(fill_from_file("Bearer {/claudeAiOauth/accessToken}", &json).unwrap(), "Bearer sk-ant-oat-123");
        assert_eq!(fill_from_file("{/n}", &json).unwrap(), "7");
        assert!(fill_from_file("Bearer {/missing}", &json).unwrap_err().contains("/missing"));
        assert_eq!(
            auth_of(Some(&json!({ "headers": { "A": "{user}", "B": "{key}" } }))),
            Auth::Headers(vec![("A".into(), "{user}".into()), ("B".into(), "{key}".into())])
        );
    }

    use super::*;

    #[test]
    fn addresses_are_plain_http_urls() {
        assert!(address_of("http://192.168.1.5:8989").is_ok());
        assert!(address_of("https://media.example/sonarr/").is_ok());
        assert!(address_of("ftp://x").is_err());
        assert!(address_of("http://user:pass@host").is_err());
        assert!(address_of("not a url").is_err());
    }

    #[test]
    fn placeholders_take_plain_values_only() {
        let params: Map<String, Value> = serde_json::from_str(r#"{"id":"42","name":"a b","dots":".."}"#).unwrap();
        assert_eq!(fill("api/queue/{id}/pause", &params, true).unwrap(), "api/queue/42/pause");
        assert!(fill("api/{name}", &params, true).is_err(), "a space is refused");
        assert!(fill("api/{dots}", &params, true).is_err(), "dots alone are refused");
        assert!(fill("api/{missing}", &params, true).is_err());
        assert_eq!(fill_body(&json!({ "ids": ["{id}"], "n": 1 }), &params).unwrap(), json!({ "ids": ["42"], "n": 1 }));
    }

    #[test]
    fn routes_stay_on_the_connection() {
        let c = Saved {
            id: "c".into(),
            package: "plugin.a.b".into(),
            kind: None,
            name: "x".into(),
            address: url::Url::parse("http://h:1/base").unwrap(),
            username: None,
            own_certificate: false,
            ca: None,
            snmp: None,
        };
        assert_eq!(Connections::url(&c, &json!({}), "api/x").unwrap().as_str(), "http://h:1/base/api/x");
        assert_eq!(Connections::url(&c, &json!({ "address": "origin" }), "api/x").unwrap().as_str(), "http://h:1/api/x");
        assert!(Connections::url(&c, &json!({}), "//evil.example/x").is_err());
    }

    #[test]
    fn image_routes_match_within_a_segment() {
        let pats = vec!["api/MediaCover/*/poster*.jpg".to_string(), "covers/*".to_string()];
        assert!(image_allowed(&pats, "api/MediaCover/12/poster.jpg"));
        assert!(image_allowed(&pats, "api/MediaCover/12/poster-500.jpg"));
        assert!(image_allowed(&pats, "covers/a.png"));
        assert!(!image_allowed(&pats, "api/MediaCover/12/fanart.jpg"));
        assert!(!image_allowed(&pats, "api/MediaCover/12/x/poster.jpg"), "* stays in one segment");
        assert!(!image_allowed(&pats, "covers/../secret"));
        assert!(!image_allowed(&pats, "covers"));
    }

    #[test]
    fn auth_forms_read_from_the_manifest() {
        assert_eq!(auth_of(Some(&json!("bearer"))), Auth::Bearer);
        assert_eq!(auth_of(Some(&json!({ "header": "X-Api-Key" }))), Auth::Header { name: "X-Api-Key".into(), format: "{key}".into() });
        assert_eq!(auth_of(Some(&json!({ "query": "apikey" }))), Auth::Query("apikey".into()));
        assert_eq!(auth_of(Some(&json!("none"))), Auth::None);
    }
}

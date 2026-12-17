// The Themely marketplace (docs/themely-contract.md, Phase 7): the signed catalog of reviewed widget and theme packages, installs
// and updates from it, the versions it pulls, and the sign-in that downloads paid ones. The app trusts only what it verifies itself
// (`ips_package::catalog::verify`):
// - the catalog: Themely's signature with one of its signing keys, a sequence at least the highest seen (kept in DATA_DIR/marketplace.json),
//   an expiry in the future (an expired catalog still pulls versions but offers no installs);
// - a download: its SHA-256 is the catalog's, the grants ips-package computes are the listed ones, and Themely's countersigned
//   statement (fetched beside it, as themely.json) holds for these files, so the stored package evaluates Verified or Checked.
//
// Themely's signing keys are not pinned here: the app pins Themely's root key, which signs only the list of signing keys, and
// trusts the keys that list names (themely_keys.rs). Themely can then rotate a signing key without an app release. A signature by
// a key the app doesn't know yet (the catalog's, or a download's statement) fetches the key list once, then is checked again.
// Listings of a kind this app doesn't install (Rust Panel plugins) are skipped (ips_package::catalog).
//
// Requests go only to themely.dev, through the guarded client (no redirects, no proxy, capped bodies). A catalog whose signature
// doesn't verify is fetched again with the signature of the sequence the catalog says it is (a CDN can serve the two files from
// different rebuilds); otherwise the last good catalog is kept.
//
// GET    /api/marketplace                 the catalog as the app sees it: configured, current, sequence, the listings with each
//                                         one's installed version and the update it offers, the update settings and the last
//                                         check, whether this app is signed in, or why there is no catalog
// POST   /api/marketplace/install         `{ "id", "version"? }` (latest when left out): downloads, verifies and installs it
// GET    /api/marketplace/details?id=     the listing's display data from Themely (`GET /packages/{id}`): unsigned, shown only;
//                                         its downloads, rating, price and release date are also kept for an hour and sent with
//                                         each listing of the view (`stats`), for sorting and the Popular row
// POST   /api/marketplace/updates         checks for updates now; installs them when automatic updates are on
// POST   /api/marketplace/settings        `{ "autoUpdate": bool }`
// GET    /api/marketplace/account         signed in or not, and the sign-in waiting for its code, if one is
// POST   /api/marketplace/account/signin  starts the device sign-in (RFC 8628): the code to enter at Themely
// POST   /api/marketplace/account/poll    asks Themely once whether the code was entered (no faster than it allows)
// DELETE /api/marketplace/account         forgets the sign-in
//
// Automatic updates (on unless turned off) run a while after start and then every few hours, for packages this app installed from
// the marketplace: an update that asks for no permission the installed version lacks is installed; one that asks for more waits
// for the user to approve it in the studio.
//
// The sign-in keeps only Themely's `download` token, in an owner-only file in the user's own folder (key_file.rs), and sends it only
// with downloads, to Themely's host; free packages download without it.
//
// A debug build can point at another registry with IPS_REGISTRY (its `/api/v1/` URL) and IPS_REGISTRY_KEY (a signing key line,
// trusted alone, with no key list), recorded in marketplace-dev.json (and its sign-in in the data folder) so a test registry never
// mixes with the real one. Release builds ignore both.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::body::Body;
use axum::http::{Method, Response};
use ips_package::archive;
use ips_package::catalog::{self, Catalog, Listing, Refused};
use ips_package::check::Withdrawn;
use ips_package::manifest::{app_runs, is_version};
use ips_package::sign::{sha256_hex, Key, COUNTERSIG};
use ips_package::{check, evaluate, Options, State};
use serde_json::{json, Value};

use crate::guarded_net::{self, GuardedClient};
use crate::http::{self, Req};
use crate::packages::DiskInstall;
use crate::themely_keys::ThemelyKeys;
use crate::App;

/// Themely's API, and the only host the marketplace reaches.
pub const BASE: &str = "https://themely.dev/api/v1/";
pub const HOSTS: [&str; 1] = ["themely.dev"];
/// The app's name at Themely's device sign-in.
const CLIENT_ID: &str = "infopanel-studio";

const CATALOG_MAX: usize = 4 * 1024 * 1024;
/// How much of a damaged record is looked through (`salvage`): the pulls are those of catalogs, so a record is no longer than one.
const SALVAGE_MAX: usize = CATALOG_MAX;
const STATEMENT_MAX: usize = 64 * 1024;
const DETAILS_MAX: usize = 256 * 1024;
const DEVICE_MAX: usize = 16 * 1024;
const TOKEN_FILE_MAX: usize = 4 * 1024;
const ZIP_MAX: usize = archive::DEFAULT_LIMITS.max_bytes as usize + 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(30);
/// A verified catalog is used this long before it is fetched again.
const FRESH: Duration = Duration::from_secs(300);
/// A listing's stats are fetched again after this long; at most this many are fetched for one view, within this budget.
const STATS_FRESH: Duration = Duration::from_secs(3600);
const STATS_PER_VIEW: usize = 40;
const STATS_BUDGET: Duration = Duration::from_secs(6);
/// The first automatic update check after start, and the time between them.
const FIRST_CHECK: Duration = Duration::from_secs(120);
const CHECK_EVERY: Duration = Duration::from_secs(6 * 3600);

/// Where the marketplace reaches, and where its record and sign-in are kept.
struct Registry {
    base: url::Url,
    hosts: Vec<String>,
    client: GuardedClient,
    record: PathBuf,
    token: PathBuf,
}

/// A device sign-in waiting for the user to enter its code at Themely.
struct Pending {
    device_code: String,
    user_code: String,
    uri: String,
    uri_complete: Option<String>,
    expires: Instant,
    expires_at: jiff::Timestamp,
    interval: Duration,
    next_poll: Instant,
}

pub struct Marketplace {
    registry: Option<Registry>,
    /// Themely's signing keys (themely_keys.rs).
    keys: Arc<ThemelyKeys>,
    cached: Mutex<Option<(Instant, Catalog)>>,
    /// Held across each read-change-write of the record.
    record_lock: Mutex<()>,
    /// The log said once that the record isn't known.
    record_told: std::sync::atomic::AtomicBool,
    signin: Mutex<Option<Pending>>,
    /// One update check at a time.
    updating: tokio::sync::Mutex<()>,
    /// Each listing's stats from Themely's display data (downloads, rating, price, release): unsigned, for sorting and showing.
    stats: Mutex<std::collections::HashMap<String, (Instant, Value)>>,
}

/// Why the record isn't known. Nothing is written over it then: it is all that says which versions Themely pulled.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RecordError {
    /// It was read and isn't a record (cut short by a crash, edited by hand): it stays that way until the user starts a new one.
    Damaged,
    /// It can't be read right now.
    Unread,
}

impl std::fmt::Display for RecordError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            RecordError::Damaged => "the record of what came from Themely, and of the versions it pulled, is damaged",
            RecordError::Unread => "the record of what came from Themely, and of the versions it pulled, can't be read right now",
        })
    }
}

/// Why something failed, as the studio is told: an HTTP status, a code it acts on and a sentence it shows.
#[derive(Debug)]
pub struct Failure {
    pub status: u16,
    pub code: &'static str,
    pub message: String,
}

fn fail(status: u16, code: &'static str, message: impl Into<String>) -> Failure {
    Failure { status, code, message: message.into() }
}

impl Failure {
    fn reply(&self) -> Response<Body> {
        http::json(self.status, &json!({ "error": self.message, "code": self.code }))
    }
}

/// The versions `c` pulls, as the record keeps them.
fn pulls_of(c: &Catalog) -> Vec<Value> {
    let of = |l: &Listing| l.pulled.iter().map(|p| json!({ "id": l.id, "version": p.version, "reason": p.reason })).collect::<Vec<_>>();
    c.packages.iter().flat_map(of).collect()
}

/// Adds every version `c` pulls to the record.
fn note_pulled(record: &mut Value, c: &Catalog) {
    let mut pulled: Vec<Value> = record.get("pulled").and_then(Value::as_array).cloned().unwrap_or_default();
    for p in pulls_of(c) {
        if !pulled.iter().any(|x| x["id"] == p["id"] && x["version"] == p["version"]) {
            pulled.push(p);
        }
    }
    record["pulled"] = Value::Array(pulled);
}

/// What can still be read of a damaged record: the sequence it had seen and the versions it says Themely pulled, up to the first entry that
/// isn't whole. Only to refuse an older catalog and to keep versions off; nothing is let in on its word.
fn salvage(damaged: &[u8]) -> (u64, Vec<Value>) {
    let text = String::from_utf8_lossy(&damaged[..damaged.len().min(SALVAGE_MAX)]);
    // a key inside a string has its quotes escaped, so it is none
    let after = |key: &str| text.split_once(key).map_or("", |(_, rest)| rest.trim_start());
    let number = after("\"seen\":");
    let (digits, next) = number.split_at(number.find(|c: char| !c.is_ascii_digit()).unwrap_or(number.len()));
    // one the text ends in is a lower sequence; one with damage in it is none
    let whole = matches!(next.trim_start().chars().next(), None | Some(',' | '}'));
    let seen = digits.parse().ok().filter(|_| whole).unwrap_or(0);
    let (mut rest, mut pulled) = (after("\"pulled\":").strip_prefix('['), Vec::new());
    while let Some(list) = rest {
        let mut entries = serde_json::Deserializer::from_str(list).into_iter::<Value>();
        let Some(Ok(p)) = entries.next() else { break };
        rest = list[entries.byte_offset()..].trim_start().strip_prefix(',');
        if p["id"].as_str().is_some_and(crate::packages::is_package_id) && p["version"].as_str().is_some_and(is_version) {
            pulled.push(p);
        }
    }
    (seen, pulled)
}

/// Whether version `a` is newer than `b` (both semver; anything else is never newer).
fn newer(a: &str, b: &str) -> bool {
    a != b && app_runs(a, b)
}

/// Themely's error code in an answer (`{ "error": { "code" } }`, or RFC 8628's `{ "error": "<code>" }` from the device endpoints).
fn themely_code(body: &[u8]) -> Option<String> {
    let v: Value = serde_json::from_slice(body).ok()?;
    let e = v.get("error")?;
    e.get("code").and_then(Value::as_str).or_else(|| e.as_str()).map(str::to_string)
}

fn now() -> jiff::Timestamp {
    jiff::Timestamp::now()
}

impl Marketplace {
    /// The marketplace of `data_dir`, trusting `keys`. In a debug build pointed at a test registry, `keys` holds its key alone
    /// (ThemelyKeys::new reads IPS_REGISTRY_KEY too).
    pub fn new(data_dir: &std::path::Path, keys: Arc<ThemelyKeys>) -> Self {
        let build = |registry| Self {
            registry,
            keys,
            cached: Mutex::new(None),
            record_lock: Mutex::new(()),
            record_told: std::sync::atomic::AtomicBool::new(false),
            signin: Mutex::new(None),
            updating: tokio::sync::Mutex::new(()),
            stats: Mutex::new(std::collections::HashMap::new()),
        };
        #[cfg(debug_assertions)]
        if let (Some(base), Some(key)) = (crate::env::non_empty("IPS_REGISTRY"), crate::env::non_empty("IPS_REGISTRY_KEY")) {
            // A test registry may be on this computer or the LAN: the client reaches any address, and only its own host.
            let registry = url::Url::parse(&base).ok().filter(|_| Key::parse(&key).is_ok()).map(|base| {
                let hosts = base.host_str().map(|h| vec![h.to_string()]).unwrap_or_default();
                let client = GuardedClient::with(guarded_net::os_lookup(), std::sync::Arc::new(|_| false)).expect("a client");
                Registry {
                    base,
                    hosts,
                    client,
                    record: data_dir.join("marketplace-dev.json"),
                    token: data_dir.join("themely-signin-dev.json"),
                }
            });
            return build(registry);
        }
        let token = crate::key_file::key_file().with_file_name("themely-signin.json");
        let registry = Some(Registry {
            base: url::Url::parse(BASE).expect("the base is a URL"),
            hosts: HOSTS.iter().map(|h| h.to_string()).collect(),
            client: GuardedClient::new(true).expect("a client"),
            record: data_dir.join("marketplace.json"),
            token,
        });
        build(registry)
    }

    pub fn configured(&self) -> bool {
        self.registry.is_some()
    }

    /// Themely's signing keys as the package trust uses them (packages.rs `ring_of`): none while the marketplace is off.
    pub fn keys(&self) -> Vec<Key> {
        self.registry.as_ref().map(|_| self.keys.trusted()).unwrap_or_default()
    }

    /// The record: the highest sequence seen, what was installed from the marketplace, the versions Themely pulled, the update
    /// settings and the last check.
    fn record(&self) -> Value {
        self.read_record().unwrap_or_else(|_| json!({}))
    }

    /// `record`, or why it isn't known. None yet is an empty one.
    fn read_record(&self) -> Result<Value, RecordError> {
        let Some(r) = &self.registry else { return Ok(json!({})) };
        match std::fs::read(&r.record) {
            Ok(bytes) => serde_json::from_slice(&bytes).ok().filter(Value::is_object).ok_or(RecordError::Damaged),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(json!({})),
            Err(_) => Err(RecordError::Unread),
        }
    }

    /// Whether the record, and so every version Themely pulled, is known. Nothing may be taken for not pulled while it isn't.
    pub fn record_known(&self) -> bool {
        self.read_record().is_ok()
    }

    /// Why the record isn't known, as the user is told, with what they can do about it.
    pub fn record_problem(&self) -> Option<String> {
        self.read_record().err().map(|e| match e {
            RecordError::Damaged => format!("{e}: start a new record under Marketplace, Browse"),
            RecordError::Unread => e.to_string(),
        })
    }

    /// Reads the record, changes it with `f` and writes it back, under the record's lock. An error, with the file as it was, when what is
    /// there isn't known.
    fn update_record(&self, f: impl FnOnce(&mut Value)) -> std::io::Result<()> {
        let Some(r) = &self.registry else {
            return Ok(());
        };
        let _held = self.record_lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut record = self.read_record().map_err(|e| {
            if !self.record_told.swap(true, std::sync::atomic::Ordering::Relaxed) {
                log::warn!(target: "server", "Marketplace: {e}: {} is left as it is", r.record.display());
            }
            std::io::Error::other(e.to_string())
        })?;
        f(&mut record);
        if let Some(parent) = r.record.parent() {
            std::fs::create_dir_all(parent)?;
        }
        crate::store::write_atomic(&r.record, record.to_string().as_bytes())
    }

    fn auto_update(&self) -> bool {
        self.record().get("autoUpdate").and_then(Value::as_bool).unwrap_or(true)
    }

    /// What is known to be pulled while the record isn't: what the catalog in memory pulls and, unless that one is current and so names every
    /// pull, what can still be read in the record. An expired catalog counts too, as it still pulls versions (catalog.rs).
    fn pulled_anyway(&self) -> Vec<Value> {
        let cached = self.cached.lock().unwrap_or_else(|e| e.into_inner());
        let catalog = cached.as_ref().map(|(_, c)| c);
        let mut pulled = catalog.map(pulls_of).unwrap_or_default();
        if !catalog.is_some_and(|c| c.is_current(now())) {
            let damaged = self.registry.as_ref().and_then(|r| std::fs::read(&r.record).ok()).unwrap_or_default();
            pulled.extend(salvage(&damaged).1);
        }
        pulled
    }

    /// The pulled versions this app knows of, as package trust withdraws them.
    pub fn withdrawn(&self) -> Vec<Withdrawn> {
        let pulled = match self.read_record() {
            Ok(record) => record.get("pulled").and_then(Value::as_array).cloned().unwrap_or_default(),
            Err(_) => self.pulled_anyway(),
        };
        let withdrawn = |p: &Value| {
            Some(Withdrawn {
                id: Some(p.get("id")?.as_str()?.to_string()),
                version: Some(p.get("version")?.as_str()?.to_string()),
                manifest_sha256: None,
                reason: format!("Themely pulled this version: {}", p.get("reason").and_then(Value::as_str).unwrap_or("no reason given")),
            })
        };
        pulled.iter().filter_map(withdrawn).collect()
    }

    fn url(r: &Registry, path: &str) -> Result<url::Url, String> {
        let path = path.trim_start_matches('/');
        r.base.join(path.strip_prefix("api/v1/").unwrap_or(path)).map_err(|e| e.to_string())
    }

    /// One GET to the registry, any answer but a redirect returned; `auth` is a token sent as a bearer (downloads only).
    async fn fetch(&self, r: &Registry, path: &str, max: usize, auth: Option<&str>) -> Result<guarded_net::Fetched, String> {
        let url = Self::url(r, path)?;
        let call = async {
            r.client.check_listed(&url, &r.hosts).await?;
            let ua = format!("InfoPanel-Studio/{}", crate::env::version());
            let bearer = auth.map(|t| format!("Bearer {t}"));
            let mut headers = vec![("User-Agent", ua.as_str())];
            if let Some(b) = &bearer {
                headers.push(("Authorization", b.as_str()));
            }
            let got = r.client.get(&url, &headers, max).await?;
            match got.status {
                300..=399 => Err(format!("{path}: Themely answered with a redirect, which it never sends")),
                _ => Ok(got),
            }
        };
        tokio::time::timeout(TIMEOUT, call).await.unwrap_or_else(|_| Err(format!("{path}: timed out")))
    }

    /// One GET that must answer 200.
    async fn get(&self, r: &Registry, path: &str, max: usize) -> Result<guarded_net::Fetched, String> {
        let got = self.fetch(r, path, max, None).await?;
        match got.status {
            200 => Ok(got),
            s => Err(format!("{path}: HTTP {s}")),
        }
    }

    /// One form POST to the registry (the device sign-in).
    async fn post(&self, r: &Registry, path: &str, form: &[(&str, &str)]) -> Result<guarded_net::Fetched, String> {
        let url = Self::url(r, path)?;
        let call = async {
            r.client.check_listed(&url, &r.hosts).await?;
            let ua = format!("InfoPanel-Studio/{}", crate::env::version());
            let got = r.client.post_form(&url, &[("User-Agent", &ua), ("Accept", "application/json")], form, DEVICE_MAX).await?;
            match got.status {
                300..=399 => Err(format!("{path}: Themely answered with a redirect, which it never sends")),
                _ => Ok(got),
            }
        };
        tokio::time::timeout(TIMEOUT, call).await.unwrap_or_else(|_| Err(format!("{path}: timed out")))
    }

    /// The cached catalog while it is fresh (its lock never held across a fetch).
    fn fresh(&self) -> Option<Catalog> {
        let cached = self.cached.lock().unwrap_or_else(|e| e.into_inner());
        cached.as_ref().filter(|(at, _)| at.elapsed() < FRESH).map(|(_, c)| c.clone())
    }

    fn remember(&self, c: &Catalog) {
        *self.cached.lock().unwrap_or_else(|e| e.into_inner()) = Some((Instant::now(), c.clone()));
    }

    /// Themely's catalog, fetched and verified: signed by it, and not older than the sequence `seen`.
    async fn fetch_catalog(&self, r: &Registry, seen: u64) -> Result<Catalog, String> {
        let body = self.get(r, "catalog.json", CATALOG_MAX).await?;
        let sig = self.get(r, "catalog.json.minisig", 16 * 1024).await?;
        let mut text = String::from_utf8_lossy(&sig.body).into_owned();
        let mut verified = catalog::verify(&body.body, &text, &self.keys.trusted(), seen);
        if verified == Err(Refused::Signature) {
            // The two files from different rebuilds behind a CDN: the signature of the sequence the catalog says it is.
            let sequence = body.headers.get("x-catalog-sequence").and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<u64>().ok());
            if let Some(n) = sequence {
                text = String::from_utf8_lossy(&self.get(r, &format!("catalog/{n}.json.minisig"), 16 * 1024).await?.body).into_owned();
                verified = catalog::verify(&body.body, &text, &self.keys.trusted(), seen);
            }
        }
        // Signed by a key not known yet (Themely rotated since the key list was fetched): the key list once, then again.
        if verified == Err(Refused::Signature) && self.keys.learn(&text).await {
            verified = catalog::verify(&body.body, &text, &self.keys.trusted(), seen);
        }
        verified.map_err(|e| e.to_string())
    }

    /// The catalog: the cached one while fresh, else fetched and verified; the record's sequence and pulled versions follow it.
    pub async fn catalog(&self, force: bool) -> Result<Catalog, String> {
        let r = self.registry.as_ref().ok_or("the marketplace isn't set up in this build")?;
        // without it an older catalog could pass, and what it pulled couldn't be kept
        let record = self.read_record().map_err(|e| e.to_string())?;
        if let Some(c) = self.fresh().filter(|_| !force) {
            return Ok(c);
        }
        let c = self.fetch_catalog(r, record.get("seen").and_then(Value::as_u64).unwrap_or(0)).await?;
        for (id, kind) in &c.skipped {
            log::debug!(target: "server", "Marketplace: skipped {id}, a {kind} listing this app doesn't install");
        }
        // Every version Themely pulls, so it stays off with no network. Not only of what the record has as installed: a package it lost
        // track of, or one that came as a file, runs here too.
        self.update_record(|record| {
            let seen = record.get("seen").and_then(Value::as_u64).unwrap_or(0);
            record["seen"] = json!(c.sequence.max(seen));
            note_pulled(record, &c);
        })
        .map_err(|e| e.to_string())?;
        self.remember(&c);
        Ok(c)
    }

    fn stats_fresh(&self, id: &str) -> bool {
        self.stats.lock().unwrap_or_else(|e| e.into_inner()).get(id).is_some_and(|(at, _)| at.elapsed() < STATS_FRESH)
    }

    /// Keeps the parts of a listing's display data the catalog view sorts and highlights by.
    fn remember_stats(&self, id: &str, details: &Value) {
        let released = details["versions"].get(0).and_then(|v| v.get("releasedAt")).cloned().unwrap_or(Value::Null);
        let stats = json!({
            "downloads": details["downloads"], "rating": details["rating"], "price": details["price"], "isFree": details["isFree"],
            "shortDescription": details["shortDescription"], "releasedAt": released,
        });
        self.stats.lock().unwrap_or_else(|e| e.into_inner()).insert(id.to_string(), (Instant::now(), stats));
    }

    fn stats_of(&self, id: &str) -> Value {
        self.stats.lock().unwrap_or_else(|e| e.into_inner()).get(id).map(|(_, v)| v.clone()).unwrap_or(Value::Null)
    }

    /// Records that `id` at `version` was installed from the marketplace with these committed bytes (`manifest_sha256`), and that
    /// no install is pending any more.
    fn note_installed(&self, id: &str, version: &str, manifest_sha256: &str) -> std::io::Result<()> {
        self.update_record(|record| {
            if !record.get("installed").is_some_and(Value::is_object) {
                record["installed"] = json!({});
            }
            record["installed"][id] = json!({ "version": version, "manifestSha256": manifest_sha256 });
            if let Some(o) = record.as_object_mut() {
                o.remove("pending");
            }
        })
    }

    /// Written before an install touches the package store: if the app stops between the move into place and `note_installed`,
    /// the next `reconcile` finds these bytes installed and records them.
    fn note_pending(&self, id: &str, version: &str, manifest_sha256: &str) -> std::io::Result<()> {
        self.update_record(|record| record["pending"] = json!({ "id": id, "version": version, "manifestSha256": manifest_sha256 }))
    }

    fn clear_pending(&self) {
        let _ = self.update_record(|record| {
            if let Some(o) = record.as_object_mut() {
                o.remove("pending");
            }
        });
    }

    /// `id` was removed: the marketplace has nothing of it to update.
    pub fn disown(&self, id: &str) {
        self.claim_ended(id, None);
    }

    /// A file was installed over `id`: the marketplace keeps its claim only if these are the very bytes it recorded.
    pub fn disown_unless(&self, id: &str, manifest_sha256: &str) {
        self.claim_ended(id, Some(manifest_sha256));
    }

    /// The packages folder has changed by now, so a record that can't be written is no failure of that: `reconcile` drops the claim from what
    /// is installed, once the record reads.
    fn claim_ended(&self, id: &str, keep_if: Option<&str>) {
        if let Err(e) = self.update_record(|record| forget(record, id, keep_if)) {
            log::warn!(target: "server", "Marketplace: {id} is still in the record until the next check: {e}");
        }
    }

    /// Starts a new record in the place of a damaged one, which is kept beside it as `<name>.corrupt-<ms>`: only when the user asks, and only
    /// with Themely's current catalog at hand, no older than the damaged one still says was seen or the one in memory, so every version it
    /// pulls is in the new one. What was installed from Themely isn't known any more, so nothing updates on its own until
    /// it is installed from there again.
    async fn new_record(&self) -> Result<(), Failure> {
        let r = self.registry.as_ref().ok_or_else(|| fail(503, "off", "the marketplace isn't set up in this build"))?;
        let _one = self.updating.lock().await;
        match self.read_record() {
            Ok(_) => return Err(fail(409, "record_ok", "the record can be read: nothing was changed")),
            Err(RecordError::Unread) => return Err(fail(503, "record_unread", RecordError::Unread.to_string())),
            Err(RecordError::Damaged) => {}
        }
        let damaged = std::fs::read(&r.record).map_err(|_| fail(503, "record_unread", RecordError::Unread.to_string()))?;
        let (seen, kept) = self.floor(&damaged);
        let catalog = self.fetch_catalog(r, seen).await;
        let catalog = catalog
            .map_err(|why| fail(502, "catalog", format!("a new record needs Themely's catalog, which names the pulled versions: {why}")))?;
        self.renew(r, &catalog, kept)?;
        self.remember(&catalog);
        Ok(())
    }

    /// What a new record starts from: the highest sequence the damaged one or the catalog in memory names, and the pulls of that catalog.
    /// Those only the damaged one names aren't kept: the current catalog a new record needs names every pull. Unless the sequence it had
    /// seen can't be read: that catalog may be an older one then, so they are kept.
    fn floor(&self, damaged: &[u8]) -> (u64, Vec<Value>) {
        let (seen, named) = salvage(damaged);
        let mut kept = if seen == 0 { named } else { vec![] };
        let cached = self.cached.lock().unwrap_or_else(|e| e.into_inner());
        let Some((_, c)) = cached.as_ref() else { return (seen, kept) };
        kept.extend(pulls_of(c));
        (seen.max(c.sequence), kept)
    }

    /// Writes the new record of `new_record`: the versions `catalog` pulls, and `kept`, those known before.
    fn renew(&self, r: &Registry, catalog: &Catalog, kept: Vec<Value>) -> Result<(), Failure> {
        if !catalog.is_current(now()) {
            let why = "Themely's catalog has expired, so it may miss a version pulled since: no new record was started";
            return Err(fail(409, "expired", why));
        }
        let mut record = json!({ "seen": catalog.sequence, "pulled": kept, "installed": {}, "autoUpdate": false });
        note_pulled(&mut record, catalog);
        let _held = self.record_lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut aside = r.record.as_os_str().to_owned();
        aside.push(format!(".corrupt-{}", crate::config::now_ms()));
        let aside = std::path::PathBuf::from(aside);
        let written = std::fs::copy(&r.record, &aside).and_then(|_| crate::store::write_atomic(&r.record, record.to_string().as_bytes()));
        written.map_err(|e| fail(500, "storage", e.to_string()))?;
        log::info!(target: "server", "Marketplace: a new record was started; the damaged one is kept");
        Ok(())
    }

    /// Brings the record in line with what is installed (at launch, and at the start and end of each check).
    pub fn reconcile(&self, disk: &[DiskInstall]) -> std::io::Result<()> {
        self.update_record(|record| reconcile(record, disk))
    }

    // The sign-in

    /// The stored download token, while it is owner-only, well formed and not expired.
    fn token(&self) -> Option<String> {
        let r = self.registry.as_ref()?;
        let bytes = crate::key_file::read_secret(&r.token, TOKEN_FILE_MAX).ok()?;
        let v: Value = serde_json::from_slice(&bytes).ok()?;
        let token = v.get("token")?.as_str()?.to_string();
        let expired =
            v.get("expiresAt").and_then(Value::as_str).and_then(|t| t.parse::<jiff::Timestamp>().ok()).is_some_and(|t| t <= now());
        (!expired && token.starts_with("thm_app_")).then_some(token)
    }

    fn token_expiry(&self) -> Option<String> {
        let r = self.registry.as_ref()?;
        let bytes = crate::key_file::read_secret(&r.token, TOKEN_FILE_MAX).ok()?;
        let v: Value = serde_json::from_slice(&bytes).ok()?;
        v.get("expiresAt").and_then(Value::as_str).map(str::to_string)
    }

    fn account_view(&self) -> Value {
        let signed_in = self.token().is_some();
        let pending = self.signin.lock().unwrap_or_else(|e| e.into_inner());
        let pending = pending.as_ref().filter(|p| p.expires > Instant::now()).map(|p| {
            json!({ "userCode": p.user_code, "verificationUri": p.uri, "verificationUriComplete": p.uri_complete,
                    "expiresAt": p.expires_at.to_string(), "interval": p.interval.as_secs() })
        });
        json!({ "configured": self.configured(), "signedIn": signed_in, "expiresAt": if signed_in { self.token_expiry() } else { None },
                "pending": pending })
    }

    /// A URL from Themely that the user is sent to: https (or the test registry's scheme) on the registry's own host only.
    fn own_url(r: &Registry, s: &str) -> Option<String> {
        let u = url::Url::parse(s).ok()?;
        let scheme_ok = u.scheme() == "https" || u.scheme() == r.base.scheme();
        (scheme_ok && u.host_str().is_some_and(|h| r.hosts.iter().any(|x| x == h))).then(|| u.to_string())
    }

    async fn start_signin(&self) -> Result<Value, Failure> {
        let r = self.registry.as_ref().ok_or_else(|| fail(503, "off", "the marketplace isn't set up in this build"))?;
        let got =
            self.post(r, "device/code", &[("client_id", CLIENT_ID), ("scope", "download")]).await.map_err(|e| fail(502, "network", e))?;
        if got.status != 200 {
            let code = themely_code(&got.body).unwrap_or_default();
            return Err(match got.status {
                429 => fail(429, "rate_limited", "Themely is getting too many sign-ins from here: try again in a while"),
                _ => fail(502, "http", format!("Themely refused the sign-in (HTTP {} {code})", got.status)),
            });
        }
        let v: Value = serde_json::from_slice(&got.body).map_err(|_| fail(502, "http", "Themely's answer wasn't JSON"))?;
        let s = |k: &str| v.get(k).and_then(Value::as_str).map(str::to_string);
        let (Some(device_code), Some(user_code), Some(uri)) = (s("device_code"), s("user_code"), s("verification_uri")) else {
            return Err(fail(502, "http", "Themely's sign-in answer is missing its code"));
        };
        let Some(uri) = Self::own_url(r, &uri) else {
            return Err(fail(502, "http", "Themely's sign-in page isn't on Themely"));
        };
        let uri_complete = s("verification_uri_complete").and_then(|u| Self::own_url(r, &u));
        let expires_in = v.get("expires_in").and_then(Value::as_u64).unwrap_or(600).clamp(30, 3600);
        let interval = Duration::from_secs(v.get("interval").and_then(Value::as_u64).unwrap_or(5).clamp(1, 60));
        let expires_at = now().checked_add(jiff::SignedDuration::from_secs(expires_in as i64)).unwrap_or_else(|_| now());
        *self.signin.lock().unwrap_or_else(|e| e.into_inner()) = Some(Pending {
            device_code,
            user_code,
            uri,
            uri_complete,
            expires: Instant::now() + Duration::from_secs(expires_in),
            expires_at,
            interval,
            next_poll: Instant::now() + interval,
        });
        Ok(self.account_view())
    }

    /// Asks Themely once whether the code was entered, when the interval allows; the view, with an error when the sign-in ended
    /// without a token.
    async fn poll_signin(&self) -> Result<Value, Failure> {
        let r = self.registry.as_ref().ok_or_else(|| fail(503, "off", "the marketplace isn't set up in this build"))?;
        let device_code = {
            let mut pending = self.signin.lock().unwrap_or_else(|e| e.into_inner());
            match pending.as_ref() {
                None => return Ok(self.account_view()),
                Some(p) if p.expires <= Instant::now() => {
                    *pending = None;
                    return Err(fail(410, "expired", "The code expired before it was entered: start the sign-in again"));
                }
                Some(p) if p.next_poll > Instant::now() => {
                    drop(pending);
                    return Ok(self.account_view());
                }
                Some(p) => p.device_code.clone(),
            }
        };
        let got = self
            .post(
                r,
                "device/token",
                &[("grant_type", "urn:ietf:params:oauth:grant-type:device_code"), ("device_code", &device_code), ("client_id", CLIENT_ID)],
            )
            .await
            .map_err(|e| fail(502, "network", e))?;
        let ended = |status, code, message: &str| {
            *self.signin.lock().unwrap_or_else(|e| e.into_inner()) = None;
            Err(fail(status, code, message))
        };
        if got.status == 200 {
            let v: Value = serde_json::from_slice(&got.body).unwrap_or(Value::Null);
            let token = v.get("access_token").and_then(Value::as_str).unwrap_or("");
            let scope = v.get("scope").and_then(Value::as_str).unwrap_or("download");
            if !token.starts_with("thm_app_") || scope != "download" || token.len() > 200 {
                return ended(502, "http", "Themely sent a token this app doesn't keep");
            }
            let expires_at = v
                .get("expires_in")
                .and_then(Value::as_i64)
                .and_then(|s| now().checked_add(jiff::SignedDuration::from_secs(s)).ok())
                .map(|t| t.to_string());
            let stored = json!({ "token": token, "scope": "download", "expiresAt": expires_at, "at": now().to_string() });
            if let Err(e) = crate::key_file::write_secret(&r.token, stored.to_string().as_bytes()) {
                return ended(500, "storage", &format!("the sign-in couldn't be stored: {e}"));
            }
            *self.signin.lock().unwrap_or_else(|e| e.into_inner()) = None;
            return Ok(self.account_view());
        }
        let code = themely_code(&got.body).unwrap_or_default();
        match code.as_str() {
            "authorization_pending" | "slow_down" => {
                let mut pending = self.signin.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(p) = pending.as_mut() {
                    if code == "slow_down" {
                        p.interval += Duration::from_secs(5);
                    }
                    p.next_poll = Instant::now() + p.interval;
                }
                drop(pending);
                Ok(self.account_view())
            }
            "access_denied" => ended(403, "denied", "The sign-in was declined on Themely"),
            "expired_token" => ended(410, "expired", "The code expired before it was entered: start the sign-in again"),
            _ => ended(502, "http", &format!("Themely ended the sign-in (HTTP {} {code})", got.status)),
        }
    }

    fn sign_out(&self) -> std::io::Result<()> {
        *self.signin.lock().unwrap_or_else(|e| e.into_inner()) = None;
        if let Some(r) = &self.registry {
            match std::fs::remove_file(&r.token) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e),
                _ => {}
            }
        }
        Ok(())
    }
}

/// What the marketplace may do with a package, from the record's entry and the installed folder.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
enum Ownership {
    /// Installed from the marketplace and these are still its bytes: updates apply.
    Verified,
    /// As `Verified`, but a folder under test is loaded in its place: nothing applies until it is forgotten.
    Held,
    /// A record from an older build, or bytes that aren't the recorded ones: shown, never replaced by a check.
    Unverified,
    /// The record is kept, but the installed package can't be read now (a file locked, a manifest half written): nothing is
    /// concluded, nothing applies, and the next check looks again.
    Unreadable,
    /// Not the marketplace's.
    No,
}

impl Ownership {
    fn word(self) -> &'static str {
        match self {
            Ownership::Verified => "verified",
            Ownership::Held => "held",
            Ownership::Unverified => "unverified",
            Ownership::Unreadable => "unreadable",
            Ownership::No => "none",
        }
    }
}

/// The record's entry for a package against its installed folder. An entry is `{ version, manifestSha256 }`; a bare version
/// string is a record from before bytes were recorded.
fn ownership(entry: Option<&Value>, disk: Option<&DiskInstall>) -> Ownership {
    let (Some(entry), Some(disk)) = (entry, disk) else { return Ownership::No };
    if disk.manifest_sha256.is_none() {
        return Ownership::Unreadable;
    }
    let same_bytes = entry.get("manifestSha256").and_then(Value::as_str).is_some_and(|h| disk.manifest_sha256.as_deref() == Some(h))
        && entry.get("version").and_then(Value::as_str).is_some_and(|v| disk.version.as_deref() == Some(v));
    match (same_bytes, disk.shadowed) {
        (true, true) => Ownership::Held,
        (true, false) => Ownership::Verified,
        (false, _) => Ownership::Unverified,
    }
}

/// Drops the record's claim on `id`, unless `keep_if` names exactly the bytes it recorded.
fn forget(record: &mut Value, id: &str, keep_if: Option<&str>) {
    let Some(installed) = record.get_mut("installed").and_then(Value::as_object_mut) else { return };
    let same = keep_if.is_some_and(|h| installed.get(id).and_then(|e| e.get("manifestSha256")).and_then(Value::as_str) == Some(h));
    if !same {
        installed.remove(id);
    }
}

/// The record against the installed folders (shadowed or not):
/// - a pending install whose bytes are installed is recorded; any pending install is cleared;
/// - an entry whose package is gone, or whose bytes are confirmed to be other than the recorded ones, is dropped; one whose
///   package can't be read now is kept;
/// - a legacy entry (a bare version) is adopted when the package carries Themely's countersignature at that version, and stays
///   unverified otherwise.
fn reconcile(record: &mut Value, disk: &[DiskInstall]) {
    if !record.is_object() {
        return;
    }
    let pending = record.get("pending").cloned();
    if let Some(o) = record.as_object_mut() {
        o.remove("pending");
    }
    if !record.get("installed").is_some_and(Value::is_object) {
        record["installed"] = json!({});
    }
    if let Some(p) = pending {
        let (id, version, sha) = (p["id"].as_str(), p["version"].as_str(), p["manifestSha256"].as_str());
        if let (Some(id), Some(version), Some(sha)) = (id, version, sha) {
            if disk.iter().any(|d| d.id == id && d.version.as_deref() == Some(version) && d.manifest_sha256.as_deref() == Some(sha)) {
                record["installed"][id] = json!({ "version": version, "manifestSha256": sha });
            }
        }
    }
    let Some(installed) = record.get_mut("installed").and_then(Value::as_object_mut) else { return };
    installed.retain(|id, entry| {
        let Some(d) = disk.iter().find(|d| d.id == *id) else { return false };
        match entry.as_str() {
            Some(legacy) => {
                let legacy = legacy.to_string();
                if matches!(d.state, Some(State::Verified | State::Checked)) && d.version.as_deref() == Some(legacy.as_str()) {
                    if let Some(sha) = &d.manifest_sha256 {
                        *entry = json!({ "version": legacy, "manifestSha256": sha });
                    }
                }
                true
            }
            None => !matches!(ownership(Some(entry), Some(d)), Ownership::Unverified),
        }
    });
}

/// The newest version of a listing this app can run.
fn offered(listing: &Listing, app_version: &str) -> Option<catalog::Version> {
    listing.versions.iter().find(|v| v.min_app_version.as_deref().is_none_or(|min| app_runs(app_version, min))).cloned()
}

/// The grants `new` asks for that `have` lacks.
fn added_grants(new: &[String], have: &[String]) -> Vec<String> {
    new.iter().filter(|g| !have.contains(g)).cloned().collect()
}

/// Downloads, verifies and installs `id` at `want` (the latest this app runs when None): the one way in, for the studio's install
/// and update and for automatic updates.
pub async fn install_version(app: &App, id: &str, want: Option<&str>) -> Result<Value, Failure> {
    // one install or check at a time: each reads the record and the installed folders, then writes both
    let _one = app.marketplace.updating.lock().await;
    install_locked(app, id, want, None).await
}

/// `install_version` for a caller that holds the install/check lock. `replaces` is the manifest hash the installed folder must
/// still have when the new one goes in (an automatic update; None for what the user asked for).
async fn install_locked(app: &App, id: &str, want: Option<&str>, replaces: Option<&str>) -> Result<Value, Failure> {
    let m = &app.marketplace;
    let r = m.registry.as_ref().ok_or_else(|| fail(503, "off", "the marketplace isn't set up in this build"))?;
    let catalog = m.catalog(false).await.map_err(|why| fail(502, "catalog", why))?;
    if !catalog.is_current(now()) {
        return Err(fail(409, "expired", "Themely's catalog has expired: nothing installs until it is signed again"));
    }
    let listing =
        catalog.packages.iter().find(|l| l.id == id).ok_or_else(|| fail(404, "not_found", format!("{id} isn't in Themely's catalog")))?;
    let version = match want {
        Some(w) => listing.versions.iter().find(|v| v.version == w).cloned(),
        None => offered(listing, &app.cfg.version),
    };
    let Some(version) = version else {
        return Err(match want {
            Some(w) => fail(404, "not_found", format!("{id} {w} isn't offered")),
            None => fail(409, "app_too_old", format!("{id} needs a newer InfoPanel Studio than {}", app.cfg.version)),
        });
    };
    let want = version.version.as_str();
    if let Some(min) = &version.min_app_version {
        if !app_runs(&app.cfg.version, min) {
            return Err(fail(409, "app_too_old", format!("{id} {want} needs InfoPanel Studio {min} or later")));
        }
    }
    let token = m.token();
    let got = m.fetch(r, &version.download, ZIP_MAX, token.as_deref()).await.map_err(|why| fail(502, "network", why))?;
    match got.status {
        200 => {}
        401 if token.is_some() => return Err(fail(401, "sign_in", "Themely didn't accept this app's sign-in: sign in to Themely again")),
        401 => return Err(fail(401, "sign_in", "This package is paid: sign in to Themely to download it")),
        403 if themely_code(&got.body).as_deref() == Some("not_purchased") => {
            return Err(fail(403, "not_purchased", "You haven't bought this package: buy it on Themely, then install it here"))
        }
        410 => return Err(fail(410, "pulled", format!("Themely pulled {id} {want}"))),
        429 => return Err(fail(429, "rate_limited", "Themely's download limit is reached: try again later")),
        s => return Err(fail(502, "http", format!("{}: HTTP {s}", version.download))),
    }
    let zip = got.body;
    if sha256_hex(&zip) != version.sha256 {
        return Err(fail(422, "mismatch", "the download isn't the file Themely's catalog lists"));
    }
    let statement = m.get(r, &version.statement, STATEMENT_MAX).await.map_err(|why| fail(502, "network", why))?.body;
    // a statement signed by a key not known yet: Themely's key list once, before the trust below is worked out
    if let Ok(cs) = ips_package::sign::Countersignature::parse(&statement) {
        m.keys.learn(&cs.minisign).await;
    }
    let mut files = archive::read_zip(&zip, &crate::packages::LIMITS).map_err(|p| fail(422, "invalid", p.join("; ")))?;
    // The statement Themely signs travels beside the package; it is stored with it, so the package verifies on every read.
    files.retain(|(p, _)| p != COUNTERSIG);
    files.push((COUNTERSIG.to_string(), statement));
    files.sort_by(|a, b| a.0.as_bytes().cmp(b.0.as_bytes()));
    let report = check(&files, &Options::default()).map_err(|p| fail(422, "invalid", p.join("; ")))?;
    if report.manifest.id != id || report.manifest.version != want {
        return Err(fail(422, "mismatch", "the download is another package than the catalog names"));
    }
    if report.grants != version.grants {
        return Err(fail(422, "mismatch", "the package asks for other permissions than Themely's catalog lists"));
    }
    let ring = crate::packages::ring_of(app);
    let trust = evaluate(&files, &report, &ring);
    if !matches!(trust.state, State::Verified | State::Checked) {
        let why = trust.reason.clone().unwrap_or_else(|| trust.state.word().into());
        return Err(fail(422, "untrusted", format!("Themely's countersignature doesn't hold for it: {why}")));
    }
    // the bytes' identity is written first, as pending: an install that stops before its record is written is found at launch
    m.note_pending(id, want, &report.manifest_sha256).map_err(|e| fail(500, "storage", e.to_string()))?;
    match app.packages.install(&files, &report, &trust, &ring, replaces) {
        Err(e) => {
            m.clear_pending();
            return Err(match crate::store_folder::is_unreadable(&e) {
                true => fail(503, crate::store_folder::UNREADABLE, e.to_string()),
                false => fail(500, "storage", e.to_string()),
            });
        }
        Ok(Err((status, message))) => {
            m.clear_pending();
            return Err(fail(status, "refused", message));
        }
        Ok(Ok(())) => {}
    }
    m.note_installed(id, want, &report.manifest_sha256)
        .map_err(|e| fail(500, "storage", format!("{id} {want} is installed, but its source couldn't be recorded: {e}")))?;
    Ok(json!({ "id": id, "version": want, "trust": trust.to_json(), "grants": report.grants }))
}

/// The totals of a check's per-package results, and whether it is complete: Themely's catalog was read and current, and nothing
/// failed. `complete` is what lets the studio say "up to date"; a response without it says nothing either way.
fn summarize(results: &[Value], catalog_current: bool) -> Value {
    let count = |status: &str| results.iter().filter(|r| r["status"] == status).count();
    let failed = count("failed");
    json!({
        "checked": results.len(), "current": count("current"), "available": count("available"), "needsApproval": count("needs_approval"),
        "updated": count("updated"), "failed": failed, "skipped": count("skipped"), "complete": failed == 0 && catalog_current,
    })
}

/// Writes a check into the record: always as the last attempt (`lastCheck`), and, when it was complete, as the last good one
/// (`lastGoodCheck`), which a later failed attempt leaves alone.
fn record_check(record: &mut Value, outcome: &Value) {
    record["lastCheck"] = outcome.clone();
    let complete = outcome.get("error").is_none() && outcome["summary"]["complete"] == true;
    if complete {
        record["lastGoodCheck"] = json!({ "at": outcome["at"], "summary": outcome["summary"] });
    }
}

/// A check's per-package result for something installed from the marketplace but not updatable now.
fn skipped(id: &str, title: &str, from: Option<&str>, code: &str, reason: &str) -> Value {
    json!({ "id": id, "title": title, "from": from, "status": "skipped", "code": code, "reason": reason })
}

/// Checks the catalog for updates to what this app installed from it. With `apply`, an update that asks for no new permission is
/// installed; one that does waits for the user. Every package installed from it gets a result (current, available, waiting for
/// approval, updated, failed or skipped with its reason) and the totals. The outcome is kept in the record (`lastCheck`, and
/// `lastGoodCheck` when complete) and returned.
pub async fn check_updates(app: &App, apply: bool) -> Value {
    let m = &app.marketplace;
    let _one = m.updating.lock().await;
    let at = now().to_string();
    let ring = crate::packages::ring_of(app);
    // what was removed or replaced since is no longer the marketplace's to update; settled before anything is read from the record
    if let Some(disk) = app.packages.installed_on_disk(&ring) {
        let _ = m.reconcile(&disk);
    }
    let outcome = match m.catalog(true).await {
        Err(why) => json!({ "at": at, "error": why, "results": [], "summary": summarize(&[], false) }),
        Ok(catalog) => {
            let current = catalog.is_current(now());
            let disk = app.packages.installed_on_disk(&ring);
            let from_marketplace = m.record().get("installed").cloned().unwrap_or_else(|| json!({}));
            let mut ids: Vec<String> = from_marketplace.as_object().map(|o| o.keys().cloned().collect()).unwrap_or_default();
            ids.sort();
            let mut results = Vec::new();
            for id in &ids {
                let listing = catalog.packages.iter().find(|l| l.id == *id);
                let title = listing.map_or(id.as_str(), |l| l.title.as_str());
                let Some(disk) = disk.as_ref() else {
                    results.push(skipped(id, title, None, "unreadable", "The packages folder can't be read"));
                    continue;
                };
                let local = disk.iter().find(|d| d.id == *id);
                let from = local.and_then(|d| d.version.as_deref());
                match ownership(from_marketplace.get(id), local) {
                    Ownership::Unreadable => {
                        results.push(skipped(
                            id,
                            title,
                            None,
                            "unreadable",
                            "The installed package can't be read now: it is looked at again at the next check",
                        ));
                        continue;
                    }
                    Ownership::No => continue,
                    Ownership::Held => {
                        results.push(skipped(id, title, from, "held", "A folder you are testing is loaded in its place"));
                        continue;
                    }
                    Ownership::Unverified => {
                        results.push(skipped(
                            id,
                            title,
                            from,
                            "unverified",
                            "Where this copy came from can't be confirmed: update it yourself from its listing",
                        ));
                        continue;
                    }
                    Ownership::Verified => {}
                }
                let (Some(local), Some(h)) = (local, from) else {
                    results.push(skipped(id, title, None, "unreadable", "The installed package can't be read"));
                    continue;
                };
                let Some(listing) = listing else {
                    results.push(skipped(id, title, Some(h), "not_listed", "Themely's catalog no longer lists it"));
                    continue;
                };
                let Some(o) = offered(listing, &app.cfg.version) else {
                    results.push(skipped(
                        id,
                        title,
                        Some(h),
                        "needs_newer_app",
                        "No version of it runs on this version of InfoPanel Studio",
                    ));
                    continue;
                };
                let mut result = json!({ "id": id, "title": title, "from": h, "to": o.version });
                if !newer(&o.version, h) {
                    result["status"] = json!("current");
                } else {
                    let new_grants = added_grants(&o.grants, &local.grants);
                    if !new_grants.is_empty() {
                        result["status"] = json!("needs_approval");
                        result["newGrants"] = json!(new_grants);
                    } else if !(apply && current) {
                        result["status"] = json!("available");
                    } else {
                        // only the bytes judged above are replaced: `install` refuses if the folder changed during the download
                        match install_locked(app, id, Some(&o.version), local.manifest_sha256.as_deref()).await {
                            Ok(_) => result["status"] = json!("updated"),
                            Err(f) => {
                                result["status"] = json!("failed");
                                result["error"] = json!(f.message);
                                result["code"] = json!(f.code);
                            }
                        }
                    }
                }
                results.push(result);
            }
            json!({ "at": at, "results": results, "summary": summarize(&results, current) })
        }
    };
    let disk = app.packages.installed_on_disk(&ring);
    if let Err(e) = m.update_record(|record| {
        if let Some(disk) = &disk {
            reconcile(record, disk);
        }
        record_check(record, &outcome);
    }) {
        log::warn!(target: "server", "Marketplace: the last check couldn't be recorded: {e}");
    }
    outcome
}

/// Automatic updates: a while after start, then every few hours, while they are on.
pub fn start_updates(app: Arc<App>) {
    if !app.marketplace.configured() {
        return;
    }
    let shutdown = app.shutdown.clone();
    crate::supervisor::spawn("marketplace updates", shutdown, move || {
        let app = Arc::clone(&app);
        async move {
            // a package installed but not yet recorded when the app last stopped is found now, not at the first check
            if let Some(disk) = app.packages.installed_on_disk(&crate::packages::ring_of(&app)) {
                let _ = app.marketplace.reconcile(&disk);
            }
            tokio::time::sleep(FIRST_CHECK).await;
            loop {
                if app.marketplace.auto_update() {
                    let outcome = check_updates(&app, true).await;
                    let updated = outcome["results"].as_array().map_or(0, |r| r.iter().filter(|x| x["status"] == "updated").count());
                    if updated > 0 {
                        eprintln!("marketplace: updated {updated} package(s) from Themely");
                    }
                }
                tokio::time::sleep(CHECK_EVERY).await;
            }
        }
    });
}

async fn handle_view(app: &App, force: bool) -> Response<Body> {
    let m = &app.marketplace;
    if !m.configured() {
        return http::json(200, &json!({ "configured": false, "packages": [] }));
    }
    let (record, unknown) = match m.read_record() {
        Ok(record) => (record, None),
        Err(e) => (json!({}), Some(e)),
    };
    let common = json!({
        "configured": true,
        "appVersion": app.cfg.version,
        "autoUpdate": m.auto_update(),
        "lastCheck": record.get("lastCheck").cloned().unwrap_or(Value::Null),
        "lastGoodCheck": record.get("lastGoodCheck").cloned().unwrap_or(Value::Null),
        "signedIn": m.token().is_some(),
        "recordDamaged": unknown == Some(RecordError::Damaged),
    });
    let catalog = match m.catalog(force).await {
        Ok(c) => c,
        Err(why) => {
            let mut out = common;
            out["error"] = json!(why);
            out["packages"] = json!([]);
            return http::json(200, &out);
        }
    };
    let ids: Vec<String> = catalog.packages.iter().filter(|l| !l.versions.is_empty()).map(|l| l.id.clone()).collect();
    fill_stats(m, &ids).await;
    let from_marketplace = m.record().get("installed").cloned().unwrap_or_else(|| json!({}));
    let ring = crate::packages::ring_of(app);
    let (have, disk) = match (app.packages.summary(&ring), app.packages.installed_on_disk(&ring)) {
        (Ok(have), Some(disk)) => (have, disk),
        (Ok(have), None) if !app.packages.enabled() => (have, vec![]),
        // a listing without its installed version would offer to install it again
        _ => return fail(503, crate::store_folder::UNREADABLE, "the installed packages can't be read right now").reply(),
    };
    let app_version = app.cfg.version.as_str();
    let items: Vec<Value> = catalog
        .packages
        .iter()
        .map(|l| {
            let local = have.iter().find(|p| p.id == l.id);
            let own = ownership(from_marketplace.get(&l.id), disk.iter().find(|d| d.id == l.id));
            let installed = local.filter(|p| p.origin == "import").and_then(|p| p.version.clone());
            let offer = offered(l, app_version);
            let update = match (&offer, &installed) {
                (Some(o), Some(h)) => newer(&o.version, h),
                _ => false,
            };
            let new_grants = match (&offer, local) {
                (Some(o), Some(p)) if update => added_grants(&o.grants, &p.grants),
                _ => vec![],
            };
            json!({
                "id": l.id, "kind": l.kind.word(), "title": l.title, "author": { "login": l.author, "verified": l.author_verified },
                "latest": l.latest, "offered": offer.as_ref().map(|o| o.version.clone()), "installed": installed,
                "origin": local.map(|p| p.origin), "manifestSha256": local.and_then(|p| p.manifest_sha256.as_deref()),
                "state": local.and_then(|p| p.state).map(State::word), "unreadable": local.is_some_and(|p| p.unreadable),
                "fromMarketplace": matches!(own, Ownership::Verified | Ownership::Held | Ownership::Unreadable), "ownership": own.word(),
                "update": update, "newGrants": new_grants, "stats": m.stats_of(&l.id),
                "versions": l.versions.iter().map(|v| json!({ "version": v.version, "minAppVersion": v.min_app_version, "reviewLevel": v.review_level, "grants": v.grants, "size": v.size })).collect::<Vec<_>>(),
                "pulled": l.pulled.iter().map(|p| json!({ "version": p.version, "reason": p.reason })).collect::<Vec<_>>(),
            })
        })
        .collect();
    let mut out = common;
    out["current"] = json!(catalog.is_current(now()));
    out["sequence"] = json!(catalog.sequence);
    out["expiresAt"] = json!(catalog.expires_at.to_string());
    out["packages"] = Value::Array(items);
    http::json(200, &out)
}

/// A listing's display data from Themely, cut to what the studio shows (`GET /packages/{id}`). Unsigned: text and links on
/// Themely's own host only. Each answer also refreshes the listing's stats in the cache the catalog view reads.
async fn details_of(m: &Marketplace, id: &str) -> Result<Value, Failure> {
    let r = m.registry.as_ref().ok_or_else(|| fail(503, "off", "the marketplace isn't set up in this build"))?;
    if !crate::packages::is_package_id(id) {
        return Err(fail(400, "bad_request", "send ?id=<package id>"));
    }
    let got = m.fetch(r, &format!("packages/{id}"), DETAILS_MAX, None).await.map_err(|why| fail(502, "network", why))?;
    match got.status {
        200 => {}
        404 => return Err(fail(404, "not_found", format!("Themely has no published package {id}"))),
        s => return Err(fail(502, "http", format!("packages/{id}: HTTP {s}"))),
    }
    let v: Value = serde_json::from_slice(&got.body).unwrap_or(Value::Null);
    let text = |v: &Value, k: &str, max: usize| v.get(k).and_then(Value::as_str).map(|s| s.chars().take(max).collect::<String>());
    let link = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).and_then(|u| Marketplace::own_url(r, u));
    let author = v.get("author").cloned().unwrap_or(Value::Null);
    let versions: Vec<Value> = v
        .get("versions")
        .and_then(Value::as_array)
        .map(|vs| {
            vs.iter()
                .take(20)
                .map(|x| json!({ "version": text(x, "version", 40), "changelog": text(x, "changelog", 4000), "releasedAt": text(x, "releasedAt", 40) }))
                .collect()
        })
        .unwrap_or_default();
    let rating = v
        .get("rating")
        .filter(|r| r.is_object())
        .map(|r| json!({ "average": r.get("average").and_then(Value::as_f64), "count": r.get("count").and_then(Value::as_u64) }));
    let details = json!({
        "id": id,
        "description": text(&v, "description", 8000),
        "shortDescription": text(&v, "shortDescription", 400),
        "url": link(&v, "url"),
        "price": v.get("price").and_then(Value::as_f64),
        "isFree": v.get("isFree").and_then(Value::as_bool),
        "rating": rating,
        "downloads": v.get("downloads").and_then(Value::as_u64),
        "author": { "name": text(&author, "name", 80), "url": link(&author, "url") },
        "versions": versions,
    });
    m.remember_stats(id, &details);
    Ok(details)
}

async fn handle_details(app: &App, id: Option<String>) -> Response<Body> {
    match details_of(&app.marketplace, id.as_deref().unwrap_or("")).await {
        Ok(details) => {
            let mut reply = http::json(200, &details);
            reply.headers_mut().insert("Cache-Control", axum::http::HeaderValue::from_static("no-store"));
            reply
        }
        Err(f) => f.reply(),
    }
}

/// Fills the stats cache for listings it lacks or holds stale, a few at a time and within a short budget, so the view never waits
/// long; what didn't fit is fetched on a later view. Themely has no bulk endpoint, and its package API allows 120 requests a minute.
async fn fill_stats(m: &Marketplace, ids: &[String]) {
    use futures_util::StreamExt;
    let wanted: Vec<String> = ids.iter().filter(|id| !m.stats_fresh(id)).take(STATS_PER_VIEW).cloned().collect();
    if wanted.is_empty() {
        return;
    }
    let all =
        futures_util::stream::iter(wanted).map(|id| async move { details_of(m, &id).await.ok() }).buffer_unordered(4).collect::<Vec<_>>();
    let _ = tokio::time::timeout(STATS_BUDGET, all).await;
}

/// A small JSON body (an empty one is `{}`), or None when it is too large.
async fn json_body(req: &mut Req) -> Option<Value> {
    match req.read_body(8 * 1024).await {
        Ok(text) if text.trim().is_empty() => Some(json!({})),
        Ok(text) => Some(serde_json::from_str(&text).unwrap_or(Value::Null)),
        Err(_) => None,
    }
}

fn too_large() -> Response<Body> {
    http::closing(http::text(413, "the body is too large"))
}

/// /api/marketplace and below.
pub async fn handle(app: &App, mut req: Req) -> std::io::Result<Response<Body>> {
    let m = &app.marketplace;
    let write = matches!(req.method, Method::POST | Method::DELETE);
    if write {
        if let Some(refusal) = app.packages.write_refusal(&req) {
            return Ok(http::text(403, refusal));
        }
    }
    let reply = match (req.path.as_str(), &req.method) {
        ("/api/marketplace", &Method::GET) => handle_view(app, req.query("refresh").is_some()).await,
        ("/api/marketplace/install", &Method::POST) => {
            let body = match json_body(&mut req).await {
                Some(b) => b,
                None => return Ok(too_large()),
            };
            let Some(id) = body.get("id").and_then(Value::as_str) else {
                return Ok(fail(400, "bad_request", "send { \"id\", \"version\"? }").reply());
            };
            match install_version(app, id, body.get("version").and_then(Value::as_str)).await {
                Ok(done) => http::json(200, &done),
                Err(f) => f.reply(),
            }
        }
        ("/api/marketplace/details", &Method::GET) => handle_details(app, req.query("id")).await,
        ("/api/marketplace/updates", &Method::POST) => {
            if !m.configured() {
                return Ok(fail(503, "off", "the marketplace isn't set up in this build").reply());
            }
            let body = match json_body(&mut req).await {
                Some(b) => b,
                None => return Ok(too_large()),
            };
            let apply = body.get("apply").and_then(Value::as_bool).unwrap_or_else(|| m.auto_update());
            http::json(200, &check_updates(app, apply).await)
        }
        ("/api/marketplace/settings", &Method::POST) => {
            let body = match json_body(&mut req).await {
                Some(b) => b,
                None => return Ok(too_large()),
            };
            let Some(auto) = body.get("autoUpdate").and_then(Value::as_bool) else {
                return Ok(fail(400, "bad_request", "send { \"autoUpdate\": true | false }").reply());
            };
            if let Err(e) = m.read_record() {
                return Ok(fail(503, "record_unread", e.to_string()).reply());
            }
            m.update_record(|record| record["autoUpdate"] = json!(auto))?;
            http::json(200, &json!({ "autoUpdate": auto }))
        }
        ("/api/marketplace/record", &Method::POST) => match m.new_record().await {
            Ok(()) => http::empty(204),
            Err(f) => f.reply(),
        },
        ("/api/marketplace/account", &Method::GET) => http::json(200, &m.account_view()),
        ("/api/marketplace/account", &Method::DELETE) => {
            m.sign_out()?;
            http::json(200, &m.account_view())
        }
        ("/api/marketplace/account/signin", &Method::POST) => match m.start_signin().await {
            Ok(v) => http::json(200, &v),
            Err(f) => f.reply(),
        },
        ("/api/marketplace/account/poll", &Method::POST) => match m.poll_signin().await {
            Ok(v) => http::json(200, &v),
            Err(f) => f.reply(),
        },
        (
            "/api/marketplace"
            | "/api/marketplace/install"
            | "/api/marketplace/details"
            | "/api/marketplace/updates"
            | "/api/marketplace/settings"
            | "/api/marketplace/record"
            | "/api/marketplace/account"
            | "/api/marketplace/account/signin"
            | "/api/marketplace/account/poll",
            _,
        ) => http::empty(405),
        _ => http::empty(404),
    };
    Ok(reply)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_compare_as_semver() {
        assert!(newer("1.0.1", "1.0.0"));
        assert!(newer("1.10.0", "1.9.0"));
        assert!(!newer("1.0.0", "1.0.0"));
        assert!(!newer("1.0.0", "1.0.1"));
        assert!(!newer("not a version", "1.0.0"));
    }

    #[test]
    fn an_update_names_only_the_permissions_it_adds() {
        let have = vec!["sensors:libre.".to_string()];
        assert!(added_grants(&have, &have).is_empty());
        assert!(added_grants(&[], &have).is_empty());
        assert_eq!(added_grants(&["sensors:libre.".into(), "permission:storage".into()], &have), vec!["permission:storage".to_string()]);
    }

    #[test]
    fn a_check_is_summed_and_only_a_complete_one_is_the_last_good() {
        let rows = [
            json!({ "status": "current" }),
            json!({ "status": "available" }),
            json!({ "status": "needs_approval" }),
            json!({ "status": "skipped" }),
        ];
        let sum = summarize(&rows, true);
        assert_eq!(
            (sum["checked"].as_u64(), sum["current"].as_u64(), sum["skipped"].as_u64(), sum["complete"].as_bool()),
            (Some(4), Some(1), Some(1), Some(true))
        );
        let failed = summarize(&[json!({ "status": "failed" }), json!({ "status": "updated" })], true);
        assert_eq!((failed["failed"].as_u64(), failed["updated"].as_u64(), failed["complete"].as_bool()), (Some(1), Some(1), Some(false)));
        assert_eq!(summarize(&[], false)["complete"], false, "an expired or unread catalog is not a complete check");

        let mut record = json!({});
        record_check(&mut record, &json!({ "at": "t1", "results": [], "summary": summarize(&rows, true) }));
        assert_eq!((record["lastCheck"]["at"].as_str(), record["lastGoodCheck"]["at"].as_str()), (Some("t1"), Some("t1")));
        record_check(&mut record, &json!({ "at": "t2", "results": [], "summary": failed.clone() }));
        record_check(&mut record, &json!({ "at": "t3", "error": "offline", "results": [], "summary": summarize(&[], false) }));
        assert_eq!(
            (record["lastCheck"]["at"].as_str(), record["lastGoodCheck"]["at"].as_str()),
            (Some("t3"), Some("t1")),
            "a failed attempt leaves the last good check alone"
        );
    }

    /// The marketplace of `dir` as a start opens it.
    fn started(dir: &std::path::Path) -> Marketplace {
        Marketplace::new(dir, Arc::new(ThemelyKeys::fixed(dir, vec![])))
    }

    #[test]
    fn a_record_that_cannot_be_read_stays_as_it_is_start_after_start() {
        let pulled = json!([{ "id": "plugin.a.b", "version": "1.0.0", "reason": "malware" }]);
        let whole = json!({ "pulled": pulled, "installed": { "plugin.a.b": "1.0.0" } }).to_string();
        for bad in [&whole[..whole.len() - 1], "", "[]", "null"] {
            let dir = tempfile::tempdir().unwrap();
            let file = dir.path().join("marketplace.json");
            std::fs::write(&file, bad).unwrap();
            for _ in 0..2 {
                let m = started(dir.path());
                assert!(!m.record_known(), "{bad:?}");
                assert!(m.reconcile(&[]).is_err(), "{bad:?}");
                m.disown("plugin.a.b");
                assert_eq!(std::fs::read_to_string(&file).unwrap(), bad, "what it may say of pulled versions is kept");
            }
        }
        let dir = tempfile::tempdir().unwrap();
        started(dir.path()).reconcile(&[]).unwrap();
        assert!(started(dir.path()).record_known(), "no record yet is an empty one");
    }

    #[test]
    fn what_a_damaged_record_still_says_of_pulls_and_the_sequence_is_kept() {
        let pull = |id: &str, reason: &str| json!({ "id": id, "version": "1.0.0", "reason": reason });
        let pulled = json!([pull("plugin.a.b", "it says \"seen\": 99 and ]}, twice"), pull("plugin.a.c", "malware")]);
        let installed = json!({ "plugin.a.d": { "version": "1.0.0", "manifestSha256": "aa" } });
        let pending = json!({ "id": "plugin.a.e", "version": "1.0.0", "manifestSha256": "aa" });
        let whole = json!({ "installed": installed, "seen": 87, "pulled": pulled, "pending": pending }).to_string();
        let ids = |text: &str| {
            let (seen, kept) = salvage(text.as_bytes());
            (seen, kept.iter().map(|p| p["id"].as_str().unwrap().to_string()).collect::<Vec<_>>())
        };
        let both = vec!["plugin.a.b".to_string(), "plugin.a.c".to_string()];
        assert_eq!(ids(&whole[..whole.len() - 1]), (87, both.clone()), "only what was pulled, not what is installed");
        assert_eq!(ids(&whole[..whole.find("malware").unwrap()]), (87, both[..1].to_vec()), "cut inside the last entry");
        let last = whole.replacen("\"reason\":\"malware\"", "\"reason\" \"malware\"", 1);
        assert_eq!(ids(&last), (87, both[..1].to_vec()), "the whole entries before the damage, and nothing after it");
        assert_eq!(ids(&whole[..whole.find("\"pulled\"").unwrap() - 2]), (8, vec![]), "a number cut short is a lower floor");
        let holed = whole.replacen("\"seen\":87", "\"seen\":8\0", 1);
        assert_eq!(ids(&holed), (0, both.clone()), "a number with damage in it is not known");
        for nothing in ["", "[]", "null", "{", "\0\0\0", "{\"seen\":", "{\"pulled\":[{"] {
            assert_eq!(salvage(nothing.as_bytes()), (0, vec![]), "{nothing:?}");
        }
    }

    #[test]
    fn a_salvaged_pull_is_a_package_and_a_version_and_the_text_read_is_bounded() {
        let pull = |id: &str, version: &str| json!({ "id": id, "version": version, "reason": "malware" });
        let odd = [pull("plugin.a", "1.0.0"), pull("../../x", "1.0.0"), pull("plugin.a.b", "latest"), pull("plugin.a.b", "")];
        let whole = json!({ "pulled": [odd[0], odd[1], odd[2], odd[3], pull("plugin.a.c", "1.0.0")] }).to_string();
        assert_eq!(salvage(&whole.as_bytes()[..whole.len() - 1]).1, [pull("plugin.a.c", "1.0.0")]);
        let pending = r#"{"pulled":[{"id" 1}],"pending":{"id":"plugin.a.d","version":"1.0.0","manifestSha256":"aa"#;
        assert_eq!(salvage(pending.as_bytes()).1, Vec::<Value>::new(), "an install cut short is no pull");
        let far = format!("{}{whole}", " ".repeat(SALVAGE_MAX));
        assert_eq!(salvage(far.as_bytes()), (0, vec![]));
        // crafted to be looked through again and again: a request waits for this
        let started = Instant::now();
        assert_eq!(salvage("{\"pulled\":[".repeat(700).as_bytes()), (0, vec![]));
        assert!(started.elapsed() < Duration::from_secs(2), "{:?}", started.elapsed());
    }

    /// A catalog that pulls `plugin.a.b` 2.0.0.
    fn pulling(expires: &str) -> Catalog {
        let pulled = json!([{ "version": "2.0.0", "reason": "broken", "at": "2026-11-20T09:00:00Z" }]);
        let listing = json!({ "id": "plugin.a.b", "kind": "widget", "title": "B", "author": { "login": "a" }, "latest": "", "versions": [],
            "pulled": pulled });
        let body = json!({ "schema": 1, "sequence": 9, "issuedAt": "2020-01-01T00:00:00Z", "expiresAt": expires, "packages": [listing] });
        catalog::parse(body.to_string().as_bytes()).unwrap()
    }

    #[test]
    fn while_the_record_is_not_known_the_catalog_in_memory_says_what_is_pulled() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("marketplace.json");
        let m = started(dir.path());
        let ids = || m.withdrawn().into_iter().map(|w| w.id.unwrap()).collect::<Vec<_>>();
        let damaged = r#"{"seen":12,"pulled":[{"id":"plugin.old.x","version":"1.0.0","reason":"malware"}]"#;
        std::fs::write(&file, damaged).unwrap();
        assert_eq!(ids(), ["plugin.old.x"], "with no catalog, its own text");
        m.remember(&pulling("2020-02-01T00:00:00Z"));
        assert_eq!(ids(), ["plugin.a.b", "plugin.old.x"], "an expired catalog may miss one");
        m.remember(&pulling("2099-01-01T00:00:00Z"));
        assert_eq!(ids(), ["plugin.a.b"], "a current one names every pull, so one it doesn't name was misread");
        let floor = |damaged: &str| m.floor(damaged.as_bytes());
        assert_eq!((floor(damaged).0, floor("{").0), (12, 9), "the highest sequence of the two");
        let holed = floor(&damaged.replacen("12", "1\0", 1));
        assert_eq!((holed.0, holed.1.len()), (9, 2), "its own pulls are kept while its sequence isn't known");
        assert!(floor("{").1.len() == 1 && floor("{").1[0]["id"] == "plugin.a.b", "what the catalog in memory pulls is kept");
        // a record that can't be opened (here a folder in its place)
        std::fs::remove_file(&file).unwrap();
        std::fs::create_dir(&file).unwrap();
        assert_eq!((m.read_record().err(), ids()), (Some(RecordError::Unread), vec!["plugin.a.b".to_string()]));
    }

    #[test]
    fn a_new_record_needs_a_current_catalog_and_keeps_the_pulls_known_before() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("marketplace.json");
        std::fs::write(&file, "{").unwrap();
        let m = started(dir.path());
        let kept = || vec![json!({ "id": "plugin.gone.x", "version": "1.0.0", "reason": "malware" })];
        let r = m.registry.as_ref().unwrap();
        let refused = m.renew(r, &pulling("2020-02-01T00:00:00Z"), kept()).expect_err("an expired catalog may miss a pull");
        assert_eq!((refused.status, refused.code), (409, "expired"));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "{", "nothing was written");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
        m.renew(r, &pulling("2099-01-01T00:00:00Z"), kept()).unwrap();
        let named: Vec<_> = started(dir.path()).withdrawn().into_iter().map(|w| (w.id.unwrap(), w.version.unwrap())).collect();
        assert_eq!(named, [("plugin.gone.x".into(), "1.0.0".into()), ("plugin.a.b".into(), "2.0.0".into())]);
    }

    fn disk(id: &str, version: &str, sha: &str, state: State, shadowed: bool) -> DiskInstall {
        DiskInstall {
            id: id.into(),
            version: Some(version.into()),
            grants: vec![],
            manifest_sha256: Some(sha.into()),
            state: Some(state),
            shadowed,
        }
    }

    #[test]
    fn ownership_is_the_recorded_bytes_installed_now() {
        let entry = json!({ "version": "1.0.0", "manifestSha256": "aa" });
        let at = |sha: &str, version: &str, shadowed| disk("p", version, sha, State::Verified, shadowed);
        assert_eq!(ownership(Some(&entry), Some(&at("aa", "1.0.0", false))), Ownership::Verified);
        assert_eq!(ownership(Some(&entry), Some(&at("aa", "1.0.0", true))), Ownership::Held);
        assert_eq!(ownership(Some(&entry), Some(&at("bb", "1.0.0", false))), Ownership::Unverified, "other bytes, same id and version");
        assert_eq!(ownership(Some(&entry), Some(&at("aa", "0.9.0", false))), Ownership::Unverified);
        assert_eq!(
            ownership(Some(&json!("1.0.0")), Some(&at("aa", "1.0.0", false))),
            Ownership::Unverified,
            "a legacy record names no bytes"
        );
        assert_eq!(ownership(Some(&entry), None), Ownership::No);
        assert_eq!(ownership(None, Some(&at("aa", "1.0.0", false))), Ownership::No);
    }

    #[test]
    fn an_install_that_stopped_before_its_record_is_found_by_its_bytes() {
        let installed = [disk("p", "1.1.0", "bb", State::Verified, false)];
        // the app stopped after the move into place: the pending bytes are installed, so they are recorded
        let mut record = json!({ "installed": { "p": { "version": "1.0.0", "manifestSha256": "aa" } }, "pending": { "id": "p", "version": "1.1.0", "manifestSha256": "bb" } });
        reconcile(&mut record, &installed);
        assert_eq!(record["installed"]["p"], json!({ "version": "1.1.0", "manifestSha256": "bb" }));
        assert!(record.get("pending").is_none());
        // the app stopped before the move: the old bytes are still there and still owned; the pending note is dropped
        let mut record = json!({ "installed": { "p": { "version": "1.0.0", "manifestSha256": "aa" } }, "pending": { "id": "p", "version": "1.1.0", "manifestSha256": "bb" } });
        reconcile(&mut record, &[disk("p", "1.0.0", "aa", State::Verified, false)]);
        assert_eq!(record["installed"]["p"]["manifestSha256"], "aa");
        assert!(record.get("pending").is_none());
        // a pending note for bytes that are not installed grants nothing
        let mut record = json!({ "pending": { "id": "p", "version": "1.1.0", "manifestSha256": "bb" } });
        reconcile(&mut record, &[disk("p", "1.1.0", "cc", State::Verified, false)]);
        assert_eq!(record["installed"], json!({}));
    }

    #[test]
    fn reconcile_drops_what_is_gone_or_replaced_and_keeps_what_is_shadowed() {
        let mut record = json!({ "installed": {
            "gone": { "version": "1.0.0", "manifestSha256": "aa" },
            "replaced": { "version": "1.0.0", "manifestSha256": "aa" },
            "shadowed": { "version": "1.0.0", "manifestSha256": "aa" },
            "kept": { "version": "1.0.0", "manifestSha256": "aa" },
        } });
        let on_disk = [
            disk("replaced", "1.0.0", "zz", State::Signed, false),
            disk("shadowed", "1.0.0", "aa", State::Verified, true),
            disk("kept", "1.0.0", "aa", State::Verified, false),
        ];
        reconcile(&mut record, &on_disk);
        let mut kept: Vec<&str> = record["installed"].as_object().unwrap().keys().map(String::as_str).collect();
        kept.sort();
        assert_eq!(kept, ["kept", "shadowed"]);
    }

    #[test]
    fn a_legacy_record_is_adopted_only_for_a_countersigned_package_at_its_version() {
        let mut record = json!({ "installed": { "countersigned": "1.0.0", "older": "1.0.0", "unsigned": "1.0.0", "lost": "1.0.0" } });
        let on_disk = [
            disk("countersigned", "1.0.0", "aa", State::Verified, false),
            disk("older", "0.9.0", "bb", State::Verified, false),
            disk("unsigned", "1.0.0", "cc", State::Unverified, false),
        ];
        reconcile(&mut record, &on_disk);
        assert_eq!(record["installed"]["countersigned"], json!({ "version": "1.0.0", "manifestSha256": "aa" }));
        assert_eq!(record["installed"]["older"], "1.0.0", "kept as it was: unverified");
        assert_eq!(record["installed"]["unsigned"], "1.0.0");
        assert!(record["installed"].get("lost").is_none());
    }

    #[test]
    fn a_file_install_keeps_the_claim_only_for_the_recorded_bytes() {
        let mut record = json!({ "installed": { "p": { "version": "1.0.0", "manifestSha256": "aa" }, "q": "1.0.0" } });
        forget(&mut record, "p", Some("aa"));
        assert!(record["installed"].get("p").is_some());
        forget(&mut record, "p", Some("bb"));
        assert!(record["installed"].get("p").is_none());
        forget(&mut record, "q", Some("aa"));
        assert!(record["installed"].get("q").is_none(), "a legacy record can't vouch for a file");
    }

    #[test]
    fn a_package_that_cannot_be_read_keeps_its_record() {
        let unreadable = DiskInstall { id: "p".into(), version: None, grants: vec![], manifest_sha256: None, state: None, shadowed: false };
        let entry = json!({ "version": "1.0.0", "manifestSha256": "aa" });
        assert_eq!(ownership(Some(&entry), Some(&unreadable)), Ownership::Unreadable);
        let mut record = json!({ "installed": { "p": entry, "q": "1.0.0" } });
        reconcile(&mut record, &[unreadable.clone(), DiskInstall { id: "q".into(), ..unreadable }]);
        assert_eq!(record["installed"]["p"]["manifestSha256"], "aa", "not proof of replacement");
        assert_eq!(record["installed"]["q"], "1.0.0");
    }

    #[test]
    fn errors_read_both_shapes() {
        assert_eq!(themely_code(br#"{"error":{"code":"not_purchased","message":"x"}}"#).as_deref(), Some("not_purchased"));
        assert_eq!(themely_code(br#"{"error":"authorization_pending"}"#).as_deref(), Some("authorization_pending"));
        assert_eq!(themely_code(b"nope"), None);
    }
}

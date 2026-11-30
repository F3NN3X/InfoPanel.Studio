// The Themely marketplace (docs/themely-contract.md, Phase 7): the signed catalog of reviewed widget and theme packages, installs
// from it, and the versions it pulls. The app trusts only what it verifies itself (`ips_package::catalog::verify`):
// - the catalog: Themely's signature with a pinned key, a sequence at least the highest seen (kept in DATA_DIR/marketplace.json),
//   an expiry in the future (an expired catalog still pulls versions but offers no installs);
// - a download: its SHA-256 is the catalog's, the grants ips-package computes are the listed ones, and Themely's countersigned
//   statement (fetched beside it, as themely.json) holds for these files, so the stored package evaluates Verified or Checked.
//
// Requests go only to themely.dev, through the guarded client (no redirects, no proxy, capped bodies). A catalog whose signature
// doesn't verify is fetched again with the signature of the sequence the catalog says it is (a CDN can serve the two files from
// different rebuilds); otherwise the last good catalog is kept.
//
// GET  /api/marketplace            the catalog as the app sees it: configured, current, sequence, the listings with each one's
//                                  installed version and whether an update is offered, or why there is no catalog
// POST /api/marketplace/install    `{ "id", "version"? }` (latest when left out): downloads, verifies and installs it (packages.rs)
//
// Themely's keys are pinned here (`THEMELY_KEYS`), empty until its owner confirms the production key; without one the marketplace
// is off. A debug build can point at another registry with IPS_REGISTRY (its `/api/v1/` URL) and IPS_REGISTRY_KEY (a key line),
// recorded in marketplace-dev.json so a test catalog's sequence never blocks the real one. Release builds ignore both.

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use axum::body::Body;
use axum::http::{Method, Response};
use ips_package::archive;
use ips_package::catalog::{self, Catalog, Refused};
use ips_package::check::Withdrawn;
use ips_package::sign::{sha256_hex, Key, COUNTERSIG};
use ips_package::{check, evaluate, Options, State};
use serde_json::{json, Value};

use crate::guarded_net::{self, GuardedClient};
use crate::http::{self, Req};
use crate::App;

/// Themely's API, and the only host the marketplace reaches.
pub const BASE: &str = "https://themely.dev/api/v1/";
pub const HOSTS: [&str; 1] = ["themely.dev"];
/// Themely's catalog, statement and revoke-list keys (minisign key lines), more than one while a key rotates. Empty until the
/// owner confirms the production key (docs/themely-contract.md, Keys and rotation).
pub const THEMELY_KEYS: &[&str] = &[];

const CATALOG_MAX: usize = 4 * 1024 * 1024;
const STATEMENT_MAX: usize = 64 * 1024;
const ZIP_MAX: usize = archive::DEFAULT_LIMITS.max_bytes as usize + 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(30);
/// A verified catalog is used this long before it is fetched again.
const FRESH: Duration = Duration::from_secs(300);

/// Where the marketplace reaches, with what keys, and where its record is kept.
struct Registry {
    base: url::Url,
    keys: Vec<Key>,
    hosts: Vec<String>,
    client: GuardedClient,
    record: PathBuf,
}

pub struct Marketplace {
    registry: Option<Registry>,
    cached: Mutex<Option<(Instant, Catalog)>>,
}

/// The pinned keys of a release build.
pub fn pinned_keys() -> Vec<Key> {
    THEMELY_KEYS.iter().filter_map(|k| Key::parse(k).ok()).collect()
}

impl Marketplace {
    pub fn new(data_dir: &std::path::Path) -> Self {
        #[cfg(debug_assertions)]
        if let (Some(base), Some(key)) = (crate::env::non_empty("IPS_REGISTRY"), crate::env::non_empty("IPS_REGISTRY_KEY")) {
            // A test registry may be on this computer or the LAN: the client reaches any address, and only its own host.
            let registry = url::Url::parse(&base).ok().zip(Key::parse(&key).ok()).map(|(base, key)| {
                let hosts = base.host_str().map(|h| vec![h.to_string()]).unwrap_or_default();
                let client = GuardedClient::with(guarded_net::os_lookup(), std::sync::Arc::new(|_| false)).expect("a client");
                Registry { base, keys: vec![key], hosts, client, record: data_dir.join("marketplace-dev.json") }
            });
            return Self { registry, cached: Mutex::new(None) };
        }
        let keys = pinned_keys();
        let registry = (!keys.is_empty()).then(|| Registry {
            base: url::Url::parse(BASE).expect("the base is a URL"),
            keys,
            hosts: HOSTS.iter().map(|h| h.to_string()).collect(),
            client: GuardedClient::new(true).expect("a client"),
            record: data_dir.join("marketplace.json"),
        });
        Self { registry, cached: Mutex::new(None) }
    }

    pub fn configured(&self) -> bool {
        self.registry.is_some()
    }

    /// Themely's keys as the package trust uses them (packages.rs `ring`).
    pub fn keys(&self) -> Vec<Key> {
        self.registry.as_ref().map(|r| r.keys.clone()).unwrap_or_default()
    }

    /// The record: the highest sequence seen, what was installed from the marketplace, and the pulled versions of those.
    fn record(&self) -> Value {
        self.registry.as_ref().and_then(|r| crate::store::read_json(&r.record)).unwrap_or_else(|| json!({}))
    }

    fn write_record(&self, record: &Value) -> std::io::Result<()> {
        let Some(r) = &self.registry else {
            return Ok(());
        };
        if let Some(parent) = r.record.parent() {
            std::fs::create_dir_all(parent)?;
        }
        crate::store::write_atomic(&r.record, record.to_string().as_bytes())
    }

    /// The pulled versions this app knows of, as package trust withdraws them.
    pub fn withdrawn(&self) -> Vec<Withdrawn> {
        self.record()
            .get("pulled")
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(|p| {
                        Some(Withdrawn {
                            id: Some(p.get("id")?.as_str()?.to_string()),
                            version: Some(p.get("version")?.as_str()?.to_string()),
                            manifest_sha256: None,
                            reason: format!(
                                "Themely pulled this version: {}",
                                p.get("reason").and_then(Value::as_str).unwrap_or("no reason given")
                            ),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default()
    }

    async fn get(&self, r: &Registry, path: &str, max: usize) -> Result<guarded_net::Fetched, String> {
        let url = r
            .base
            .join(path.trim_start_matches('/').strip_prefix("api/v1/").unwrap_or(path.trim_start_matches('/')))
            .map_err(|e| e.to_string())?;
        let call = async {
            r.client.check_listed(&url, &r.hosts).await?;
            let ua = format!("InfoPanel-Studio/{}", crate::env::version());
            let got = r.client.get(&url, &[("User-Agent", &ua)], max).await?;
            match got.status {
                200 => Ok(got),
                300..=399 => Err(format!("{path}: Themely answered with a redirect, which it never sends")),
                s => Err(format!("{path}: HTTP {s}")),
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

    /// The catalog: the cached one while fresh, else fetched and verified; the record's sequence and pulled versions follow it.
    pub async fn catalog(&self, force: bool) -> Result<Catalog, String> {
        let r = self.registry.as_ref().ok_or("the marketplace isn't set up in this build")?;
        if let Some(c) = self.fresh().filter(|_| !force) {
            return Ok(c);
        }
        let mut record = self.record();
        let seen = record.get("seen").and_then(Value::as_u64).unwrap_or(0);
        let body = self.get(r, "catalog.json", CATALOG_MAX).await?;
        let sig = self.get(r, "catalog.json.minisig", 16 * 1024).await?;
        let text = String::from_utf8_lossy(&sig.body).into_owned();
        let verified = match catalog::verify(&body.body, &text, &r.keys, seen) {
            Err(Refused::Signature) => {
                // The two files from different rebuilds behind a CDN: the signature of the sequence the catalog says it is.
                let sequence = body.headers.get("x-catalog-sequence").and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<u64>().ok());
                match sequence {
                    Some(n) => {
                        let again = self.get(r, &format!("catalog/{n}.json.minisig"), 16 * 1024).await?;
                        catalog::verify(&body.body, &String::from_utf8_lossy(&again.body), &r.keys, seen)
                    }
                    None => Err(Refused::Signature),
                }
            }
            other => other,
        };
        let c = verified.map_err(|e| e.to_string())?;
        // What this app installed from the marketplace and Themely has pulled since: kept, so it stays off with no network.
        let installed = record.get("installed").cloned().unwrap_or_else(|| json!({}));
        let mut pulled: Vec<Value> = record.get("pulled").and_then(Value::as_array).cloned().unwrap_or_default();
        for listing in &c.packages {
            if installed.get(&listing.id).is_none() {
                continue;
            }
            for p in &listing.pulled {
                if !pulled.iter().any(|x| x["id"] == listing.id.as_str() && x["version"] == p.version.as_str()) {
                    pulled.push(json!({ "id": listing.id, "version": p.version, "reason": p.reason }));
                }
            }
        }
        record["seen"] = json!(c.sequence.max(seen));
        record["pulled"] = Value::Array(pulled);
        self.write_record(&record).map_err(|e| e.to_string())?;
        self.remember(&c);
        Ok(c)
    }

    fn note_installed(&self, id: &str, version: &str) -> std::io::Result<()> {
        let mut record = self.record();
        if !record.get("installed").is_some_and(Value::is_object) {
            record["installed"] = json!({});
        }
        record["installed"][id] = json!(version);
        self.write_record(&record)
    }
}

fn error(status: u16, message: impl Into<String>) -> Response<Body> {
    http::json(status, &json!({ "error": message.into() }))
}

async fn handle_view(app: &App, force: bool) -> Response<Body> {
    let m = &app.marketplace;
    if !m.configured() {
        return http::json(200, &json!({ "configured": false, "packages": [] }));
    }
    let catalog = match m.catalog(force).await {
        Ok(c) => c,
        Err(why) => return http::json(200, &json!({ "configured": true, "error": why, "packages": [] })),
    };
    let record = m.record();
    let installed = record.get("installed").cloned().unwrap_or_else(|| json!({}));
    let now = jiff::Timestamp::now();
    let app_version = app.cfg.version.as_str();
    let items: Vec<Value> = catalog
        .packages
        .iter()
        .map(|l| {
            let have = installed.get(&l.id).and_then(Value::as_str);
            let runs = |min: &Option<String>| min.as_deref().is_none_or(|v| ips_package::manifest::app_runs(app_version, v));
            let offered = l.versions.iter().find(|v| runs(&v.min_app_version)).map(|v| v.version.clone());
            json!({
                "id": l.id, "kind": l.kind.word(), "title": l.title, "author": { "login": l.author, "verified": l.author_verified },
                "latest": l.latest, "offered": offered, "installed": have,
                "update": offered.as_deref().is_some_and(|o| have.is_some_and(|h| h != o)),
                "versions": l.versions.iter().map(|v| json!({ "version": v.version, "minAppVersion": v.min_app_version, "reviewLevel": v.review_level, "grants": v.grants, "size": v.size })).collect::<Vec<_>>(),
                "pulled": l.pulled.iter().map(|p| json!({ "version": p.version, "reason": p.reason })).collect::<Vec<_>>(),
            })
        })
        .collect();
    http::json(200, &json!({ "configured": true, "current": catalog.is_current(now), "sequence": catalog.sequence, "packages": items }))
}

async fn handle_install(app: &App, mut req: Req) -> std::io::Result<Response<Body>> {
    let m = &app.marketplace;
    if let Some(refusal) = app.packages.write_refusal(&req) {
        return Ok(http::text(403, refusal));
    }
    let Some(r) = m.registry.as_ref() else {
        return Ok(error(503, "the marketplace isn't set up in this build"));
    };
    let Ok(text) = req.read_body(8 * 1024).await else {
        return Ok(http::closing(http::text(413, "the body is too large")));
    };
    let body: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    let Some(id) = body.get("id").and_then(Value::as_str) else {
        return Ok(error(400, "send { \"id\", \"version\"? }"));
    };
    let catalog = match m.catalog(false).await {
        Ok(c) => c,
        Err(why) => return Ok(error(502, why)),
    };
    if !catalog.is_current(jiff::Timestamp::now()) {
        return Ok(error(409, "Themely's catalog has expired: nothing installs until it is signed again"));
    }
    let Some(listing) = catalog.packages.iter().find(|l| l.id == id) else {
        return Ok(error(404, format!("{id} isn't in Themely's catalog")));
    };
    let want = body.get("version").and_then(Value::as_str).unwrap_or(&listing.latest);
    let Some(version) = listing.versions.iter().find(|v| v.version == want) else {
        return Ok(error(404, format!("{id} {want} isn't offered")));
    };
    if let Some(min) = &version.min_app_version {
        if !ips_package::manifest::app_runs(&app.cfg.version, min) {
            return Ok(error(409, format!("{id} {want} needs InfoPanel Studio {min} or later")));
        }
    }
    let zip = match m.get(r, &version.download, ZIP_MAX).await {
        Ok(got) => got.body,
        Err(why) => return Ok(error(502, why)),
    };
    if sha256_hex(&zip) != version.sha256 {
        return Ok(error(422, "the download isn't the file Themely's catalog lists"));
    }
    let statement = match m.get(r, &version.statement, STATEMENT_MAX).await {
        Ok(got) => got.body,
        Err(why) => return Ok(error(502, why)),
    };
    let mut files = match archive::read_zip(&zip, &crate::packages::LIMITS) {
        Ok(files) => files,
        Err(problems) => return Ok(error(422, problems.join("; "))),
    };
    // The statement Themely signs travels beside the package; it is stored with it, so the package verifies on every read.
    files.retain(|(p, _)| p != COUNTERSIG);
    files.push((COUNTERSIG.to_string(), statement));
    files.sort_by(|a, b| a.0.as_bytes().cmp(b.0.as_bytes()));
    let report = match check(&files, &Options::default()) {
        Ok(report) => report,
        Err(problems) => return Ok(error(422, problems.join("; "))),
    };
    if report.manifest.id != id || report.manifest.version != want {
        return Ok(error(422, "the download is another package than the catalog names"));
    }
    if report.grants != version.grants {
        return Ok(error(422, "the package asks for other permissions than Themely's catalog lists"));
    }
    let ring = crate::packages::ring_of(app);
    let trust = evaluate(&files, &report, &ring);
    if !matches!(trust.state, State::Verified | State::Checked) {
        return Ok(error(
            422,
            format!("Themely's countersignature doesn't hold for it: {}", trust.reason.unwrap_or_else(|| trust.state.word().into())),
        ));
    }
    if let Err((status, message)) = app.packages.install(&files, &report, &trust, &ring)? {
        return Ok(error(status, message));
    }
    m.note_installed(id, want)?;
    Ok(http::json(200, &json!({ "id": id, "version": want, "trust": trust.to_json(), "grants": report.grants })))
}

/// /api/marketplace and below.
pub async fn handle(app: &App, req: Req) -> std::io::Result<Response<Body>> {
    match (req.path.as_str(), &req.method) {
        ("/api/marketplace", &Method::GET) => {
            let force = req.query("refresh").is_some();
            Ok(handle_view(app, force).await)
        }
        ("/api/marketplace/install", &Method::POST) => handle_install(app, req).await,
        ("/api/marketplace" | "/api/marketplace/install", _) => Ok(http::empty(405)),
        _ => Ok(http::empty(404)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_key_is_pinned_until_themely_confirms_one() {
        assert!(THEMELY_KEYS.is_empty(), "pin only a key Themely's owner confirmed (not keys.json)");
        assert!(pinned_keys().is_empty());
    }
}

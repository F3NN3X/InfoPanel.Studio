// Packages (docs/package-format.md, docs/plugin-packages.md): widget and theme packages in the new format, installed into
// DATA_DIR/packages/<id>/ or loaded unpacked from a folder on this computer. `ips-package` is the only reader of what a package
// is: every install, list and file read runs its archive rules, manifest check and trust evaluation on the files as they are
// now, so a folder edited on disk is checked again, never taken from an earlier answer.
//
// GET    /api/packages                 list: id, kind, title, version, size, origin (`import`, `unpacked`), manifestSha256,
//                                      grants, trust ({ state, signer, reason }), the manifest; a package that no longer passes
//                                      is listed with its `problems`, and its files are not served
// POST   /api/packages                 install: `{ "zip": "<base64>" }` or `{ "files": [{ "path", "data" }] }`; with `?check=1`
//                                      only checked (the install sheet): the same view, `checkOnly`, and what is installed under
//                                      that id now (`installed`: origin, version, grants), with nothing written
// POST   /api/packages/unpacked        load unpacked: `{ "path": "<folder>" }` (served in place, read again on every request)
// DELETE /api/packages/<id>            remove an installed package, or forget an unpacked folder
// POST   /api/packages/<id>/pack       an unpacked folder as the ZIP Themely takes (from this computer only)
// GET    /api/packages/<id>/<file>     one file, typed by its extension, `nosniff`, a CSP that allows nothing
//
// Writes need `X-Dashboard-Package: 1` and come from this computer unless ALLOW_REMOTE_UPLOAD=1; loading unpacked folders is from
// this computer only, whatever that says (it names a path on this computer). `USER_PACKAGES=off` turns every route off, and each
// answer then says `X-User-Packages: off`.
//
// Replacing an installed package keeps its trust: a package signed by a publisher or countersigned by Themely is replaced only by
// one with the same signer, and never by one of the same version with other files.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use axum::body::Body;
use axum::http::{HeaderValue, Method, Response};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use ips_package::archive::{self, Files, Limits};
use ips_package::check::{Ring, Trusted};
use ips_package::{check, evaluate, Options, Report, State, Trust};
use serde_json::{json, Value};

use crate::http::{self, Req};
use crate::set_aside::{self, ASIDE_PREFIX, TEMP_PREFIX};
use crate::widget_keys::KeyStore;
use crate::widget_sign::Signer;
use crate::{js, App};

/// The archive limits for installed and unpacked packages: the format's defaults.
pub const LIMITS: Limits = archive::DEFAULT_LIMITS;
/// At most this many packages installed, and this many bytes of them in all; at most this many unpacked folders.
pub const PACKAGES_MAX: usize = 64;
pub const PACKAGES_TOTAL_BYTES: u64 = 128 * 1024 * 1024;
pub const UNPACKED_MAX: usize = 64;
const IMPORT_BODY_MAX: usize = (LIMITS.max_bytes as usize) * 4 / 3 + 64 * 1024;
/// The unpacked folders, beside the packages folder (never inside it, so a sweep never touches them).
const UNPACKED_FILE: &str = "packages-unpacked.json";
/// A package's manifest, by its kind.
const MANIFESTS: [&str; 2] = ["widget.json", "theme.json"];

/// A package id is its folder's name: `plugin.<publisher>.<name>` or `theme.<publisher>.<name>`, which the format keeps to
/// lowercase letters, digits, `-` and `.`.
pub fn is_package_id(s: &str) -> bool {
    (s.starts_with("plugin.") || s.starts_with("theme."))
        && s.len() <= 90
        && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'.')
        && !s.contains("..")
        && s.split('.').count() == 3
}

fn mime_of(file: &str) -> Option<&'static str> {
    let ext = file.rsplit_once('.').map(|(_, e)| e)?;
    Some(match ext {
        "json" => "application/json",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "woff2" => "font/woff2",
        "txt" | "md" => "text/plain; charset=utf-8",
        _ => return None,
    })
}

/// A package folder read and checked: its files, the check's report and its trust, or the problems that refused it.
type Found = Result<(Files, Report, Trust), Vec<String>>;

/// A package as the list shows it.
struct Entry {
    id: String,
    origin: &'static str,
    found: Found,
}

/// A package in short (`Packages::summary`): where it comes from, and its version, grants and trust when it still passes.
#[derive(Debug, Clone)]
pub struct Installed {
    pub id: String,
    /// `import` (installed) or `unpacked` (a folder on this computer).
    pub origin: &'static str,
    pub version: Option<String>,
    pub grants: Vec<String>,
    pub state: Option<State>,
}

/// An installed package's folder as it reads now, whether or not an unpacked folder shadows it (`Packages::installed_on_disk`):
/// what the marketplace compares its record with, since the effective package (`Installed`) hides a shadowed install.
#[derive(Debug, Clone)]
pub struct DiskInstall {
    pub id: String,
    pub version: Option<String>,
    pub grants: Vec<String>,
    /// The signed manifest's hash: the identity of the committed bytes (every file's hash, the id and the version).
    pub manifest_sha256: Option<String>,
    pub state: Option<State>,
    /// A folder under test is loaded under this id, so this copy is not the one that runs.
    pub shadowed: bool,
}

pub struct Packages {
    dir: PathBuf,
    unpacked_file: PathBuf,
    enabled: bool,
    keys: KeyStore,
    allow_remote: bool,
    /// Held across an install's cap checks and write, a remove, and the unpacked list's changes.
    write: Mutex<()>,
}

impl Packages {
    /// The store in `data_dir/packages`, verified against `keys`. `USER_PACKAGES=off` (or `0`) is the rollback switch.
    pub fn new(data_dir: &Path, keys: KeyStore, allow_remote: bool) -> Self {
        let enabled = !matches!(std::env::var("USER_PACKAGES").ok().as_deref(), Some("off" | "0"));
        let me = Self {
            dir: data_dir.join("packages"),
            unpacked_file: data_dir.join(UNPACKED_FILE),
            enabled,
            keys,
            allow_remote,
            write: Mutex::new(()),
        };
        set_aside::sweep(&me.dir, &MANIFESTS, aside_id);
        me
    }

    pub fn enabled(&self) -> bool {
        self.enabled
    }

    /// What packages are checked against, from this store alone: the user's publisher keys and the withdrawn keys. `ring_of` adds
    /// Themely's signing keys (themely_keys.rs) and the marketplace's pulled versions.
    fn base_ring(&self) -> Ring {
        let keyring = self.keys.keyring();
        let mut ring = Ring::default();
        for t in keyring.trusted {
            match t.signer {
                Signer::Themely => ring.themely.push(t.key),
                Signer::Owner => ring.trusted.push(Trusted { key: t.key, name: "InfoPanel Studio".into(), publishers: t.publishers }),
                Signer::User(name) => ring.trusted.push(Trusted { key: t.key, name, publishers: t.publishers }),
            }
        }
        ring.revoked_keys = keyring.revoked;
        ring
    }

    /// The canonical folder of installed package `id`, when it is a real folder (not a link) right under the packages folder.
    fn package_dir(&self, id: &str) -> Option<PathBuf> {
        if !is_package_id(id) {
            return None;
        }
        let base = std::fs::canonicalize(&self.dir).ok()?;
        let dir = base.join(id);
        if std::fs::symlink_metadata(&dir).ok()?.file_type().is_symlink() {
            return None;
        }
        let real = std::fs::canonicalize(&dir).ok()?;
        (real.parent() == Some(base.as_path()) && real.is_dir()).then_some(real)
    }

    fn unpacked(&self) -> Vec<(String, PathBuf)> {
        let list = crate::store::read_json(&self.unpacked_file).unwrap_or(Value::Null);
        list.get("unpacked")
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(|i| Some((i.get("id")?.as_str()?.to_string(), PathBuf::from(i.get("path")?.as_str()?))))
                    .filter(|(id, _)| is_package_id(id))
                    .collect()
            })
            .unwrap_or_default()
    }

    fn write_unpacked(&self, list: &[(String, PathBuf)]) -> std::io::Result<()> {
        let items: Vec<Value> = list.iter().map(|(id, p)| json!({ "id": id, "path": p.to_string_lossy() })).collect();
        if let Some(parent) = self.unpacked_file.parent() {
            std::fs::create_dir_all(parent)?;
        }
        crate::store::write_atomic(&self.unpacked_file, json!({ "unpacked": items }).to_string().as_bytes())
    }

    /// Reads, checks and evaluates a package folder; its id must be the one it is stored under.
    fn read(&self, id: &str, root: &Path, ring: &Ring) -> Found {
        let files = archive::read_dir(root, &LIMITS)?;
        let report = check(&files, &Options::default())?;
        if report.manifest.id != id {
            return Err(vec![format!("the manifest's id is {}, not {id}", report.manifest.id)]);
        }
        let trust = evaluate(&files, &report, ring);
        Ok((files, report, trust))
    }

    /// Every package, installed (by folder name) and unpacked, each read and checked now. An unpacked id shadows an installed one.
    fn entries(&self, ring: &Ring) -> Vec<Entry> {
        let unpacked = self.unpacked();
        let mut out: Vec<Entry> =
            unpacked.iter().map(|(id, path)| Entry { id: id.clone(), origin: "unpacked", found: self.read(id, path, ring) }).collect();
        if let Ok(dir) = std::fs::read_dir(&self.dir) {
            for entry in dir.filter_map(Result::ok) {
                let id = entry.file_name().to_string_lossy().into_owned();
                if !is_package_id(&id) || out.iter().any(|e| e.id == id) {
                    continue;
                }
                if let Some(root) = self.package_dir(&id) {
                    out.push(Entry { id: id.clone(), origin: "import", found: self.read(&id, &root, ring) });
                }
            }
        }
        out.sort_by(|a, b| a.id.cmp(&b.id));
        out
    }

    /// One package's folder (unpacked first, then installed), read and checked now.
    fn find(&self, id: &str, ring: &Ring) -> Option<(&'static str, Found)> {
        if let Some((_, path)) = self.unpacked().into_iter().find(|(u, _)| u == id) {
            return Some(("unpacked", self.read(id, &path, ring)));
        }
        let root = self.package_dir(id)?;
        Some(("import", self.read(id, &root, ring)))
    }

    /// Why installing `report`'s package over the stored one is refused, if it is.
    fn replace_refusal(&self, report: &Report, trust: &Trust, ring: &Ring) -> Option<(u16, String)> {
        let (_, Ok((_, stored, stored_trust))) = self.find(&report.manifest.id, ring)? else {
            return None;
        };
        let signed = |t: &Trust| matches!(t.state, State::Verified | State::Checked | State::Signed);
        let name = &report.manifest.id;
        if signed(&stored_trust) && stored_trust.signer != trust.signer {
            return Some((
                409,
                format!(
                    "{name} is installed, signed by {}: only the same signer may replace it (remove it first)",
                    stored_trust.signer.unwrap_or_default()
                ),
            ));
        }
        let same_version = stored.manifest.version == report.manifest.version;
        (same_version && (signed(&stored_trust) || signed(trust)) && stored.manifest_sha256 != report.manifest_sha256).then(|| {
            (
                409,
                format!(
                    "{name} {} is installed and signed: a package of the same version with other files is refused",
                    report.manifest.version
                ),
            )
        })
    }

    /// Installs checked files under the write lock: written beside its place, then moved in; a replaced package is set aside
    /// until the new one is in place. `replaces` is the manifest hash the installed folder must still have (None: any).
    /// Installs a package that passed its checks (a file the user brought, or a marketplace download), under `ring`'s trust.
    pub fn install(
        &self,
        files: &Files,
        report: &Report,
        trust: &Trust,
        ring: &Ring,
        replaces: Option<&str>,
    ) -> std::io::Result<Result<(), (u16, String)>> {
        let _held = self.write.lock().unwrap_or_else(|e| e.into_inner());
        let id = &report.manifest.id;
        if let Some(refused) = self.replace_refusal(report, trust, ring) {
            return Ok(Err(refused));
        }
        // An update judged on the bytes that were installed then (the marketplace's automatic one): it goes ahead only if the
        // folder still has them, whatever happened while the download ran.
        if let Some(expected) = replaces {
            let now = self.package_dir(id).and_then(|root| self.read(id, &root, ring).ok()).map(|(_, r, _)| r.manifest_sha256);
            if now.as_deref() != Some(expected) {
                return Ok(Err((409, format!("{id} changed while its update was downloading: nothing was replaced"))));
            }
        }
        if self.unpacked().iter().any(|(u, _)| u == id) {
            return Ok(Err((409, format!("{id} is loaded unpacked: forget the folder first"))));
        }
        let others: Vec<u64> = self
            .entries(ring)
            .into_iter()
            .filter(|e| e.origin == "import" && e.id != *id)
            .map(|e| e.found.map(|(_, r, _)| r.bytes).unwrap_or(0))
            .collect();
        if others.len() + 1 > PACKAGES_MAX {
            return Ok(Err((413, format!("{PACKAGES_MAX} packages are installed; remove one first"))));
        }
        if others.iter().sum::<u64>() + report.bytes > PACKAGES_TOTAL_BYTES {
            return Ok(Err((413, format!("the packages would take over {PACKAGES_TOTAL_BYTES} bytes in all; remove one first"))));
        }
        std::fs::create_dir_all(&self.dir)?;
        let temp = self.dir.join(format!("{TEMP_PREFIX}{}", uuid::Uuid::new_v4()));
        let written = (|| -> std::io::Result<()> {
            for (path, bytes) in files {
                let target = temp.join(path);
                if let Some(parent) = target.parent() {
                    std::fs::create_dir_all(parent)?;
                }
                std::fs::write(target, bytes)?;
            }
            let dest = self.dir.join(id);
            let aside = self.dir.join(format!("{ASIDE_PREFIX}{id}~{}", uuid::Uuid::new_v4()));
            let had = std::fs::symlink_metadata(&dest).is_ok();
            if had {
                crate::fs_retry::rename(&dest, &aside)?;
            }
            if let Err(e) = crate::fs_retry::rename(&temp, &dest) {
                if had {
                    let _ = crate::fs_retry::rename(&aside, &dest);
                }
                return Err(e);
            }
            if had {
                let _ = std::fs::remove_dir_all(&aside);
            }
            Ok(())
        })();
        if let Err(e) = written {
            let _ = std::fs::remove_dir_all(&temp);
            return Err(e);
        }
        Ok(Ok(()))
    }

    /// Every package as it reads now, in short: what the marketplace compares its listings with (marketplace.rs).
    pub fn summary(&self, ring: &Ring) -> Vec<Installed> {
        if !self.enabled {
            return vec![];
        }
        let _held = self.write.lock().unwrap_or_else(|e| e.into_inner());
        self.entries(ring)
            .into_iter()
            .map(|e| match e.found {
                Ok((_, report, trust)) => Installed {
                    id: e.id,
                    origin: e.origin,
                    version: Some(report.manifest.version),
                    grants: report.grants,
                    state: Some(trust.state),
                },
                Err(_) => Installed { id: e.id, origin: e.origin, version: None, grants: vec![], state: None },
            })
            .collect()
    }

    /// Every installed package folder as it reads now, shadowed by an unpacked folder or not (the marketplace's record is checked
    /// against these bytes, never against what a test folder shows in their place).
    ///
    /// None when the folders can't be known (packages are off, or the packages folder can't be listed): that is not an empty
    /// list, and nothing may be concluded from it. No packages folder yet is an empty list.
    pub fn installed_on_disk(&self, ring: &Ring) -> Option<Vec<DiskInstall>> {
        if !self.enabled {
            return None;
        }
        let _held = self.write.lock().unwrap_or_else(|e| e.into_inner());
        let unpacked = self.unpacked();
        let mut out = Vec::new();
        let listed = match std::fs::read_dir(&self.dir) {
            Ok(dir) => Some(dir),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(_) => return None,
        };
        if let Some(dir) = listed {
            for entry in dir.filter_map(Result::ok) {
                let id = entry.file_name().to_string_lossy().into_owned();
                let Some(root) = is_package_id(&id).then(|| self.package_dir(&id)).flatten() else { continue };
                let shadowed = unpacked.iter().any(|(u, _)| *u == id);
                out.push(match self.read(&id, &root, ring) {
                    Ok((_, report, trust)) => DiskInstall {
                        id,
                        version: Some(report.manifest.version),
                        grants: report.grants,
                        manifest_sha256: Some(report.manifest_sha256),
                        state: Some(trust.state),
                        shadowed,
                    },
                    Err(_) => DiskInstall { id, version: None, grants: vec![], manifest_sha256: None, state: None, shadowed },
                });
            }
        }
        out.sort_by(|a, b| a.id.cmp(&b.id));
        Some(out)
    }

    /// The manifest of package `id` as it reads now, when it passes and its trust lets it run (connections.rs reads its `sources`,
    /// `data` and `actions` from it).
    /// One file of package `id` as it reads now, when the package passes and its trust lets it run (a connector's script).
    pub fn runnable_file(&self, id: &str, path: &str, ring: &Ring) -> Option<Vec<u8>> {
        if !self.enabled {
            return None;
        }
        let (_, found) = self.find(id, ring)?;
        let (files, _, trust) = found.ok()?;
        if trust.state.refused() {
            return None;
        }
        files.into_iter().find(|(p, _)| p == path).map(|(_, b)| b)
    }

    /// The signed manifest's hash of package `id` when it runs: a connector instance restarts when it changes.
    pub fn runnable_manifest_sha(&self, id: &str, ring: &Ring) -> Option<String> {
        if !self.enabled {
            return None;
        }
        let (_, found) = self.find(id, ring)?;
        let (_, report, trust) = found.ok()?;
        (!trust.state.refused()).then_some(report.manifest_sha256)
    }

    pub fn runnable_manifest(&self, id: &str, ring: &Ring) -> Option<Value> {
        if !self.enabled {
            return None;
        }
        let (_, found) = self.find(id, ring)?;
        let (_, report, trust) = found.ok()?;
        (!trust.state.refused()).then(|| report.manifest.json.clone())
    }

    pub fn write_refusal(&self, req: &Req) -> Option<&'static str> {
        if !self.enabled {
            return Some("packages are off");
        }
        if req.header("x-dashboard-package").as_deref() != Some("1") {
            return Some("missing X-Dashboard-Package header");
        }
        (!self.allow_remote && !req.is_loopback()).then_some("packages are accepted from this computer only")
    }
}

/// Everything a package is checked against: this store's keys, Themely's signing keys and the versions it pulled (marketplace.rs).
pub fn ring_of(app: &App) -> Ring {
    let mut ring = app.packages.base_ring();
    for key in app.marketplace.keys() {
        if !ring.themely.iter().any(|k| k.bytes == key.bytes) {
            ring.themely.push(key);
        }
    }
    ring.withdrawn.extend(app.marketplace.withdrawn());
    ring
}

fn refused(status: u16, problems: &[String]) -> Response<Body> {
    http::json(status, &json!({ "error": problems.first().cloned().unwrap_or_default(), "problems": problems }))
}

fn off(mut reply: Response<Body>) -> Response<Body> {
    reply.headers_mut().insert("X-User-Packages", HeaderValue::from_static("off"));
    reply
}

/// A package's list entry.
fn view(id: &str, origin: &str, found: &Found) -> Value {
    match found {
        Ok((files, report, trust)) => {
            let m = &report.manifest;
            json!({ "id": id, "kind": m.kind.word(), "title": m.title, "version": m.version, "minAppVersion": m.min_app_version,
                "size": report.bytes, "origin": origin, "manifestSha256": report.manifest_sha256, "grants": report.grants,
                "trust": trust.to_json(), "manifest": m.json, "files": files.iter().map(|(p, _)| p.as_str()).collect::<Vec<_>>() })
        }
        Err(problems) => json!({ "id": id, "origin": origin, "problems": problems }),
    }
}

fn handle_list(app: &App) -> Response<Body> {
    let p = &app.packages;
    if !p.enabled {
        return off(http::json(200, &json!([])));
    }
    let _held = p.write.lock().unwrap_or_else(|e| e.into_inner());
    let items: Vec<Value> = p.entries(&ring_of(app)).iter().map(|e| view(&e.id, e.origin, &e.found)).collect();
    let mut reply = http::json(200, &Value::Array(items));
    reply.headers_mut().insert("Cache-Control", HeaderValue::from_static("no-store"));
    reply
}

/// An install's files: a ZIP, or the files of a folder the studio read.
fn decoded(body: &Value) -> Result<Files, Vec<String>> {
    if let Some(zip) = body.get("zip").and_then(Value::as_str) {
        let bytes = STANDARD.decode(zip).map_err(|_| vec!["the ZIP is not base64".to_string()])?;
        return archive::read_zip(&bytes, &LIMITS);
    }
    let list = body.get("files").and_then(Value::as_array).ok_or_else(|| vec!["send a zip or files".to_string()])?;
    if list.len() > LIMITS.max_files {
        return Err(vec![format!("{} files, at most {}", list.len(), LIMITS.max_files)]);
    }
    let mut entries = Vec::new();
    for f in list {
        let path = f.get("path").and_then(Value::as_str).unwrap_or("").to_string();
        let bytes =
            STANDARD.decode(f.get("data").and_then(Value::as_str).unwrap_or("")).map_err(|_| vec![format!("{path} is not base64")])?;
        entries.push((path, bytes));
    }
    archive::from_entries(entries, &LIMITS)
}

async fn handle_install(app: &App, mut req: Req) -> std::io::Result<Response<Body>> {
    let p = &app.packages;
    if let Some(refusal) = p.write_refusal(&req) {
        let reply = http::text(403, refusal);
        return Ok(if p.enabled { reply } else { off(reply) });
    }
    let length = req.header("content-length").map_or(f64::NAN, |v| js::string_to_number(&v));
    if length > IMPORT_BODY_MAX as f64 {
        return Ok(http::closing(http::empty(413)));
    }
    let Ok(text) = req.read_body(IMPORT_BODY_MAX).await else {
        return Ok(http::closing(http::text(413, "the package is too large")));
    };
    let Ok(body) = serde_json::from_str::<Value>(&text) else {
        return Ok(http::text(400, "the body is not JSON"));
    };
    let files = match decoded(&body) {
        Ok(files) => files,
        Err(problems) => return Ok(refused(400, &problems)),
    };
    let report = match check(&files, &Options::default()) {
        Ok(report) => report,
        Err(problems) => return Ok(refused(422, &problems)),
    };
    let ring = ring_of(app);
    let trust = evaluate(&files, &report, &ring);
    if trust.state.refused() {
        return Ok(refused(422, &[format!("refused: {}", trust.reason.clone().unwrap_or_default())]));
    }
    // `?check=1`: the install sheet's question, answered without installing: what the package is, asks for and who signed it
    if req.query("check").is_some() {
        let id = report.manifest.id.clone();
        let now = p.find(&id, &ring).and_then(|(origin, found)| found.ok().map(|(_, r, _)| (origin, r)));
        let mut view = view(&id, "import", &Ok((files, report, trust)));
        view["checkOnly"] = json!(true);
        view["installed"] =
            now.map_or(Value::Null, |(origin, r)| json!({ "origin": origin, "version": r.manifest.version, "grants": r.grants }));
        return Ok(http::json(200, &view));
    }
    if let Err((status, message)) = p.install(&files, &report, &trust, &ring, None)? {
        return Ok(refused(status, &[message]));
    }
    // a file the user brought: the marketplace keeps its claim only when these are the very bytes it installed
    app.marketplace.disown_unless(&report.manifest.id, &report.manifest_sha256)?;
    Ok(http::json(200, &view(&report.manifest.id.clone(), "import", &Ok((files, report, trust)))))
}

async fn handle_unpacked(app: &App, mut req: Req) -> std::io::Result<Response<Body>> {
    let p = &app.packages;
    if let Some(refusal) = p.write_refusal(&req) {
        let reply = http::text(403, refusal);
        return Ok(if p.enabled { reply } else { off(reply) });
    }
    if !req.is_loopback() {
        return Ok(http::text(403, "an unpacked folder is loaded from this computer only"));
    }
    let Ok(text) = req.read_body(8 * 1024).await else {
        return Ok(http::closing(http::text(413, "the body is too large")));
    };
    let Some(path) = serde_json::from_str::<Value>(&text).ok().and_then(|b| b.get("path")?.as_str().map(PathBuf::from)) else {
        return Ok(http::text(400, "send { \"path\": \"<folder>\" }"));
    };
    let Ok(path) = std::fs::canonicalize(&path) else {
        return Ok(refused(400, &["the folder can't be read".into()]));
    };
    if !path.is_dir() || path.starts_with(std::fs::canonicalize(&p.dir).unwrap_or_else(|_| p.dir.clone())) {
        return Ok(refused(400, &["not a package folder".into()]));
    }
    let files = match archive::read_dir(&path, &LIMITS) {
        Ok(files) => files,
        Err(problems) => return Ok(refused(422, &problems)),
    };
    let report = match check(&files, &Options::default()) {
        Ok(report) => report,
        Err(problems) => return Ok(refused(422, &problems)),
    };
    let id = report.manifest.id.clone();
    let _held = p.write.lock().unwrap_or_else(|e| e.into_inner());
    let mut list: Vec<(String, PathBuf)> = p.unpacked().into_iter().filter(|(u, _)| *u != id).collect();
    if list.len() >= UNPACKED_MAX {
        return Ok(refused(413, &[format!("{UNPACKED_MAX} folders are loaded; forget one first")]));
    }
    list.push((id.clone(), path));
    p.write_unpacked(&list)?;
    let trust = evaluate(&files, &report, &ring_of(app));
    Ok(http::json(200, &view(&id, "unpacked", &Ok((files, report, trust)))))
}

fn handle_delete(app: &App, req: &Req, id: &str) -> std::io::Result<Response<Body>> {
    let p = &app.packages;
    if let Some(refusal) = p.write_refusal(req) {
        let reply = http::text(403, refusal);
        return Ok(if p.enabled { reply } else { off(reply) });
    }
    let _held = p.write.lock().unwrap_or_else(|e| e.into_inner());
    let list = p.unpacked();
    if list.iter().any(|(u, _)| u == id) {
        let kept: Vec<_> = list.into_iter().filter(|(u, _)| u != id).collect();
        p.write_unpacked(&kept)?;
        return Ok(http::empty(204));
    }
    let Some(root) = p.package_dir(id) else {
        return Ok(http::empty(404));
    };
    set_aside::forget(&p.dir, id, aside_id)?;
    std::fs::remove_dir_all(root)?;
    // removed for real (a forgotten test folder returned above): the marketplace has nothing left to update
    app.marketplace.disown(id)?;
    Ok(http::empty(204))
}

/// A folder under test packed as Themely takes it (Marketplace › Developer › Package for Themely): the same files the check read, in
/// the format's ZIP (`archive::pack`), when it passes. From this computer only, and only for an unpacked folder: an installed
/// package came from somewhere else and isn't the author's to submit.
fn handle_pack(app: &App, req: &Req, id: &str) -> Response<Body> {
    let p = &app.packages;
    if let Some(refusal) = p.write_refusal(req) {
        return http::text(403, refusal);
    }
    if !req.is_loopback() {
        return http::text(403, "a folder is packed from this computer only");
    }
    let Some((origin, found)) = p.find(id, &ring_of(app)) else {
        return http::empty(404);
    };
    if origin != "unpacked" {
        return refused(409, &[format!("{id} isn't a folder under test: only those are packed for submitting")]);
    }
    let (files, report, _) = match found {
        Ok(done) => done,
        Err(problems) => return refused(422, &problems),
    };
    let zip = archive::pack(&files);
    let name = format!("{}-{}.zip", id.split('.').skip(1).collect::<Vec<_>>().join("-"), report.manifest.version);
    Response::builder()
        .status(200)
        .header("Content-Type", "application/zip")
        .header("Content-Disposition", format!("attachment; filename=\"{name}\""))
        .header("X-Package-SHA256", ips_package::sign::sha256_hex(&zip))
        .header("Cache-Control", "no-store")
        .body(Body::from(zip))
        .unwrap_or_default()
}

/// One file of a package. The package is read and checked now: one that no longer passes, or whose trust is Modified or Revoked,
/// serves nothing.
fn serve_file(app: &App, req: &Req, id: &str, file: &str) -> Response<Body> {
    let p = &app.packages;
    if !p.enabled {
        return off(http::empty(404));
    }
    if archive::check_path(file).is_err() || matches!(file, "package.minisig" | "themely.json") {
        return http::empty(404);
    }
    let Some((_, found)) = p.find(id, &ring_of(app)) else {
        return http::empty(404);
    };
    let (files, _, trust) = match found {
        Ok(done) => done,
        Err(_) => return http::empty(413),
    };
    if trust.state.refused() {
        return http::text(403, format!("refused: {}", trust.reason.unwrap_or_default()));
    }
    let (Some(mime), Some((_, bytes))) = (mime_of(file), files.into_iter().find(|(f, _)| f == file)) else {
        return http::empty(404);
    };
    Response::builder()
        .status(200)
        .header("Content-Type", mime)
        .header("Content-Length", bytes.len().to_string())
        .header("Cache-Control", "no-cache")
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Security-Policy", "default-src 'none'; sandbox")
        .body(if req.method == Method::HEAD { Body::empty() } else { Body::from(bytes) })
        .unwrap_or_default()
}

/// /api/packages and below.
pub async fn handle(app: &App, req: Req) -> std::io::Result<Response<Body>> {
    match (req.path.as_str(), &req.method) {
        ("/api/packages", &Method::GET) => return Ok(handle_list(app)),
        ("/api/packages", &Method::POST) => return handle_install(app, req).await,
        ("/api/packages", _) => return Ok(http::empty(405)),
        ("/api/packages/unpacked", &Method::POST) => return handle_unpacked(app, req).await,
        ("/api/packages/unpacked", _) => return Ok(http::empty(405)),
        _ => {}
    }
    let rest = req.path.strip_prefix("/api/packages/").unwrap_or("");
    let (id, file) = rest.split_once('/').map_or((rest, None), |(id, file)| (id, Some(file)));
    let id = id.to_string();
    match (&req.method, file) {
        (&Method::DELETE, None) => handle_delete(app, &req, &id),
        (&Method::POST, Some("pack")) => Ok(handle_pack(app, &req, &id)),
        (&Method::GET | &Method::HEAD, Some(file)) => {
            let file = file.to_string();
            Ok(serve_file(app, &req, &id, &file))
        }
        (&Method::GET | &Method::HEAD | &Method::DELETE, _) => Ok(http::empty(404)),
        _ => Ok(http::empty(405)),
    }
}

/// The package a set-aside folder holds, from what follows `.import-old-` in its name (`<id>~<uuid>`).
fn aside_id(_: &Path, rest: &str) -> Option<String> {
    rest.rsplit_once('~').map(|(id, _)| id.to_string()).filter(|id| is_package_id(id))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_plugin_or_theme_ids() {
        for ok in ["plugin.alice.gpu", "theme.alice.night-shift", "plugin.a-b.c-d"] {
            assert!(is_package_id(ok), "{ok}");
        }
        for bad in ["plugin.alice", "plugin..x", "Plugin.a.b", "recipe.a.b", "plugin.a.b.c", "plugin.a/b.c", "theme.a.b/../c", ""] {
            assert!(!is_package_id(bad), "{bad}");
        }
        // A Rust Panel plugin's id (Themely's plugin kind): no `plugin.` or `theme.` prefix, never installed here.
        for bad in ["f3nn3x.themely.fps", "plugins.themely.fps", "themes.alice.neon"] {
            assert!(!is_package_id(bad), "{bad}");
        }
    }

    /// A fixture folder's files.
    fn fixture_files(name: &str) -> Files {
        fn walk(root: &Path, dir: &Path, out: &mut Files) {
            for e in std::fs::read_dir(dir).unwrap().flatten() {
                let p = e.path();
                if p.is_dir() {
                    walk(root, &p, out);
                } else {
                    out.push((p.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/"), std::fs::read(&p).unwrap()));
                }
            }
        }
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tests/fixtures/packages").join(name);
        let mut out = Vec::new();
        walk(&root, &root, &mut out);
        // `Files` is sorted by path, byte for byte (archive::from_entries, archive::read_dir): the manifest hash depends on it, and
        // read_dir's order is the OS's (Windows: alphabetical, Linux: arbitrary).
        out.sort_by(|a, b| a.0.as_bytes().cmp(b.0.as_bytes()));
        out
    }

    fn store(dir: &Path) -> Packages {
        Packages::new(dir, KeyStore::new(dir), false)
    }

    type InstallDone = std::io::Result<Result<(), (u16, String)>>;

    fn install_fixture(p: &Packages, name: &str, expect: Option<&str>) -> (Report, InstallDone) {
        let files = fixture_files(name);
        let report = check(&files, &Options::default()).unwrap();
        let ring = p.base_ring();
        let trust = evaluate(&files, &report, &ring);
        let done = p.install(&files, &report, &trust, &ring, expect);
        (report, done)
    }

    /// The packages folder with two copies of one package set aside, its own folder gone: `newest` and `older` end their names.
    fn two_set_aside(dir: &Path, newest: &str, older: &str) -> PathBuf {
        let p = store(dir);
        let (report, done) = install_fixture(&p, "unsigned", None);
        assert!(done.unwrap().is_ok());
        let id = report.manifest.id;
        let dest = p.dir.join(&id);
        for (name, age) in [(older, 3600), (newest, 10)] {
            let aside = p.dir.join(format!("{ASIDE_PREFIX}{id}~{name}"));
            std::fs::create_dir_all(&aside).unwrap();
            std::fs::copy(dest.join("widget.json"), aside.join("widget.json")).unwrap();
            std::fs::write(aside.join("which"), name).unwrap();
            let manifest = std::fs::File::options().write(true).open(aside.join("widget.json")).unwrap();
            manifest.set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(age)).unwrap();
        }
        std::fs::remove_dir_all(&dest).unwrap();
        dest
    }

    #[test]
    fn a_restart_puts_back_the_newest_set_aside_copy_whichever_is_read_first() {
        for (newest, older) in [("a", "b"), ("b", "a")] {
            let dir = tempfile::tempdir().unwrap();
            let dest = two_set_aside(dir.path(), newest, older);
            for _ in 0..2 {
                let p = store(dir.path());
                assert_eq!(std::fs::read_to_string(dest.join("which")).unwrap(), newest, "the newest is named {newest}");
                assert_eq!(std::fs::read_dir(&p.dir).unwrap().count(), 1, "nothing else is left");
            }
        }
    }

    #[test]
    fn an_install_that_expects_other_bytes_than_the_folder_has_replaces_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let p = store(dir.path());
        let (first, done) = install_fixture(&p, "unsigned", None);
        assert!(done.unwrap().is_ok());
        // the folder changed while the replacement downloaded: the hash it was judged on is no longer the folder's
        let (_, refused) = install_fixture(&p, "unsigned", Some("not-these-bytes"));
        let (status, message) = refused.unwrap().unwrap_err();
        assert_eq!(status, 409, "{message}");
        assert!(message.contains("changed"), "{message}");
        // the very bytes it was judged on: it goes ahead
        let (_, ok) = install_fixture(&p, "unsigned", Some(&first.manifest_sha256));
        let ok = ok.unwrap();
        assert!(ok.is_ok(), "{ok:?}");
        // a folder that is gone is a change too
        std::fs::remove_dir_all(dir.path().join("packages").join(&first.manifest.id)).unwrap();
        let (_, gone) = install_fixture(&p, "unsigned", Some(&first.manifest_sha256));
        assert_eq!(gone.unwrap().unwrap_err().0, 409);
    }

    #[test]
    fn the_installed_folders_are_unknown_when_they_cannot_be_listed() {
        let dir = tempfile::tempdir().unwrap();
        let mut p = store(dir.path());
        let ring = p.base_ring();
        assert_eq!(p.installed_on_disk(&ring).map(|l| l.len()), Some(0), "no packages folder yet is an empty list");
        std::fs::write(dir.path().join("packages"), b"a file where the folder should be").unwrap();
        assert!(p.installed_on_disk(&ring).is_none(), "a folder that can't be listed is not an empty one");
        p.enabled = false;
        assert!(p.installed_on_disk(&ring).is_none(), "packages off is not an empty list either");
    }
}

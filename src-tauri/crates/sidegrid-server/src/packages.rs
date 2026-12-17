// Packages (docs/package-format.md, docs/plugin-packages.md): widget and theme packages in the new format, installed into
// DATA_DIR/packages/<id>/ or loaded unpacked from a folder on this computer. `sidegrid-package` is the only reader of what a package
// is: every install, list and file read runs its archive rules, manifest check and trust evaluation on the files as they are
// now, so a folder edited on disk is checked again, never taken from an earlier answer.
//
// GET    /api/packages                 list: id, kind, title, version, size, origin (`import`, `unpacked`), manifestSha256,
//                                      grants, trust ({ state, signer, reason }), the manifest; a package that no longer passes
//                                      is listed with its `problems`, and its files are not served; one that can't be read now has
//                                      `unreadable: true` beside them. An id whose copies wait for the user is named in
//                                      `X-Recovery-Pending` (store_folder.rs)
// POST   /api/packages                 install: `{ "zip": "<base64>" }` or `{ "files": [{ "path", "data" }] }`; with `?check=1`
//                                      only checked (the install sheet): the same view, `checkOnly`, and what is installed under
//                                      that id now (`installed`: origin, version, grants), with nothing written
// POST   /api/packages/unpacked        load unpacked: `{ "path": "<folder>" }` (served in place, read again on every request)
// DELETE /api/packages/<id>?origin=&manifestSha256=   remove an installed package, or forget an unpacked folder: the one the caller
//                                      means, by the `origin` and `manifestSha256` its list showed (`none` for an entry without a
//                                      hash; `origin=pending` for an id only `X-Recovery-Pending` names). Anything else there now, or
//                                      nothing stated, is 409 `package_changed` with nothing changed: an unpacked folder can shadow an
//                                      installed package of the same id, even of the same hash
// GET    /api/packages/<id>/copies     the copies that wait for the user, newest first: `manifestSha256`, `copySha256` (every file),
//                                      `name`, `kind`, `version`, `grants`, `trust`, `problems`, `installedAt`
// POST   /api/packages/<id>/restore?manifestSha256=&copySha256=   puts that copy back, under an install's guards and refusals; unsigned
//                                      too, since the user asks. `copySha256` may be left out while the manifest names one copy
// POST   /api/packages/<id>/pack       an unpacked folder as the ZIP Themely takes (from this computer only)
// GET    /api/packages/<id>/<file>     one file, typed by its extension, `nosniff`, a CSP that allows nothing
//
// Writes need `X-Dashboard-Package: 1` and come from this computer unless ALLOW_REMOTE_UPLOAD=1; loading unpacked folders is from
// this computer only, whatever that says (it names a path on this computer). `USER_PACKAGES=off` turns every route off, and each
// answer then says `X-User-Packages: off`.
//
// A packages folder or an unpacked list that can't be read is 503 `store_unreadable` on every route, never an empty list
// (store_folder.rs); an unpacked folder is the author's own, outside the store, so one that is gone is an entry like one that can't be read.
//
// Replacing an installed package keeps its trust: a package signed by a publisher or countersigned by Themely is replaced only by
// one with the same signer, and never by one of the same version with other files. That holds for a signed copy that waits, too.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use axum::body::Body;
use axum::http::{HeaderValue, Method, Response};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::{json, Value};
use sidegrid_package::archive::{self, Files, FolderProblems, Limits};
use sidegrid_package::check::{Ring, Trusted};
use sidegrid_package::{check, evaluate, Options, Report, State, Trust};

use crate::http::{self, Req};
use crate::marketplace::Marketplace;
use crate::set_aside::{self, Check, Scan, ASIDE_PREFIX, TEMP_PREFIX};
use crate::store_folder;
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

/// A package folder read and checked: its files, the check's report and its trust, or the problems that refused it or kept it from being
/// read (`unreadable`: they say nothing about the package).
type Found = Result<(Files, Report, Trust), FolderProblems>;

/// Why an install or a put-back is refused: the status and what the user is told.
type Refusal = (u16, String);

/// A package as the list shows it.
struct Entry {
    id: String,
    origin: &'static str,
    found: Found,
}

/// What a copy is to recovery (set_aside.rs). Only a package signed by someone this app trusts is put back on its own: an unsigned one is
/// code, which the user alone brings in.
fn check_of(found: &Found) -> std::io::Result<Check> {
    Ok(match found {
        Err(e) if e.unreadable => return Err(std::io::Error::other(e.problems.join("; "))),
        Err(_) => Check::Damaged,
        Ok((_, _, trust)) => match trust.state {
            State::Verified | State::Checked | State::Signed => Check::Trusted,
            State::Unverified => Check::Untrusted,
            State::Modified => Check::Damaged,
            State::Revoked => Check::Refused,
        },
    })
}

/// The manifest hash of a copy that passes.
fn sha_of(found: &Found) -> Option<&str> {
    found.as_ref().ok().map(|(_, report, _)| report.manifest_sha256.as_str())
}

/// A package in short (`Packages::summary`): where it comes from, and its version, grants and trust when it still passes.
#[derive(Debug, Clone)]
pub struct Installed {
    pub id: String,
    /// `import` (installed) or `unpacked` (a folder on this computer).
    pub origin: &'static str,
    pub version: Option<String>,
    pub grants: Vec<String>,
    pub manifest_sha256: Option<String>,
    pub state: Option<State>,
    /// It can't be read now, so nothing above is known.
    pub unreadable: bool,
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
    /// The store in `data_dir/packages`, verified against `keys`. `USER_PACKAGES=off` (or `0`) is the rollback switch. `recover` comes
    /// after it, once everything a package is checked against is there.
    pub fn new(data_dir: &Path, keys: KeyStore, allow_remote: bool) -> Self {
        let enabled = !matches!(std::env::var("USER_PACKAGES").ok().as_deref(), Some("off" | "0"));
        Self {
            dir: data_dir.join("packages"),
            unpacked_file: data_dir.join(UNPACKED_FILE),
            enabled,
            keys,
            allow_remote,
            write: Mutex::new(()),
        }
    }

    /// Recovers from a crash in an import (set_aside.rs), under `ring`.
    pub fn recover(&self, ring: &Ring) {
        if !self.enabled {
            return;
        }
        self.with_store(ring, set_aside::recover);
    }

    /// Runs `f` on the store as set_aside.rs sees it, under `ring`.
    fn with_store<T>(&self, ring: &Ring, f: impl FnOnce(&set_aside::Store) -> T) -> T {
        let check = |id: &str, root: &Path| check_of(&self.read(id, root, ring));
        f(&set_aside::Store { dir: &self.dir, manifests: &MANIFESTS, id_of: aside_id, check: &check })
    }

    pub fn enabled(&self) -> bool {
        self.enabled
    }

    /// What packages are checked against, from this store alone: the user's publisher keys and the withdrawn keys. `ring_with` adds
    /// Themely's signing keys (themely_keys.rs) and the marketplace's pulled versions.
    fn base_ring(&self) -> Ring {
        let keyring = self.keys.keyring();
        let mut ring = Ring::default();
        for t in keyring.trusted {
            match t.signer {
                Signer::Themely => ring.themely.push(t.key),
                Signer::Owner => ring.trusted.push(Trusted { key: t.key, name: "Sidegrid".into(), publishers: t.publishers }),
                Signer::User(name) => ring.trusted.push(Trusted { key: t.key, name, publishers: t.publishers }),
            }
        }
        ring.revoked_keys = keyring.revoked;
        ring
    }

    /// Everything a package is checked against: this store's keys, Themely's signing keys and the versions it pulled (marketplace.rs).
    pub fn ring_with(&self, marketplace: &Marketplace) -> Ring {
        let mut ring = self.base_ring();
        for key in marketplace.keys() {
            if !ring.themely.iter().any(|k| k.bytes == key.bytes) {
                ring.themely.push(key);
            }
        }
        ring.withdrawn.extend(marketplace.withdrawn());
        ring
    }

    /// The canonical folder of installed package `id`, when it is a real folder (not a link) right under the packages folder.
    fn package_dir(&self, id: &str) -> std::io::Result<Option<PathBuf>> {
        if !is_package_id(id) {
            return Ok(None);
        }
        store_folder::folder(&self.dir, id)
    }

    /// The unpacked folders. No file yet is none; a file that isn't the list this store writes is an error, since a folder it names may
    /// shadow an installed package.
    fn unpacked(&self) -> std::io::Result<Vec<(String, PathBuf)>> {
        let Some(bytes) = store_folder::read_file(&self.unpacked_file)? else {
            return Ok(Vec::new());
        };
        let item = |i: &Value| {
            let id = i.get("id")?.as_str().filter(|id| is_package_id(id))?;
            Some((id.to_string(), PathBuf::from(i.get("path")?.as_str()?)))
        };
        let list = serde_json::from_slice::<Value>(&bytes).ok();
        list.as_ref()
            .and_then(|list| list.get("unpacked")?.as_array()?.iter().map(item).collect())
            .ok_or_else(|| store_folder::unreadable(UNPACKED_FILE, "it is not the list of unpacked folders"))
    }

    fn write_unpacked(&self, list: &[(String, PathBuf)]) -> std::io::Result<()> {
        let items: Vec<Value> = list.iter().map(|(id, p)| json!({ "id": id, "path": p.to_string_lossy() })).collect();
        if let Some(parent) = self.unpacked_file.parent() {
            std::fs::create_dir_all(parent)?;
        }
        crate::store::write_atomic(&self.unpacked_file, json!({ "unpacked": items }).to_string().as_bytes())
    }

    /// Reads, checks and evaluates a package's folder; its id must be the one it is stored under.
    fn read(&self, id: &str, root: &Path, ring: &Ring) -> Found {
        archive::read_folder(root, &LIMITS).and_then(|files| checked(id, files, ring))
    }

    /// The packages folder in one pass.
    fn scan(&self) -> std::io::Result<Scan> {
        set_aside::scan(&self.dir, aside_id)
    }

    /// Every package, installed (by folder name) and unpacked, each read and checked now, and the ids whose recovery waits. An unpacked id
    /// shadows an installed one.
    fn entries(&self, ring: &Ring) -> std::io::Result<(Vec<Entry>, Vec<String>)> {
        let unpacked = self.unpacked()?;
        let found = self.scan()?;
        let mut out: Vec<Entry> =
            unpacked.iter().map(|(id, path)| Entry { id: id.clone(), origin: "unpacked", found: self.read(id, path, ring) }).collect();
        for id in found.names.iter().filter(|id| is_package_id(id)) {
            if !unpacked.iter().any(|(u, _)| u == id) {
                out.push(Entry { id: id.clone(), origin: "import", found: self.read(id, &self.dir.join(id), ring) });
            }
        }
        let pending = found.pending(|id| match out.iter().find(|e| e.id == id && e.origin == "import") {
            Some(e) => check_of(&e.found),
            None => check_of(&self.read(id, &self.dir.join(id), ring)),
        });
        out.sort_by(|a, b| a.id.cmp(&b.id));
        Ok((out, pending))
    }

    /// One package's folder (unpacked first, then installed), read and checked now.
    fn find(&self, id: &str, ring: &Ring) -> std::io::Result<Option<(&'static str, Found)>> {
        if let Some((_, path)) = self.unpacked()?.into_iter().find(|(u, _)| u == id) {
            return Ok(Some(("unpacked", self.read(id, &path, ring))));
        }
        Ok(self.package_dir(id)?.map(|root| ("import", self.read(id, &root, ring))))
    }

    /// The copies of `id` that wait for the user (set_aside.rs), newest first: none while the copy in use passes, or can't be read.
    fn waiting(&self, id: &str, ring: &Ring) -> std::io::Result<Vec<(PathBuf, Found)>> {
        let live = self.package_dir(id)?.map(|root| check_of(&self.read(id, &root, ring)));
        if live.is_some_and(|check| !matches!(check, Ok(Check::Damaged | Check::Refused))) {
            return Ok(Vec::new());
        }
        let found = self.scan()?;
        let mut paths = found.waiting(id);
        paths.sort_by_key(|path| std::cmp::Reverse(self.with_store(ring, |store| set_aside::time_of(store, path))));
        Ok(paths.into_iter().map(|path| (path.to_path_buf(), self.read(id, path, ring))).collect())
    }

    /// Why `report`'s package may not take the place of the copy in use, or of the signed copies that wait, if it may not: an install
    /// deletes those once it is in.
    fn replace_refusal(&self, report: &Report, trust: &Trust, ring: &Ring) -> std::io::Result<Option<Refusal>> {
        let id = &report.manifest.id;
        if let Some((_, stored)) = self.find(id, ring)? {
            if let Some(refused) = over(&stored, report, trust, "is installed") {
                return Ok(Some(refused));
            }
        }
        Ok(over_waiting(&self.waiting(id, ring)?, report, trust))
    }

    /// Why a package `id` of `bytes` would pass a cap (the count, the total of every other installed one and it), if it would. One that
    /// can't be read counts for what can be told of it.
    fn caps_refusal(&self, id: &str, bytes: u64, ring: &Ring) -> std::io::Result<Option<Refusal>> {
        let size = |e: Entry| match e.found {
            Ok((_, report, _)) => report.bytes,
            Err(problems) if problems.unreadable => store_folder::size_of(&self.dir.join(&e.id)),
            Err(_) => 0,
        };
        let others: Vec<u64> = self.entries(ring)?.0.into_iter().filter(|e| e.origin == "import" && e.id != id).map(size).collect();
        if others.len() + 1 > PACKAGES_MAX {
            return Ok(Some((413, format!("{PACKAGES_MAX} packages are installed; remove one first"))));
        }
        Ok((others.iter().sum::<u64>() + bytes > PACKAGES_TOTAL_BYTES)
            .then(|| (413, format!("the packages would take over {PACKAGES_TOTAL_BYTES} bytes in all; remove one first"))))
    }

    /// Installs a package that passed its checks (a file the user brought, or a marketplace download), under `ring`'s trust and the write
    /// lock: written beside its place, then moved in; a replaced package is set aside until the new one is in place, and deleted once that
    /// reads back as these files. `replaces` is the manifest hash the installed folder must still have (None: any).
    pub fn install(
        &self,
        files: &Files,
        report: &Report,
        trust: &Trust,
        ring: &Ring,
        replaces: Option<&str>,
    ) -> std::io::Result<Result<(), Refusal>> {
        let _held = self.write.lock().unwrap_or_else(|e| e.into_inner());
        let id = &report.manifest.id;
        if let Some(refused) = self.replace_refusal(report, trust, ring)? {
            return Ok(Err(refused));
        }
        let installed_sha = || -> std::io::Result<Option<String>> {
            let found = self.package_dir(id)?.map(|root| self.read(id, &root, ring));
            Ok(found.as_ref().and_then(sha_of).map(str::to_string))
        };
        // An update judged on the bytes that were installed then (the marketplace's automatic one): it goes ahead only if the
        // folder still has them, whatever happened while the download ran.
        if let Some(expected) = replaces {
            if installed_sha()?.as_deref() != Some(expected) {
                return Ok(Err((409, format!("{id} changed while its update was downloading: nothing was replaced"))));
            }
        }
        if self.unpacked()?.iter().any(|(u, _)| u == id) {
            return Ok(Err((409, format!("{id} is loaded unpacked: forget the folder first"))));
        }
        if let Some(refused) = self.caps_refusal(id, report.bytes, ring)? {
            return Ok(Err(refused));
        }
        std::fs::create_dir_all(&self.dir)?;
        let temp = self.dir.join(format!("{TEMP_PREFIX}{}", uuid::Uuid::new_v4()));
        store_folder::write_new(&temp, files)?;
        let aside = self.dir.join(format!("{ASIDE_PREFIX}{id}~{}", uuid::Uuid::new_v4()));
        if let Err(e) = set_aside::swap_in(&temp, &self.dir.join(id), &aside) {
            if !set_aside::is_unrestored(&e) {
                let _ = std::fs::remove_dir_all(&temp);
            }
            return Err(e);
        }
        let reads_back = || installed_sha().is_ok_and(|sha| sha.as_deref() == Some(report.manifest_sha256.as_str()));
        set_aside::settle(&self.dir, id, aside_id, reads_back);
        Ok(Ok(()))
    }

    /// Every package as it reads now, in short: what the marketplace compares its listings with (marketplace.rs). None while packages are
    /// off; an error when the store can't be read.
    pub fn summary(&self, ring: &Ring) -> std::io::Result<Vec<Installed>> {
        if !self.enabled {
            return Ok(vec![]);
        }
        let _held = self.write.lock().unwrap_or_else(|e| e.into_inner());
        let entries = self.entries(ring)?.0.into_iter().map(|e| match e.found {
            Ok((_, report, trust)) => Installed {
                id: e.id,
                origin: e.origin,
                version: Some(report.manifest.version),
                grants: report.grants,
                manifest_sha256: Some(report.manifest_sha256),
                state: Some(trust.state),
                unreadable: false,
            },
            Err(problems) => Installed {
                id: e.id,
                origin: e.origin,
                version: None,
                grants: vec![],
                manifest_sha256: None,
                state: None,
                unreadable: problems.unreadable,
            },
        });
        Ok(entries.collect())
    }

    /// Every installed package folder as it reads now, shadowed by an unpacked folder or not (the marketplace's record is checked
    /// against these bytes, never against what a test folder shows in their place).
    ///
    /// None when the folders can't be known (packages are off, or the packages folder or the unpacked list can't be read): that is not an
    /// empty list, and nothing may be concluded from it. No packages folder yet is an empty list. An id whose recovery waits is there as
    /// one that can't be read: its copies are kept, so the marketplace keeps its record of it.
    pub fn installed_on_disk(&self, ring: &Ring) -> Option<Vec<DiskInstall>> {
        if !self.enabled {
            return None;
        }
        let _held = self.write.lock().unwrap_or_else(|e| e.into_inner());
        let unpacked = self.unpacked().ok()?;
        let found = self.scan().ok()?;
        let unread = |id: &str| DiskInstall {
            id: id.to_string(),
            version: None,
            grants: vec![],
            manifest_sha256: None,
            state: None,
            shadowed: unpacked.iter().any(|(u, _)| u == id),
        };
        let mut out: Vec<DiskInstall> = Vec::new();
        let mut checks = std::collections::HashMap::new();
        for id in found.names.iter().filter(|id| is_package_id(id)) {
            let copy = self.read(id, &self.dir.join(id), ring);
            checks.insert(id.as_str(), check_of(&copy).ok());
            out.push(match copy {
                Ok((_, report, trust)) => DiskInstall {
                    version: Some(report.manifest.version),
                    grants: report.grants,
                    manifest_sha256: Some(report.manifest_sha256),
                    state: Some(trust.state),
                    ..unread(id)
                },
                Err(_) => unread(id),
            });
        }
        let unknown = || std::io::Error::other("it can't be read");
        let pending = found.pending(|id| checks.get(id).copied().unwrap_or(Some(Check::Damaged)).ok_or_else(unknown));
        out.retain(|d| !pending.contains(&d.id));
        out.extend(pending.iter().map(|id| unread(id)));
        out.sort_by(|a, b| a.id.cmp(&b.id));
        Some(out)
    }

    /// One file of package `id` as it reads now, when the package passes and its trust lets it run (a connector's script).
    pub fn runnable_file(&self, id: &str, path: &str, ring: &Ring) -> std::io::Result<Option<Vec<u8>>> {
        let found = self.runnable(id, ring)?;
        Ok(found.and_then(|(files, _)| files.into_iter().find(|(p, _)| p == path)).map(|(_, b)| b))
    }

    /// The signed manifest's hash of package `id` when it runs: a connector instance restarts when it changes.
    pub fn runnable_manifest_sha(&self, id: &str, ring: &Ring) -> std::io::Result<Option<String>> {
        Ok(self.runnable(id, ring)?.map(|(_, report)| report.manifest_sha256))
    }

    /// The manifest of package `id` as it reads now, when it passes and its trust lets it run (connections.rs reads its `sources`,
    /// `data` and `actions` from it).
    pub fn runnable_manifest(&self, id: &str, ring: &Ring) -> std::io::Result<Option<Value>> {
        Ok(self.runnable(id, ring)?.map(|(_, report)| report.manifest.json))
    }

    /// Package `id` when it passes and its trust lets it run; an error when it can't be read now, which is no reason to stop it.
    fn runnable(&self, id: &str, ring: &Ring) -> std::io::Result<Option<(Files, Report)>> {
        if !self.enabled {
            return Ok(None);
        }
        let found = self.find(id, ring)?.map(|(_, found)| found);
        if let Some(Err(e)) = found.as_ref().filter(|found| found.as_ref().is_err_and(|e| e.unreadable)) {
            return Err(store_folder::unreadable(id, e.problems.join("; ")));
        }
        Ok(found.and_then(Result::ok).filter(|(_, _, trust)| !trust.state.refused()).map(|(files, report, _)| (files, report)))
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

/// Everything a package is checked against now (`Packages::ring_with`).
pub fn ring_of(app: &App) -> Ring {
    app.packages.ring_with(&app.marketplace)
}

/// A package folder's files checked and evaluated; the id must be the one it is stored under.
fn checked(id: &str, files: Files, ring: &Ring) -> Found {
    let refused = |problems| FolderProblems { unreadable: false, problems };
    let report = check(&files, &Options::default()).map_err(refused)?;
    if report.manifest.id != id {
        return Err(refused(vec![format!("the manifest's id is {}, not {id}", report.manifest.id)]));
    }
    let trust = evaluate(&files, &report, ring);
    Ok((files, report, trust))
}

/// Why `report`'s package may not replace `stored`, which `is` there: the signer and version rules, or that they can't be held to.
fn over(stored: &Found, report: &Report, trust: &Trust, is: &str) -> Option<Refusal> {
    let name = &report.manifest.id;
    let (stored, stored_trust) = match stored {
        Ok((_, stored, stored_trust)) => (stored, stored_trust),
        Err(e) if e.unreadable => {
            let why = format!("{name} {is} and can't be read right now, so who signed it can't be checked: nothing was replaced");
            return Some((503, format!("{why}. Try again, or remove it first")));
        }
        Err(_) => return None,
    };
    let signed = |t: &Trust| matches!(t.state, State::Verified | State::Checked | State::Signed);
    if signed(stored_trust) && stored_trust.signer != trust.signer {
        let signer = stored_trust.signer.as_deref().unwrap_or_default();
        return Some((409, format!("{name} {is}, signed by {signer}: only the same signer may replace it (remove it first)")));
    }
    let same_version = stored.manifest.version == report.manifest.version;
    (same_version && (signed(stored_trust) || signed(trust)) && stored.manifest_sha256 != report.manifest_sha256).then(|| {
        let version = &report.manifest.version;
        (409, format!("{name} {version} {is} and signed: a package of the same version with other files is refused"))
    })
}

/// `over`, for the copies that wait: those someone trusted signed, and those that can't be read.
fn over_waiting(waiting: &[(PathBuf, Found)], report: &Report, trust: &Trust) -> Option<Refusal> {
    let counts = |found: &&Found| matches!(check_of(found), Ok(Check::Trusted) | Err(_));
    waiting
        .iter()
        .map(|(_, found)| found)
        .filter(counts)
        .find_map(|found| over(found, report, trust, "has a copy that waits to be put back"))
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
        Err(e) => {
            let mut item = json!({ "id": id, "origin": origin, "problems": e.problems });
            if e.unreadable {
                item["unreadable"] = json!(true);
            }
            item
        }
    }
}

/// A copy that waits, as the studio shows it before it is put back: never where it is.
fn copy_view(store: &set_aside::Store, path: &Path, found: &Found) -> Value {
    let time = set_aside::time_of(store, path).and_then(|t| jiff::Timestamp::try_from(t).ok());
    let mut copy = match found {
        Ok((_, report, trust)) => json!({ "manifestSha256": report.manifest_sha256, "name": report.manifest.title,
            "kind": report.manifest.kind.word(), "version": report.manifest.version, "grants": report.grants, "trust": trust.to_json(),
            "problems": [] }),
        Err(e) => json!({ "manifestSha256": null, "name": null, "version": null, "trust": null, "problems": e.problems }),
    };
    if found.as_ref().is_err_and(|e| e.unreadable) {
        copy["unreadable"] = json!(true);
    }
    copy["copySha256"] = json!(set_aside::digest(path).ok());
    copy["installedAt"] = json!(time.map(|t| t.to_string()));
    copy
}

fn handle_list(app: &App) -> std::io::Result<Response<Body>> {
    let p = &app.packages;
    if !p.enabled {
        return Ok(off(http::json(200, &json!([]))));
    }
    let _held = p.write.lock().unwrap_or_else(|e| e.into_inner());
    let (entries, pending) = p.entries(&ring_of(app))?;
    let items: Vec<Value> = entries.iter().map(|e| view(&e.id, e.origin, &e.found)).collect();
    let mut reply = http::json(200, &Value::Array(items));
    reply.headers_mut().insert("Cache-Control", HeaderValue::from_static("no-store"));
    store_folder::name_pending(&mut reply, &pending);
    Ok(reply)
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
        let now = p.find(&id, &ring)?;
        let unread = now.as_ref().filter(|(_, found)| matches!(found, Err(e) if e.unreadable));
        if let Some((status, message)) = unread.and_then(|(_, found)| over(found, &report, &trust, "is installed")) {
            return Ok(refused(status, &[message]));
        }
        let now = now.and_then(|(origin, found)| found.ok().map(|(_, r, _)| (origin, r)));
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
    app.marketplace.disown_unless(&report.manifest.id, &report.manifest_sha256);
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
    let mut list: Vec<(String, PathBuf)> = p.unpacked()?.into_iter().filter(|(u, _)| *u != id).collect();
    if list.len() >= UNPACKED_MAX {
        return Ok(refused(413, &[format!("{UNPACKED_MAX} folders are loaded; forget one first")]));
    }
    list.push((id.clone(), path));
    p.write_unpacked(&list)?;
    let trust = evaluate(&files, &report, &ring_of(app));
    Ok(http::json(200, &view(&id, "unpacked", &Ok((files, report, trust)))))
}

/// Whether a delete means the copy that is there now: its query states the `origin` and the manifest hash of the one the caller was shown
/// (`none` for one listed without a hash). A page open since before another window's change means a copy that may be gone, and the one
/// under its id now may be the installed package a test folder stood in front of.
fn means(req: &Req, origin: &str, sha: Option<&str>) -> bool {
    req.query("origin").as_deref() == Some(origin) && req.query("manifestSha256").as_deref() == Some(sha.unwrap_or("none"))
}

/// The answer to a request that means another copy than the one there, and wasn't `done` ("removed").
fn changed(id: &str, done: &str) -> Response<Body> {
    let error = format!("{id} changed since it was listed, so nothing was {done}: look at the list again");
    http::json(409, &json!({ "error": error, "problems": [error], "code": "package_changed" }))
}

fn handle_delete(app: &App, req: &Req, id: &str) -> std::io::Result<Response<Body>> {
    let p = &app.packages;
    if let Some(refusal) = p.write_refusal(req) {
        let reply = http::text(403, refusal);
        return Ok(if p.enabled { reply } else { off(reply) });
    }
    let _held = p.write.lock().unwrap_or_else(|e| e.into_inner());
    let ring = ring_of(app);
    let (kept, folder): (Vec<_>, Vec<_>) = p.unpacked()?.into_iter().partition(|(u, _)| u != id);
    if let Some((_, path)) = folder.first() {
        if !means(req, "unpacked", sha_of(&p.read(id, path, &ring))) {
            return Ok(changed(id, "removed"));
        }
        p.write_unpacked(&kept)?;
        return Ok(http::empty(204));
    }
    let root = p.package_dir(id)?;
    let meant = match &root {
        Some(root) => means(req, "import", sha_of(&p.read(id, root, &ring))),
        // none in use: only the copies that wait, if any
        None if p.scan()?.waiting(id).is_empty() => return Ok(http::empty(404)),
        None => means(req, "pending", None),
    };
    if !meant {
        return Ok(changed(id, "removed"));
    }
    set_aside::forget(&p.dir, id, aside_id, root.as_deref())?;
    // removed for real (a forgotten test folder returned above): the marketplace has nothing left to update
    app.marketplace.disown(id);
    Ok(http::empty(204))
}

/// The copies of `id` that wait for the user.
fn handle_copies(app: &App, id: &str) -> Response<Body> {
    let p = &app.packages;
    if !p.enabled {
        return off(http::empty(404));
    }
    let _held = p.write.lock().unwrap_or_else(|e| e.into_inner());
    let ring = ring_of(app);
    let copies = |waiting: Vec<(PathBuf, Found)>| -> Vec<Value> {
        p.with_store(&ring, |store| waiting.iter().map(|(path, found)| copy_view(store, path, found)).collect())
    };
    let mut reply = match p.waiting(id, &ring) {
        Ok(waiting) => http::json(200, &Value::Array(copies(waiting))),
        Err(e) => http::json(503, &json!({ "error": e.to_string(), "code": store_folder::UNREADABLE })),
    };
    reply.headers_mut().insert("Cache-Control", HeaderValue::from_static("no-store"));
    reply
}

/// Puts the waiting copy the request names back in its place: what an install of those files would be refused for, this is too.
fn handle_restore(app: &App, req: &Req, id: &str) -> std::io::Result<Response<Body>> {
    let p = &app.packages;
    if let Some(refusal) = p.write_refusal(req) {
        let reply = http::text(403, refusal);
        return Ok(if p.enabled { reply } else { off(reply) });
    }
    if let Some(why) = app.marketplace.record_problem() {
        return Ok(http::json(503, &json!({ "error": why, "code": "record_unread" })));
    }
    let _held = p.write.lock().unwrap_or_else(|e| e.into_inner());
    let ring = ring_of(app);
    let waiting = p.waiting(id, &ring)?;
    if waiting.is_empty() {
        return Ok(http::empty(404));
    }
    let (manifest, copy) = (req.query("manifestSha256"), req.query("copySha256"));
    let named = waiting.iter().filter(|(_, found)| manifest.is_some() && sha_of(found) == manifest.as_deref());
    let mut named: Vec<(String, &(PathBuf, Found))> = named.filter_map(|w| Some((set_aside::digest(&w.0).ok()?, w))).collect();
    named.retain(|(digest, _)| copy.as_ref().is_none_or(|copy| copy == digest));
    let Some((digest, (path, Ok((files, report, trust))))) = named.first() else {
        return Ok(changed(id, "put back"));
    };
    if named.iter().any(|(other, _)| other != digest) {
        return Ok(refused(409, &[format!("several copies of {id} have that manifest: name one by its copySha256")]));
    }
    if trust.state.refused() {
        return Ok(refused(422, &[format!("refused: {}", trust.reason.clone().unwrap_or_default())]));
    }
    if p.unpacked()?.iter().any(|(u, _)| u == id) {
        return Ok(refused(409, &[format!("{id} is loaded unpacked: forget the folder first")]));
    }
    // a signed copy was in use itself, so the others' signers have no say over it; nobody vouches for an unsigned one
    let vouched = matches!(trust.state, State::Verified | State::Checked | State::Signed);
    let refusal = if vouched { None } else { over_waiting(&waiting, report, trust).map(|(status, _)| (status, not_put_back(id, status))) };
    if let Some((status, message)) = refusal.map_or_else(|| p.caps_refusal(id, report.bytes, &ring), |refusal| Ok(Some(refusal)))? {
        return Ok(refused(status, &[message]));
    }
    p.with_store(&ring, |store| set_aside::put_back(store, id, path))?;
    app.marketplace.disown_unless(id, &report.manifest_sha256);
    Ok(http::json(200, &view(id, "import", &Ok((files.clone(), report.clone(), trust.clone())))))
}

/// `over_waiting`'s refusal, for a put-back: it leaves out an install's advice to remove what is there, which takes this copy too.
fn not_put_back(id: &str, status: u16) -> String {
    match status {
        503 => format!("another kept copy of {id} can't be read right now, so who signed it can't be checked: nothing was put back. Try again in a moment"),
        _ => format!("another kept copy of {id} is signed by someone you trust, and this one isn't: nothing was put back"),
    }
}

/// A folder under test packed as Themely takes it (Marketplace › Developer › Package for Themely): the same files the check read, in
/// the format's ZIP (`archive::pack`), when it passes. From this computer only, and only for an unpacked folder: an installed
/// package came from somewhere else and isn't the author's to submit.
fn handle_pack(app: &App, req: &Req, id: &str) -> std::io::Result<Response<Body>> {
    let p = &app.packages;
    if let Some(refusal) = p.write_refusal(req) {
        return Ok(http::text(403, refusal));
    }
    if !req.is_loopback() {
        return Ok(http::text(403, "a folder is packed from this computer only"));
    }
    let Some((origin, found)) = p.find(id, &ring_of(app))? else {
        return Ok(http::empty(404));
    };
    if origin != "unpacked" {
        return Ok(refused(409, &[format!("{id} isn't a folder under test: only those are packed for submitting")]));
    }
    let (files, report, _) = match found {
        Ok(done) => done,
        Err(e) => return Ok(refused(422, &e.problems)),
    };
    let zip = archive::pack(&files);
    let name = format!("{}-{}.zip", id.split('.').skip(1).collect::<Vec<_>>().join("-"), report.manifest.version);
    Ok(Response::builder()
        .status(200)
        .header("Content-Type", "application/zip")
        .header("Content-Disposition", format!("attachment; filename=\"{name}\""))
        .header("X-Package-SHA256", sidegrid_package::sign::sha256_hex(&zip))
        .header("Cache-Control", "no-store")
        .body(Body::from(zip))
        .unwrap_or_default())
}

/// One file of a package. The package is read and checked now: one that no longer passes, or whose trust is Modified or Revoked,
/// serves nothing.
fn serve_file(app: &App, req: &Req, id: &str, file: &str) -> std::io::Result<Response<Body>> {
    let p = &app.packages;
    if !p.enabled {
        return Ok(off(http::empty(404)));
    }
    if archive::check_path(file).is_err() || matches!(file, "package.minisig" | "themely.json") {
        return Ok(http::empty(404));
    }
    let Some((_, found)) = p.find(id, &ring_of(app))? else {
        return Ok(http::empty(404));
    };
    let (files, _, trust) = match found {
        Ok(done) => done,
        Err(e) if e.unreadable => return Err(store_folder::unreadable(id, e.problems.join("; "))),
        Err(_) => return Ok(http::empty(413)),
    };
    if trust.state.refused() {
        return Ok(http::text(403, format!("refused: {}", trust.reason.unwrap_or_default())));
    }
    let (Some(mime), Some((_, bytes))) = (mime_of(file), files.into_iter().find(|(f, _)| f == file)) else {
        return Ok(http::empty(404));
    };
    Ok(Response::builder()
        .status(200)
        .header("Content-Type", mime)
        .header("Content-Length", bytes.len().to_string())
        .header("Cache-Control", "no-cache")
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Security-Policy", "default-src 'none'; sandbox")
        .body(if req.method == Method::HEAD { Body::empty() } else { Body::from(bytes) })
        .unwrap_or_default())
}

/// /api/packages and below.
pub async fn handle(app: &App, req: Req) -> std::io::Result<Response<Body>> {
    store_folder::answered(route(app, req).await, false)
}

async fn route(app: &App, req: Req) -> std::io::Result<Response<Body>> {
    match (req.path.as_str(), &req.method) {
        ("/api/packages", &Method::GET) => return handle_list(app),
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
        (&Method::POST, Some("pack")) => handle_pack(app, &req, &id),
        (&Method::GET, Some("copies")) => Ok(handle_copies(app, &id)),
        (&Method::POST, Some("restore")) => handle_restore(app, &req, &id),
        (&Method::GET | &Method::HEAD, Some(file)) => {
            let file = file.to_string();
            serve_file(app, &req, &id, &file)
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

    /// The store in `dir`, opened as the server does.
    fn store(dir: &Path) -> Packages {
        let p = Packages::new(dir, KeyStore::new(dir), false);
        p.recover(&p.base_ring());
        p
    }

    /// Trusts the fixtures' publisher key in `dir`.
    fn trust_publisher(dir: &Path) {
        let key = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tests/fixtures/packages/TEST-ONLY-publisher.pub");
        KeyStore::new(dir).add_user("Test publisher", &std::fs::read_to_string(key).unwrap(), &["test".into()]).unwrap();
    }

    fn write(root: &Path, files: &Files) {
        for (path, bytes) in files {
            std::fs::create_dir_all(root.join(path).parent().unwrap()).unwrap();
            std::fs::write(root.join(path), bytes).unwrap();
        }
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

    /// The packages folder with two signed copies of one package set aside, its own folder gone: `newest` and `older` end their names. The
    /// newest carries Themely's statement too, so the two differ.
    fn two_set_aside(dir: &Path, newest: &str, older: &str) -> PathBuf {
        trust_publisher(dir);
        let p = store(dir);
        let (report, done) = install_fixture(&p, "signed", None);
        assert!(done.unwrap().is_ok());
        let id = report.manifest.id;
        let dest = p.dir.join(&id);
        for (name, files, age) in [(older, "signed", 3600), (newest, "verified", 10)] {
            let aside = p.dir.join(format!("{ASIDE_PREFIX}{id}~{name}"));
            write(&aside, &fixture_files(files));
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
                assert!(dest.join("themely.json").exists(), "the newest is named {newest}");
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

    const ID: &str = "plugin.test.gpu-temps";

    #[test]
    fn recovery_checks_contents_and_identity_and_keeps_uncertain_copies() {
        let data = tempfile::tempdir().unwrap();
        trust_publisher(data.path());
        let p = store(data.path());
        set_aside::exercise_recovery(&set_aside::Exercise {
            root: &p.dir,
            id: ID,
            sep: "~",
            manifest: "widget.json",
            asset: "widget.js",
            files: &fixture_files("signed"),
            other: &fixture_files("verified"),
            restart: &|| {
                store(data.path());
            },
        });
    }

    #[test]
    fn only_a_package_someone_trusted_signed_is_put_back_on_its_own() {
        for (what, files, trusted, put_back) in [
            ("signed by a publisher the user trusts", "signed", true, true),
            ("signed by a key nobody added", "signed", false, false),
            ("signed by another key than its publisher's", "stranger", true, false),
            ("unsigned", "unsigned", true, false),
            ("changed since it was signed", "tampered", true, false),
        ] {
            let data = tempfile::tempdir().unwrap();
            if trusted {
                trust_publisher(data.path());
            }
            let root = data.path().join("packages");
            write(&root.join(format!("{ASIDE_PREFIX}{ID}~a")), &fixture_files(files));
            for _ in 0..2 {
                let p = store(data.path());
                assert_eq!((root.join(ID).exists(), root.join(format!("{ASIDE_PREFIX}{ID}~a")).exists()), (put_back, !put_back), "{what}");
                let pending = p.entries(&p.base_ring()).unwrap().1;
                assert_eq!(pending, if put_back { vec![] } else { vec![ID.to_string()] }, "{what}");
            }
        }
        // the version was pulled: the ring the server recovers under says so
        let data = tempfile::tempdir().unwrap();
        trust_publisher(data.path());
        write(&data.path().join("packages").join(format!("{ASIDE_PREFIX}{ID}~a")), &fixture_files("signed"));
        let p = Packages::new(data.path(), KeyStore::new(data.path()), false);
        let mut ring = p.base_ring();
        ring.withdrawn.push(sidegrid_package::check::Withdrawn {
            id: Some(ID.into()),
            version: Some("1.0.0".into()),
            manifest_sha256: None,
            reason: "pulled".into(),
        });
        p.recover(&ring);
        assert!(!p.dir.join(ID).exists());
    }

    #[test]
    fn installing_an_id_that_waits_settles_it() {
        let data = tempfile::tempdir().unwrap();
        let p = store(data.path());
        write(&p.dir.join(format!("{ASIDE_PREFIX}{ID}~a")), &fixture_files("unsigned"));
        assert_eq!(p.entries(&p.base_ring()).unwrap().1, [ID]);
        assert!(install_fixture(&p, "unsigned", None).1.unwrap().is_ok());
        assert!(p.entries(&p.base_ring()).unwrap().1.is_empty());
        assert_eq!(std::fs::read_dir(&p.dir).unwrap().count(), 1);
    }

    #[test]
    fn a_replace_whose_undo_fails_too_is_an_error_and_keeps_every_copy() {
        use crate::store_folder::fault::{fail, Op};
        let data = tempfile::tempdir().unwrap();
        trust_publisher(data.path());
        let p = store(data.path());
        assert!(install_fixture(&p, "signed", None).1.unwrap().is_ok());
        // the moves in (the new copy's, then the old one's way back) fail; the old copy's way out doesn't
        let failing = fail(Op::Rename, TEMP_PREFIX);
        let error = install_fixture(&p, "verified", None).1.unwrap_err();
        drop(failing);
        assert!(set_aside::is_unrestored(&error), "{error}");
        assert_eq!(std::fs::read_dir(&p.dir).unwrap().count(), 2, "the old copy set aside, and the new one");
        assert_eq!(p.entries(&p.base_ring()).unwrap().1, [ID]);
        let p = store(data.path());
        let (entries, pending) = p.entries(&p.base_ring()).unwrap();
        assert_eq!((entries.len(), pending.len(), std::fs::read_dir(&p.dir).unwrap().count()), (1, 0, 1), "back at the next start");
    }
    #[test]
    fn an_entry_that_cannot_be_read_makes_the_installed_folders_unknown() {
        let dir = tempfile::tempdir().unwrap();
        let p = store(dir.path());
        assert!(install_fixture(&p, "unsigned", None).1.unwrap().is_ok());
        let ring = p.base_ring();
        assert_eq!(p.installed_on_disk(&ring).map(|l| l.len()), Some(1));
        let _fault = crate::store_folder::fault::fail(crate::store_folder::fault::Op::Entry, "plugin.test");
        assert!(p.installed_on_disk(&ring).is_none(), "a folder that was not read is not a folder that is gone");
    }
}

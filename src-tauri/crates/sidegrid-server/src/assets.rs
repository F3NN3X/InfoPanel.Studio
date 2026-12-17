// Uploaded media (server/assets.mjs): backgrounds, imported InfoPanel assets, library files and fonts, in
// DATA_DIR/assets, named by content (the SHA-256 of the bytes plus the extension of the sniffed type), so the same file
// uploaded twice is stored once and a URL never changes meaning. A path is only ever built from an id matching the id
// pattern. Uploads and deletes need `X-Dashboard-Asset: 1` and come from this computer unless ALLOW_REMOTE_UPLOAD=1.
// An SVG is sanitised before it is stored (svg_sanitize.rs), so its id is the hash of the clean copy.
//
// POST /api/assets/app-icon `{ "exe": "Chat.exe" }` stores a program's icon as a PNG asset (app_icon.rs) and answers as an
// upload does. It reads this computer's programs, so it is answered for this computer only, whatever ALLOW_REMOTE_UPLOAD
// says; it needs `X-Dashboard-Asset: 1` and JSON. A program's icon is read once per run, then answered from the cache.
//
// GET/POST /api/assets, GET/HEAD/DELETE /api/assets/<id>, POST /api/assets/app-icon, POST /api/assets/clean-up.

use std::collections::{HashMap, HashSet};
use std::convert::Infallible;
use std::io::SeekFrom;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

use axum::body::{Body, Bytes};
use axum::http::{Method, Response};
use futures_util::StreamExt;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

use crate::asset_types::{
    by_ext, declared_type, hash_of, is_asset_id, limit_of, parse_range, referenced_hashes, sniff_type, upload_quota_refusal, AssetType,
    Range, DEFAULT_MAX_BYTES, HEAD_BYTES, MAX_IN_FLIGHT, SVG_CSP,
};
use crate::http::{self, Req};
use crate::request_guard::Refusal;
use crate::svg_sanitize::sanitize_svg;
use crate::{app_icon, js, App};

const TEMP_PREFIX: &str = ".upload-";
const CHUNK: usize = 64 * 1024;
/// The most a clean up's list of ids may be: about a hundred thousand files.
const MAX_CLEAN_UP_BYTES: usize = 8 * 1024 * 1024;
/// How many names of a folder are listed in the time one file in it is looked up, somewhat below what was measured (about 20).
const NAMES_PER_LOOKUP: usize = 8;
const UNKNOWN_USE: &str = "cannot read everything that may use a file";
const UNSUPPORTED: &str = "unsupported type: png, jpeg, gif, webp, avif, bmp, ico, svg, mp4, webm, mkv, ttf, otf, ttc, woff or woff2";

/// The asset store: its folder, the quota and the uploads running.
pub struct Assets {
    dir: PathBuf,
    /// An empty file per deleted asset, named by its hash: a save that brings one back in is told (`newly_gone`).
    deleted: PathBuf,
    max_bytes: f64,
    allow_remote: bool,
    in_flight: AtomicUsize,
    /// A program's name (lowercase) to the id of its icon, for this run.
    app_icons: Mutex<HashMap<String, String>>,
}

/// An upload that ended in a refusal: sent with the connection closed.
struct Refused(u16, String);

/// One of the `MAX_IN_FLIGHT` upload slots; given back when dropped.
struct Slot<'a>(&'a AtomicUsize);

impl Drop for Slot<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

impl Assets {
    /// The store in `dir`, with the leftovers of uploads a restart cut off removed. `ASSETS_MAX_BYTES` (when above 0)
    /// caps the stored media.
    pub fn new(dir: PathBuf, allow_remote: bool) -> Self {
        let max = std::env::var("ASSETS_MAX_BYTES").map_or(f64::NAN, |v| js::string_to_number(&v));
        let max_bytes = if max > 0.0 { max } else { DEFAULT_MAX_BYTES };
        Self::with_max_bytes(dir, allow_remote, max_bytes)
    }

    fn with_max_bytes(dir: PathBuf, allow_remote: bool, max_bytes: f64) -> Self {
        for name in names(&dir).into_iter().filter(|n| n.starts_with(TEMP_PREFIX)) {
            let _ = std::fs::remove_file(dir.join(name));
        }
        Self {
            deleted: dir.with_file_name("deleted-assets"),
            dir,
            max_bytes,
            allow_remote,
            in_flight: AtomicUsize::new(0),
            app_icons: Mutex::new(HashMap::new()),
        }
    }

    /// The file of an asset id, or `None` for anything not an id.
    pub fn path_of(&self, id: &str) -> Option<PathBuf> {
        is_asset_id(id).then(|| self.dir.join(id))
    }

    /// Deletes the file of `id`, noted as deleted first: a note that cannot be made keeps the file.
    fn remove(&self, id: &str) -> std::io::Result<()> {
        std::fs::create_dir_all(&self.deleted)?;
        std::fs::write(self.deleted.join(hash_of(id)), "")?;
        std::fs::remove_file(self.dir.join(id))
    }

    /// The hashes `named` gives of files this server deleted and does not have again, sorted. While the notes or the files can't be
    /// read, those that may be such (`unchecked`).
    fn gone(&self, named: impl FnOnce() -> Vec<String>) -> NewlyGone {
        let mut notes = match crate::store_folder::read_dir(&self.deleted) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return NewlyGone::default(),
            notes => notes.map(Iterator::peekable),
        };
        // No note at all, as on most servers: nothing to ask of `named`.
        if notes.as_mut().is_ok_and(|notes| notes.peek().is_none()) {
            return NewlyGone::default();
        }
        let (mut missing, mut unchecked) = (named(), false);
        if missing.is_empty() {
            return NewlyGone::default();
        }
        let mut unread = |dir: &Path, e: std::io::Error| {
            log::warn!(target: "server", "deleted files not checked: cannot read {}: {e}", dir.display());
            unchecked = true;
        };
        match notes.and_then(|notes| self.noted(&missing, notes)) {
            Ok(noted) => missing.retain(|h| noted.contains(h)),
            Err(e) => unread(&self.deleted, e),
        }
        if !missing.is_empty() {
            match all_names(&self.dir) {
                Ok(files) => {
                    let stored: HashSet<&str> = files.iter().filter(|n| is_asset_id(n)).map(|n| hash_of(n)).collect();
                    missing.retain(|h| !stored.contains(h.as_str()));
                }
                Err(e) => unread(&self.dir, e),
            }
        }
        missing.sort();
        NewlyGone { missing, unchecked }
    }

    /// Those of `named` with a note. Each is looked up, unless the whole folder, whose listing `notes` is, is the shorter work.
    fn noted(&self, named: &[String], notes: impl Iterator<Item = std::io::Result<std::fs::DirEntry>>) -> std::io::Result<HashSet<String>> {
        let most = named.len() * NAMES_PER_LOOKUP;
        let listed: HashSet<String> =
            notes.take(most + 1).map(|e| Ok(e?.file_name().to_string_lossy().into_owned())).collect::<std::io::Result<_>>()?;
        if listed.len() <= most {
            return Ok(listed);
        }
        let note = |h: &String| match std::fs::symlink_metadata(self.deleted.join(h)) {
            Ok(_) => Some(Ok(h.clone())),
            Err(e) => (e.kind() != std::io::ErrorKind::NotFound).then_some(Err(e)),
        };
        named.iter().filter_map(note).collect()
    }

    /// The reason a write (upload / delete) is refused, or `None`.
    fn write_refusal(&self, req: &Req) -> Option<&'static str> {
        if req.header("x-dashboard-asset").as_deref() != Some("1") {
            return Some("missing X-Dashboard-Asset header");
        }
        (!self.allow_remote && !req.is_loopback()).then_some("uploads are accepted from this computer only")
    }

    /// Bytes the server made itself (an app's icon) stored under their content id, within the quota. Returns the id.
    fn store_bytes(&self, bytes: &[u8], ext: &str) -> std::io::Result<Result<String, Refusal>> {
        if self.dir_bytes() as f64 + bytes.len() as f64 > self.max_bytes {
            return Ok(Err(Refusal::new(507, "media storage is full")));
        }
        std::fs::create_dir_all(&self.dir)?;
        let id = format!("{}.{ext}", hex_digest(bytes));
        let file = self.dir.join(&id);
        if !file.exists() {
            let tmp = self.dir.join(format!("{TEMP_PREFIX}{}.tmp", uuid::Uuid::new_v4()));
            std::fs::write(&tmp, bytes)?;
            if let Err(e) = crate::fs_retry::rename(&tmp, &file) {
                let _ = std::fs::remove_file(&tmp);
                // a request for the same icon got there first
                if !file.exists() {
                    return Err(e);
                }
            }
        }
        Ok(Ok(id))
    }

    /// The total size of the entries in the folder (temp files of running uploads included).
    fn dir_bytes(&self) -> u64 {
        names(&self.dir).iter().filter_map(|n| std::fs::metadata(self.dir.join(n)).ok()).map(|m| m.len()).sum()
    }
}

/// The text of each of `files`, for the unused scan. One deleted meanwhile names nothing; any other that cannot be read
/// fails the scan, since what it names is unknown.
pub fn texts(files: impl Iterator<Item = PathBuf>) -> std::io::Result<Vec<String>> {
    files
        .filter_map(|file| match crate::store::read_text(&file) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            read => Some(read),
        })
        .collect()
}

/// The entries of `dir` as `names` gives them, for the unused scan: none when it is missing, an error when it cannot be
/// read to its end.
pub fn all_names(dir: &Path) -> std::io::Result<Vec<String>> {
    match std::fs::read_dir(dir) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        entries => entries?.map(|entry| Ok(entry?.file_name().to_string_lossy().into_owned())).collect(),
    }
}

/// What counts as a use of an asset.
#[derive(Clone, Copy, PartialEq)]
enum Use {
    /// Anything saved that names it.
    Any,
    /// What is in use today: the config with the canvases it references, and My library. Not a migration backup, nor an
    /// older version of a canvas.
    Current,
}

/// The hashes of the assets something saved names: the config, the backups its migrations kept, My library (but for the item
/// `without`, when one is about to go) and the canvases.
fn used_hashes(app: &App, kind: Use, without: Option<&str>) -> std::io::Result<HashSet<String>> {
    let mut found = texts(std::iter::once(app.cfg.config_file()))?;
    let current = match found.first() {
        Some(config) if kind == Use::Current => {
            let unknown = || std::io::Error::new(std::io::ErrorKind::InvalidData, "the saved config names no screens");
            Some(crate::canvases::referenced_canvas_ids(config).ok_or_else(unknown)?)
        }
        _ => (kind == Use::Current).then(Vec::new),
    };
    if current.is_none() {
        found.extend(texts(crate::canvases::backups(&app.cfg.data_dir)?.into_iter())?);
    }
    found.extend(app.library.texts(without)?);
    found.extend(app.canvases.texts(current.as_deref())?);
    Ok(referenced_hashes(&found.join("\n")).into_iter().collect())
}

/// A save refused for files it brings in that this server deleted.
#[derive(Default)]
pub struct NewlyGone {
    /// Their hashes, sorted.
    pub missing: Vec<String>,
    /// They may have been deleted: the notes of it, or the stored files, can't be read right now.
    pub unchecked: bool,
}

impl NewlyGone {
    /// Without the files `before` names: those were missing before.
    fn without(mut self, before: impl FnOnce() -> HashSet<String>) -> Option<Self> {
        if !self.missing.is_empty() {
            let before = before();
            self.missing.retain(|h| !before.contains(h));
        }
        (!self.missing.is_empty()).then_some(self)
    }

    /// Names exactly these files: a save that sends it back (`X-Accept-Missing`) was told of each of them, and whether it was known.
    pub fn token(&self) -> String {
        let kind = if self.unchecked { "unchecked:" } else { "" };
        hex_digest(format!("{kind}{}", self.missing.join(",")).as_bytes())[..32].to_string()
    }

    pub fn answer(&self) -> Response<Body> {
        let what = match self.missing.len() {
            1 => "a file it uses was deleted".to_string(),
            n => format!("{n} files it uses were deleted"),
        };
        let mut answer = json!({ "error": format!("{what} from the server"), "missing": self.missing, "accept": self.token() });
        if self.unchecked {
            answer["error"] = json!(format!("the server can't check right now whether {what}"));
            answer["unchecked"] = json!(true);
        }
        http::json(422, &answer)
    }
}

/// The deleted files `body`, a config about to replace `stored`, would bring in: in it, or in a canvas `stored` does not
/// show yet (the config names only the canvas). Those `stored` and its canvases name were missing before, and stay allowed, as
/// does a file this server never had. Call it under the config lock, where no clean up runs.
pub fn newly_gone_in_config(app: &App, body: &str, stored: Option<&str>) -> Option<NewlyGone> {
    let canvases = |text: &str| crate::canvases::referenced_canvas_ids(text).unwrap_or_default();
    let shown = stored.map(canvases).unwrap_or_default();
    let with = |text: &str, ids: &[String]| {
        let mut texts = vec![text.to_string()];
        texts.extend(ids.iter().filter_map(|id| app.canvases.get(id)));
        texts.join("\n")
    };
    // Most saves name only what the stored text does already: nothing to look up then.
    let named = || {
        let added: Vec<String> = canvases(body).into_iter().filter(|id| !shown.contains(id)).collect();
        let before: HashSet<String> = referenced_hashes(stored.unwrap_or("")).into_iter().collect();
        referenced_hashes(&with(body, &added)).into_iter().filter(|h| !before.contains(h)).collect()
    };
    app.assets.gone(named).without(|| referenced_hashes(&with("", &shown)).into_iter().collect())
}

/// The same for a library item about to be written: what the config, its canvases or any item (this one as it is, the one it
/// is a copy of) already names was missing before.
pub fn newly_gone_in_item(app: &App, item: &Value) -> Option<NewlyGone> {
    app.assets.gone(|| referenced_hashes(&item.to_string())).without(|| {
        // With a config that does not read as one, the items alone say what was missing before.
        used_hashes(app, Use::Current, None)
            .or_else(|_| app.library.texts(None).map(|items| referenced_hashes(&items.join("\n")).into_iter().collect()))
            .unwrap_or_default()
    })
}

/// The entries of `dir` by name, in the order a directory listing gives on NTFS; empty when it is missing.
pub fn names(dir: &Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries.filter_map(Result::ok).map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    names.sort();
    names
}

fn json_of(id: &str, t: &AssetType, size: u64, mtime: Option<i64>) -> Value {
    match mtime {
        Some(mtime) => {
            json!({ "id": id, "url": format!("/api/assets/{id}"), "type": t.mime, "kind": t.kind, "size": size, "mtime": mtime })
        }
        None => json!({ "id": id, "url": format!("/api/assets/{id}"), "type": t.mime, "size": size }),
    }
}

/// Every stored asset, newest first.
fn list(assets: &Assets) -> std::io::Result<Vec<Value>> {
    let mut found = Vec::new();
    for id in names(&assets.dir).into_iter().filter(|n| is_asset_id(n)) {
        let meta = std::fs::metadata(assets.dir.join(&id))?;
        let mtime = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64);
        let t = by_ext(&id[65..]).unwrap_or(&crate::asset_types::TYPES[0]);
        found.push((mtime, json_of(&id, t, meta.len(), Some(mtime))));
    }
    found.sort_by_key(|f| std::cmp::Reverse(f.0));
    Ok(found.into_iter().map(|(_, v)| v).collect())
}

fn handle_list(app: &App, req: &Req) -> std::io::Result<Response<Body>> {
    let mut assets = list(&app.assets)?;
    if req.query("unused").as_deref() == Some("1") {
        // Nothing is known to be unused while something that could name it cannot be read. `item`: unused once that library
        // item is gone. `current=1`: whatever a backup or an older canvas names.
        let kind = if req.query("current").as_deref() == Some("1") { Use::Current } else { Use::Any };
        let used = match used_hashes(app, kind, req.query("item").as_deref()) {
            Ok(used) => used,
            Err(e) => {
                log::warn!(target: "server", "no asset listed as unused: cannot read everything that may use one: {e}");
                return Ok(http::text(503, UNKNOWN_USE));
            }
        };
        assets.retain(|a| !used.contains(hash_of(a["id"].as_str().unwrap_or(""))));
    }
    Ok(http::json(200, &Value::Array(assets)))
}

/// Streams the body into `tmp` while hashing it, refusing it once it passes `limit` or once its first bytes are not
/// the `expected` type. Returns the size and the SHA-256 in hex; the caller deletes `tmp` on a refusal.
async fn receive(mut req: Req, tmp: &Path, limit: u64, expected: &str) -> Result<(u64, String), Refused> {
    let refuse = |status: u16, message: &str| Refused(status, message.to_string());
    let mismatch = || refuse(415, "file content does not match its type");
    let matches_head = |head: &[u8]| sniff_type(head).is_some_and(|t| t.ext == expected);
    let mut file = tokio::fs::OpenOptions::new().write(true).create_new(true).open(tmp).await.map_err(|_| refuse(500, ""))?;
    let mut stream = std::mem::take(&mut req.body).into_data_stream();
    let mut hash = Sha256::new();
    let mut head: Vec<u8> = Vec::new();
    let mut size: u64 = 0;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| refuse(400, "upload aborted"))?;
        size += chunk.len() as u64;
        if size > limit {
            return Err(refuse(413, ""));
        }
        if head.len() < HEAD_BYTES {
            head.extend_from_slice(&chunk[..chunk.len().min(HEAD_BYTES - head.len())]);
            if head.len() == HEAD_BYTES && !matches_head(&head) {
                return Err(mismatch());
            }
        }
        hash.update(&chunk);
        file.write_all(&chunk).await.map_err(|_| refuse(500, ""))?;
    }
    if size == 0 {
        return Err(refuse(400, "empty body"));
    }
    if !matches_head(&head) {
        return Err(mismatch());
    }
    file.flush().await.map_err(|_| refuse(500, ""))?;
    let digest: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    Ok((size, digest))
}

async fn handle_upload(app: &App, req: Req) -> std::io::Result<Response<Body>> {
    let assets = &app.assets;
    if let Some(refusal) = assets.write_refusal(&req) {
        return Ok(http::text(403, refusal));
    }
    let Some(declared) = declared_type(req.header("content-type").as_deref()) else {
        return Ok(http::text(415, UNSUPPORTED));
    };
    let limit = limit_of(declared);
    // Close the connection after an early answer instead of reading the rest.
    let length = req.header("content-length").map_or(f64::NAN, |v| js::string_to_number(&v));
    if length > limit as f64 {
        return Ok(http::closing(http::empty(413)));
    }
    // A slot is taken before the size check so two racing uploads can't both pass the in-flight cap.
    let taken = assets.in_flight.fetch_add(1, Ordering::SeqCst);
    let slot = Slot(&assets.in_flight);
    let incoming = if length > 0.0 { length } else { limit as f64 };
    if let Some((status, message)) = upload_quota_refusal(taken, MAX_IN_FLIGHT, assets.dir_bytes() as f64, incoming, assets.max_bytes) {
        return Ok(http::closing(http::text(status, message)));
    }
    std::fs::create_dir_all(&assets.dir)?;
    let tmp = assets.dir.join(format!("{TEMP_PREFIX}{}.tmp", uuid::Uuid::new_v4()));
    let received = receive(req, &tmp, limit, declared.ext).await;
    drop(slot);
    let (mut size, mut digest) = match received {
        Ok(done) => done,
        Err(Refused(status, message)) => {
            let _ = std::fs::remove_file(&tmp);
            return Ok(http::closing(http::text(status, message)));
        }
    };
    if declared.ext == "svg" {
        let Some(clean) = clean_svg(&tmp) else {
            let _ = std::fs::remove_file(&tmp);
            return Ok(http::text(415, "the SVG could not be read, or holds what an image may not"));
        };
        (size, digest) = clean;
    }
    let id = format!("{digest}.{}", declared.ext);
    let file = assets.dir.join(&id);
    let stored = if file.exists() { std::fs::remove_file(&tmp) } else { crate::fs_retry::rename(&tmp, &file) };
    if let Err(e) = stored {
        let _ = std::fs::remove_file(&tmp);
        // A concurrent upload of the same bytes got there first.
        if !file.exists() {
            return Err(e);
        }
    }
    Ok(http::json(200, &json_of(&id, declared, size, None)))
}

/// The SHA-256 of `bytes` in hex.
fn hex_digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// Sanitises the SVG at `tmp` in place (svg_sanitize.rs): its new size and hash, or `None` when it cannot be kept.
fn clean_svg(tmp: &Path) -> Option<(u64, String)> {
    let text = String::from_utf8(std::fs::read(tmp).ok()?).ok()?;
    let clean = sanitize_svg(&text)?;
    if clean != text {
        std::fs::write(tmp, &clean).ok()?;
    }
    Some((clean.len() as u64, hex_digest(clean.as_bytes())))
}

/// Why an app icon request is refused: this computer only, then the asset header, then JSON.
pub fn app_icon_refusal(loopback: bool, marker: Option<&str>, content_type: Option<&str>) -> Option<Refusal> {
    if !loopback {
        return Some(Refusal::new(403, "app icons are read for this computer only"));
    }
    if marker != Some("1") {
        return Some(Refusal::new(403, "missing X-Dashboard-Asset header"));
    }
    let json = js::trim(content_type.unwrap_or("").split(';').next().unwrap_or("")).eq_ignore_ascii_case("application/json");
    (!json).then(|| Refusal::new(415, "expected application/json"))
}

/// POST /api/assets/app-icon: a program's icon as a PNG asset.
async fn handle_app_icon(app: &App, mut req: Req) -> std::io::Result<Response<Body>> {
    if req.method != Method::POST {
        return Ok(http::empty(405));
    }
    if let Some(Refusal { status, message }) =
        app_icon_refusal(req.is_loopback(), req.header("x-dashboard-asset").as_deref(), req.header("content-type").as_deref())
    {
        return Ok(http::text(status, message));
    }
    let Ok(text) = req.read_body(1024).await else {
        return Ok(http::closing(http::text(413, "the request is too large")));
    };
    let exe = serde_json::from_str::<Value>(&text).ok().and_then(|v| v["exe"].as_str().map(str::to_string)).unwrap_or_default();
    if !app_icon::is_exe_name(&exe) {
        return Ok(http::text(400, "name a program by its file name, such as Chat.exe"));
    }
    if !app_icon::supported() {
        return Ok(http::text(501, "app icons are read on Windows only"));
    }
    let assets = &app.assets;
    let png_type = by_ext("png").unwrap_or(&crate::asset_types::TYPES[0]);
    let key = exe.to_lowercase();
    let cached = assets.app_icons.lock().ok().and_then(|m| m.get(&key).cloned());
    if let Some((id, meta)) = cached.and_then(|id| std::fs::metadata(assets.dir.join(&id)).ok().map(|m| (id, m))) {
        return Ok(http::json(200, &json_of(&id, png_type, meta.len(), None)));
    }
    let png = tokio::task::spawn_blocking(move || app_icon::resolve(&exe).and_then(|path| app_icon::icon_png(&path))).await.ok().flatten();
    let Some(png) = png else {
        return Ok(http::text(404, "no icon found: the program is not running, installed or on PATH"));
    };
    let id = match assets.store_bytes(&png, "png")? {
        Ok(id) => id,
        Err(Refusal { status, message }) => return Ok(http::text(status, message)),
    };
    if let Ok(mut map) = assets.app_icons.lock() {
        map.insert(key, id.clone());
    }
    Ok(http::json(200, &json_of(&id, png_type, png.len() as u64, None)))
}

/// Deletes the file, used or not: the one someone picked. A clean up asks `handle_clean_up` instead.
fn handle_delete(app: &App, req: &Req, file: &Path) -> std::io::Result<Response<Body>> {
    if let Some(refusal) = app.assets.write_refusal(req) {
        return Ok(http::text(403, refusal));
    }
    if !file.exists() {
        return Ok(http::empty(404));
    }
    let id = file.file_name().and_then(|n| n.to_str()).unwrap_or("");
    app.config.between_saves(|| app.assets.remove(id))?;
    Ok(http::empty(204))
}

/// POST /api/assets/clean-up `{ "ids": [...] }`: deletes those of the files nothing saved names at this moment, whatever the
/// list they were picked from said. Answers `{ deleted, used, failed }`, each a list of ids (a file already gone is in none),
/// or 503 with nothing deleted when what is saved cannot all be read. With `"current": true` (someone was told a backup or an
/// older canvas names the file, and wants it gone) only a use of today keeps one.
async fn handle_clean_up(app: &App, mut req: Req) -> std::io::Result<Response<Body>> {
    if req.method != Method::POST {
        return Ok(http::empty(405));
    }
    if let Some(refusal) = app.assets.write_refusal(&req) {
        return Ok(http::text(403, refusal));
    }
    let Ok(text) = req.read_body(MAX_CLEAN_UP_BYTES).await else {
        return Ok(http::closing(http::text(413, "the request is too large")));
    };
    let body = serde_json::from_str::<Value>(&text).unwrap_or_default();
    let kind = if body["current"] == json!(true) { Use::Current } else { Use::Any };
    let ids = serde_json::from_value::<Vec<String>>(body["ids"].clone()).ok();
    let Some(ids) = ids.filter(|ids| ids.iter().all(|id| is_asset_id(id))) else {
        return Ok(http::text(400, "expected { ids: [asset ids] }"));
    };
    app.config.between_saves(|| {
        let used = match used_hashes(app, kind, None) {
            Ok(used) => used,
            Err(e) => {
                log::warn!(target: "server", "nothing cleaned up: cannot read everything that may use a file: {e}");
                return Ok(http::text(503, UNKNOWN_USE));
            }
        };
        let (mut deleted, mut kept, mut failed) = (Vec::new(), Vec::new(), Vec::new());
        for id in ids {
            let file = app.assets.dir.join(&id);
            if !file.exists() {
                continue;
            }
            if used.contains(hash_of(&id)) {
                kept.push(id);
            } else if let Err(e) = app.assets.remove(&id) {
                log::warn!(target: "server", "could not delete the unused {id}: {e}");
                failed.push(id);
            } else {
                deleted.push(id);
            }
        }
        Ok(http::json(200, &json!({ "deleted": deleted, "used": kept, "failed": failed })))
    })
}

/// The bytes `start..start + len` of `file`; a read error ends the response mid-way, as Node destroys it.
fn range_body(file: PathBuf, start: u64, len: u64) -> Body {
    let stream = futures_util::stream::unfold(Some((file, None::<tokio::fs::File>, len)), move |state| async move {
        let (path, open, left) = state?;
        if left == 0 {
            return None;
        }
        let mut handle = match open {
            Some(handle) => handle,
            None => {
                let opened = async {
                    let mut handle = tokio::fs::File::open(&path).await?;
                    handle.seek(SeekFrom::Start(start)).await?;
                    Ok::<_, std::io::Error>(handle)
                };
                match opened.await {
                    Ok(handle) => handle,
                    Err(e) => return Some((Err(e), None)),
                }
            }
        };
        let mut buf = vec![0; CHUNK.min(left as usize)];
        match handle.read(&mut buf).await {
            Ok(0) => None,
            Ok(n) => {
                buf.truncate(n);
                Some((Ok(Bytes::from(buf)), Some((path, Some(handle), left - n as u64))))
            }
            Err(e) => Some((Err(e), None)),
        }
    });
    Body::from_stream(stream)
}

fn serve_asset(req: &Req, file: PathBuf) -> Response<Body> {
    let Ok(meta) = std::fs::metadata(&file) else {
        return http::empty(404);
    };
    let size = meta.len();
    let ext = file.extension().and_then(|e| e.to_str()).unwrap_or("");
    let mut builder = Response::builder()
        .header("Content-Type", by_ext(ext).map_or("application/octet-stream", |t| t.mime))
        .header("Cache-Control", "public, max-age=31536000, immutable")
        .header("X-Content-Type-Options", "nosniff");
    if ext == "svg" {
        builder = builder.header("Content-Security-Policy", SVG_CSP);
    }
    builder = builder.header("Accept-Ranges", "bytes");
    let range = parse_range(req.header("range").as_deref(), size);
    let (status, start, end) = match range {
        Range::Unsatisfiable => {
            let response =
                builder.status(416).header("Content-Range", format!("bytes */{size}")).header("Content-Length", "0").body(Body::empty());
            return response.unwrap_or_default();
        }
        Range::Span(start, end) => (206, start, end),
        Range::Whole => (200, 0, size.saturating_sub(1)),
    };
    // A zero-size file has no bytes to read: its length is 1 - 0 by the formula, 0 here.
    let len = if size == 0 { 0 } else { end - start + 1 };
    builder = builder.status(status).header("Content-Length", len.to_string());
    if status == 206 {
        builder = builder.header("Content-Range", format!("bytes {start}-{end}/{size}"));
    }
    let body = if req.method == Method::HEAD || size == 0 {
        Body::from_stream(futures_util::stream::empty::<Result<Bytes, Infallible>>())
    } else {
        range_body(file, start, len)
    };
    builder.body(body).unwrap_or_default()
}

/// /api/assets and /api/assets/<id>.
pub async fn handle(app: &App, req: Req) -> std::io::Result<Response<Body>> {
    if req.path == "/api/assets" {
        return match req.method {
            Method::GET => handle_list(app, &req),
            Method::POST => handle_upload(app, req).await,
            _ => Ok(http::empty(405)),
        };
    }
    if req.path == "/api/assets/app-icon" {
        return handle_app_icon(app, req).await;
    }
    if req.path == "/api/assets/clean-up" {
        return handle_clean_up(app, req).await;
    }
    let Some(file) = app.assets.path_of(&req.path["/api/assets/".len()..]) else {
        return Ok(http::empty(404));
    };
    match req.method {
        Method::GET | Method::HEAD => Ok(serve_asset(&req, file)),
        Method::DELETE => handle_delete(app, &req, &file),
        _ => Ok(http::empty(405)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sums_the_entries_of_the_folder_and_is_zero_when_it_is_missing() {
        let dir = tempfile::tempdir().unwrap();
        let assets = Assets::with_max_bytes(dir.path().join("assets"), false, 1000.0);
        assert_eq!(assets.dir_bytes(), 0);
        std::fs::create_dir_all(&assets.dir).unwrap();
        std::fs::write(assets.dir.join("a"), [0u8; 10]).unwrap();
        std::fs::write(assets.dir.join(format!("{TEMP_PREFIX}b.tmp")), [0u8; 5]).unwrap();
        assert_eq!(assets.dir_bytes(), 15);
    }

    /// Looked up one by one (few named, many notes) or from the listing (many named), the answer is the same.
    #[test]
    fn the_notes_say_the_same_looked_up_and_listed() {
        let hash = |n: usize| hex_digest(&n.to_be_bytes());
        let dir = tempfile::tempdir().unwrap();
        let assets = Assets::with_max_bytes(dir.path().join("assets"), false, 1000.0);
        let gone = |named: &[usize]| {
            let gone = assets.gone(|| named.iter().map(|n| hash(*n)).collect());
            (gone.missing, gone.unchecked)
        };
        let sorted = |named: &[usize]| {
            let mut all: Vec<String> = named.iter().map(|n| hash(*n)).collect();
            all.sort();
            all
        };
        assert_eq!(gone(&[1, 2]), (vec![], false), "no notes folder is no note");
        std::fs::create_dir_all(&assets.dir).unwrap();
        for n in 0..100 {
            std::fs::write(assets.dir.join(format!("{}.png", hash(n))), "").unwrap();
            assets.remove(&format!("{}.png", hash(n))).unwrap();
        }
        // 5 was sent again
        std::fs::write(assets.dir.join(format!("{}.png", hash(5))), "").unwrap();
        assert_eq!(gone(&[5, 7, 200]), (sorted(&[7]), false), "looked up");
        let many: Vec<usize> = (0..300).collect();
        assert_eq!(gone(&many), (sorted(&(0..100).filter(|n| *n != 5).collect::<Vec<_>>()), false), "listed");
        assert_eq!(gone(&[]), (vec![], false));

        // A listing that breaks off part way is no answer, and neither is one of the stored files that can't be made.
        let broken = crate::store_folder::fault::fail(crate::store_folder::fault::Op::Entry, &hash(50));
        let (missing, unchecked) = gone(&many);
        assert!(unchecked && missing.len() == 299 && !missing.contains(&hash(5)), "all but the one the store has");
        drop(broken);
        std::fs::remove_dir_all(&assets.dir).unwrap();
        std::fs::write(&assets.dir, "").unwrap();
        assert_eq!(gone(&[5, 7, 200]), (sorted(&[5, 7]), true));
        assert_eq!(gone(&[200]), (vec![], false), "no note names it");
    }

    #[test]
    fn an_app_icon_is_read_for_this_computer_only_whatever_uploads_allow() {
        let json = Some("application/json; charset=utf-8");
        assert_eq!(app_icon_refusal(false, Some("1"), json).map(|r| r.status), Some(403));
        assert_eq!(app_icon_refusal(true, None, json).map(|r| r.status), Some(403));
        assert_eq!(app_icon_refusal(true, Some("1"), Some("text/plain")).map(|r| r.status), Some(415));
        assert_eq!(app_icon_refusal(true, Some("1"), json), None);
    }

    #[test]
    fn stores_bytes_by_content_within_the_quota() {
        let dir = tempfile::tempdir().unwrap();
        let assets = Assets::with_max_bytes(dir.path().join("assets"), false, 10.0);
        let id = assets.store_bytes(b"abc", "png").unwrap().unwrap();
        assert_eq!(id, format!("{}.png", hex_digest(b"abc")));
        assert_eq!(assets.store_bytes(b"abc", "png").unwrap().unwrap(), id);
        assert_eq!(assets.store_bytes(&[0u8; 8], "png").unwrap().map_err(|r| r.status), Err(507));
    }
}

// The config store: DATA_DIR/config.json, stored as the studio sends it; its version, which open pages
// compare to decide when to reload; the Settings patches (PATCH /api/config/settings), numbered so a Studio push built
// before one landed gets it applied again; and the config event stream.
//
// GET/POST /api/config, GET/PATCH /api/config/settings, /events/config.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use axum::body::{Body, Bytes};
use axum::http::{Method, Response};
use serde_json::Value;
use sha2::{Digest, Sha256};
use tokio::sync::mpsc;

use crate::assets::newly_gone_in_config;
use crate::canvases::{referenced_canvas_ids, CanvasStore};
use crate::config_guard::{version_backup_name, version_refusal};
use crate::config_settings::{apply_settings_patch, reapply_settings, SettingsEntry};
use crate::http::{self, Req};
use crate::request_guard::{config_write_refusal, Refusal};
use crate::{js, json, sse, store, App};

pub const MAX_CONFIG_BYTES: usize = 5 * 1024 * 1024;
/// A Settings window patch: a few keys.
pub const MAX_SETTINGS_BYTES: usize = 16 * 1024;
const SETTINGS_LOG_MAX: usize = 50;

// Stable across restarts. The stream version also changes on Settings patches and
// is reconstructed from the file timestamp, so it cannot identify a draft's base.
fn config_base(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

/// A committed Settings patch, kept for replay, with the base of the copy it was applied to and of the one it made: a
/// Studio that holds the first and takes the patch holds the second.
struct Logged {
    entry: SettingsEntry,
    from: String,
    to: String,
    /// A whole-config save replaced the copy since: a push built on `from` is no longer only Settings patches behind.
    replaced: bool,
}

struct State {
    /// Bumped on every save: a ms clock value, the file's mtime at start.
    version: i64,
    /// The newest committed Settings patch's revision; starts at the clock so a restart never numbers below what a
    /// still-open Studio saw. One per committed patch, so the revisions in the log follow one another.
    settings_rev: i64,
    /// The newest committed patches, oldest first: what a push built before them gets again, and (by their bases) which
    /// older copies such a push may be built on. One structure, so an eviction drops both at once.
    settings_log: Vec<Logged>,
    listeners: BTreeMap<u64, mpsc::UnboundedSender<Bytes>>,
    next_listener: u64,
}

/// What runs after a config save (the control and alerts modules re-read the config), in registration order.
type SavedHook = Box<dyn Fn() + Send + Sync>;

pub struct ConfigStore {
    file: PathBuf,
    state: Mutex<State>,
    on_saved: Mutex<Vec<SavedHook>>,
}

impl ConfigStore {
    pub fn load(file: &Path) -> Arc<Self> {
        let version = std::fs::metadata(file)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_millis() as i64);
        let state = State { version, settings_rev: now_ms(), settings_log: Vec::new(), listeners: BTreeMap::new(), next_listener: 0 };
        Arc::new(Self { file: file.to_path_buf(), state: Mutex::new(state), on_saved: Mutex::new(Vec::new()) })
    }

    pub fn file(&self) -> &Path {
        &self.file
    }

    pub fn version(&self) -> i64 {
        self.state.lock().unwrap().version
    }

    /// Runs `work` with no config save (nor the migration backup it makes) meanwhile. A clean up runs in it, and so does
    /// every other write that can name an asset (My library's, a canvas's): none can land between the clean up's look at what
    /// is used and its deletes. `work` must not save the config.
    pub fn between_saves<T>(&self, work: impl FnOnce() -> T) -> T {
        let _state = self.state.lock().unwrap();
        work()
    }

    /// Runs `hook` after every save, once the config event is out.
    pub fn on_saved(&self, hook: impl Fn() + Send + Sync + 'static) {
        self.on_saved.lock().unwrap().push(Box::new(hook));
    }

    /// The parsed config, or `None` when it is missing or unreadable.
    pub fn read(&self) -> Option<Value> {
        store::read_json(&self.file)
    }

    fn event(state: &State) -> Bytes {
        sse::event(&json::stringify(&serde_json::json!({ "version": state.version, "settingsRev": state.settings_rev })))
    }

    /// Writes `text` as the config, then (only once it is written) applies `commit` to the state, bumps the version and
    /// tells every config stream and hook. A failed write leaves the state as it was: no revision, log entry or event.
    fn save(&self, state: &mut State, text: &str, commit: impl FnOnce(&mut State)) -> std::io::Result<()> {
        store::write_atomic(&self.file, text.as_bytes())?;
        commit(state);
        state.version = now_ms().max(state.version + 1);
        let event = Self::event(state);
        state.listeners.retain(|_, tx| tx.send(event.clone()).is_ok());
        for hook in self.on_saved.lock().unwrap().iter() {
            hook();
        }
        Ok(())
    }

    /// A config stream's receiver, its first event (the version now) already queued, and the registration to drop.
    fn listen(self: &Arc<Self>) -> (mpsc::UnboundedReceiver<Bytes>, Listener) {
        let (tx, rx) = mpsc::unbounded_channel();
        let mut state = self.state.lock().unwrap();
        let _ = tx.send(Self::event(&state));
        let id = state.next_listener;
        state.next_listener += 1;
        state.listeners.insert(id, tx);
        (rx, Listener { store: Arc::clone(self), id })
    }
}

/// A config stream's place in the listeners; dropped with the stream.
struct Listener {
    store: Arc<ConfigStore>,
    id: u64,
}

impl Drop for Listener {
    fn drop(&mut self) {
        self.store.state.lock().unwrap().listeners.remove(&self.id);
    }
}

fn refused(refusal: Refusal) -> Response<Body> {
    http::text(refusal.status, refusal.message)
}

/// GET → the stored bytes; POST → saved verbatim (the only write), behind the edit guards and the downgrade guard.
pub async fn handle_config(app: &App, mut req: Req) -> std::io::Result<Response<Body>> {
    let config = &app.config;
    if req.method == Method::GET {
        let state = config.state.lock().unwrap();
        if !config.file.exists() {
            return Ok(http::empty(404));
        }
        let bytes = std::fs::read(&config.file)?;
        let rev = state.settings_rev;
        drop(state);
        // X-Settings-Rev goes first, as Node sets it before the others.
        let response = Response::builder()
            .status(200)
            .header("X-Settings-Rev", rev)
            .header("X-Config-Base", config_base(&bytes))
            .header("Content-Type", http::JSON_TYPE)
            .header("Cache-Control", "no-store")
            .body(http::chunked(bytes))
            .unwrap_or_default();
        return Ok(response);
    }
    if req.method != Method::POST {
        return Ok(http::empty(405));
    }
    if let Some(response) = app.refuse_remote_edit(&req) {
        return Ok(response);
    }
    if let Some(refusal) = config_write_refusal(req.header("content-type").as_deref(), req.header("x-dashboard-config").as_deref()) {
        return Ok(refused(refusal));
    }
    let Ok(mut body) = req.read_body(MAX_CONFIG_BYTES).await else {
        return Ok(http::closing(http::empty(413)));
    };
    // Must be the config object itself, so a stray client can't clobber it.
    let Some(parsed) = json::parse(&body).filter(Value::is_object) else {
        return Ok(http::text(400, "expected a config object"));
    };
    let mut state = config.state.lock().unwrap();
    // The base is the hash of the bytes as stored, as the GET sends it; the text is for reading the version.
    let stored = if config.file.exists() { Some(std::fs::read(&config.file)?) } else { None };
    let stored_base = stored.as_deref().map(config_base);
    let stored_text = stored.as_deref().map(|bytes| String::from_utf8_lossy(bytes).into_owned());
    // An older build must not overwrite a config a newer one saved.
    if let Some(refusal) = stored_text.as_deref().and_then(|text| version_refusal(text, &parsed)) {
        return Ok(refused(refusal));
    }
    let backup = stored_text.as_deref().and_then(|text| version_backup_name(text, &parsed));
    // A push built before a Settings patch landed gets that patch again.
    let known_rev = req.header("x-settings-rev").map_or(f64::NAN, |v| js::string_to_number(&v));
    let replayed: Vec<SettingsEntry> =
        state.settings_log.iter().map(|logged| &logged.entry).filter(|entry| entry.rev as f64 > known_rev).cloned().collect();
    if !replayed.is_empty() {
        body = json::stringify(&reapply_settings(parsed, &replayed, known_rev));
    }
    // The retry of a save already written (its answer was lost) writes the same bytes again.
    let same = stored_base.as_deref() == Some(config_base(body.as_bytes()).as_str());
    // Compare and replace under the same lock. Legacy clients and explicit
    // Reset everything still write without a precondition.
    if let Some(base) = req.header("x-config-base") {
        // A base names bytes, and a setting changed and changed back gives the same bytes again. So it stands for the
        // push's own copy only when the push holds the revision its base was at. One that holds another (it took changes
        // past its base, or lacks some its base has) also needs every change since that revision to still be in the log,
        // where it was just applied again; after a restart it is not, and the push may hold an older setting.
        let base_rev = req.header("x-config-base-rev").map_or(known_rev, |v| js::string_to_number(&v));
        let level = known_rev.is_nan() || base_rev == known_rev;
        let kept = known_rev <= state.settings_rev as f64 && known_rev >= state.settings_rev as f64 - state.settings_log.len() as f64;
        let current = base == stored_base.as_deref().unwrap_or("empty") && (level || kept);
        // Only Settings patches behind: the base is one a logged patch was applied to, and the revision the push holds
        // is at least the one that base was read at and no newer than the server's.
        let lineage = known_rev.is_finite()
            && known_rev <= state.settings_rev as f64
            && state
                .settings_log
                .iter()
                .any(|logged| !logged.replaced && logged.from == base && known_rev >= (logged.entry.rev - 1) as f64);
        if !(current || same || lineage) {
            return Ok(http::text(412, "another editor saved this config; reload before editing"));
        }
    }
    // Every canvasRef must name a file in the canvas store, or its zone would save blank.
    let canvases = CanvasStore::new(&app.cfg.data_dir.join("canvases"));
    let missing: Vec<String> = referenced_canvas_ids(&body).unwrap_or_default().into_iter().filter(|id| !canvases.has(id)).collect();
    if !missing.is_empty() {
        let first: Vec<&str> = missing.iter().take(5).map(String::as_str).collect();
        return Ok(http::text(422, format!("canvas files missing from the store: {}", first.join(", "))));
    }
    // An image a clean up (or someone) deleted while this save was on its way, or while its edit waited: told, not written.
    if let Some(gone) = newly_gone_in_config(app, &body, stored_text.as_deref()) {
        if req.header("x-accept-missing") != Some(gone.token()) {
            return Ok(gone.answer());
        }
    }
    // A save that raises the version keeps the file it replaces, once: an older build can't save over it any more.
    // First wins: an existing backup is never overwritten, so after a restore of the older file and a second raise
    // the backup is still the file of the first raise (it may differ from the restored one).
    let backup = backup.map(|name| config.file.with_file_name(name));
    if let Some(path) = &backup {
        // Copied beside it, then renamed: a copy cut short never stands in for the backup.
        if !path.exists() {
            let partial = path.with_extension("json.tmp");
            std::fs::copy(&config.file, &partial)?;
            crate::fs_retry::rename(&partial, path)?;
        }
    }
    // A whole-config save: no older copy is only Settings patches behind any more. One that writes the stored bytes again
    // replaces nothing, or the studio's next edit would be refused over its own retry.
    config.save(&mut state, &body, |state| {
        if !same {
            state.settings_log.iter_mut().for_each(|logged| logged.replaced = true);
        }
    })?;
    // The studio's update message says where the backup is.
    let mut answer = serde_json::json!({ "ok": true, "version": state.version });
    if let Some(path) = backup {
        answer["backup"] = Value::String(path.display().to_string());
    }
    // What was applied again: the file now holds it and the client's copy does not, so the client takes it with the new
    // base. Without it, a copy or a draft under that base would pass for the file and put the old settings back.
    if !replayed.is_empty() {
        answer["replayed"] = replayed.iter().map(|entry| serde_json::json!({ "rev": entry.rev, "patch": entry.patch })).collect();
    }
    let mut response = http::json(200, &answer);
    response.headers_mut().insert("X-Config-Base", config_base(body.as_bytes()).parse().unwrap());
    // The revision whose patches the saved file holds: all of them were applied again when the push named a revision,
    // and none were wanted when it named none (a first save or Reset everything), so a client may take it as its own then.
    response.headers_mut().insert("X-Settings-Rev", state.settings_rev.into());
    Ok(response)
}

/// GET `?since=<rev>` → the Settings patches after that revision; PATCH → a patch merged into the saved config.
pub async fn handle_settings(app: &App, mut req: Req) -> std::io::Result<Response<Body>> {
    let config = &app.config;
    if req.method == Method::GET {
        let since = req.query("since").filter(|s| !s.is_empty()).map_or(f64::NAN, |s| js::string_to_number(&s));
        if !since.is_finite() {
            return Ok(http::text(400, "expected ?since=<revision>"));
        }
        let state = config.state.lock().unwrap();
        let patches: Vec<Value> = state
            .settings_log
            .iter()
            .filter(|logged| logged.entry.rev as f64 > since)
            .map(|Logged { entry, from, to, .. }| serde_json::json!({ "rev": entry.rev, "patch": entry.patch, "from": from, "to": to }))
            .collect();
        return Ok(http::json(200, &serde_json::json!({ "settingsRev": state.settings_rev, "patches": patches })));
    }
    if req.method.as_str() != "PATCH" {
        return Ok(http::empty(405));
    }
    if let Some(response) = app.refuse_remote_edit(&req) {
        return Ok(response);
    }
    if let Some(refusal) = config_write_refusal(req.header("content-type").as_deref(), req.header("x-dashboard-config").as_deref()) {
        return Ok(refused(refusal));
    }
    let Ok(body) = req.read_body(MAX_SETTINGS_BYTES).await else {
        return Ok(http::closing(http::empty(413)));
    };
    let Some(patch) = json::parse(&body) else {
        return Ok(http::text(400, "expected a settings patch"));
    };
    let mut state = config.state.lock().unwrap();
    if !config.file.exists() {
        return Ok(http::text(404, "no config saved yet"));
    }
    let previous = std::fs::read(&config.file)?;
    let merged = match apply_settings_patch(&json::parse(&String::from_utf8_lossy(&previous)).unwrap_or(Value::Null), &patch) {
        Ok(merged) => merged,
        Err(refusal) => return Ok(refused(refusal)),
    };
    // Prepared here, published by `save` only once the file is written: a failed write numbers nothing, logs nothing
    // and evicts nothing. Published before the event, so it names this revision.
    let rev = state.settings_rev + 1;
    let text = json::stringify(&merged);
    let (from, to) = (config_base(&previous), config_base(text.as_bytes()));
    let logged = Logged { entry: SettingsEntry { rev, patch }, from: from.clone(), to: to.clone(), replaced: false };
    config.save(&mut state, &text, |state| {
        state.settings_rev = rev;
        state.settings_log.push(logged);
        if state.settings_log.len() > SETTINGS_LOG_MAX {
            state.settings_log.remove(0);
        }
    })?;
    Ok(http::json(200, &serde_json::json!({ "ok": true, "version": state.version, "settingsRev": rev, "from": from, "to": to })))
}

/// The config stream: the version and the newest Settings revision now, then after each save.
pub fn handle_events(app: &App) -> Response<Body> {
    let (rx, listener) = app.config.listen();
    let client = app.debug.sse_open("config");
    sse::response(rx, app.shutdown.clone(), Box::new((listener, client)))
}

// Widget QA's channel to an agent session on this machine: what the owner sends from `?qa`, the open page's command relay, and
// The agent's proposals to mark a note fixed. The session reaches it over MCP (qa_mcp.rs); the page over the routes below
// (src/qa/page/channel.ts), each with the notes' guards (qa_notes.rs `page_refusal`): debug mode only, this machine only, no
// cross-site request, `X-QA-Notes: 1` on every request, and a body as JSON, capped.
//
// - Inbox: what the owner sends (`{ text, context }`, the context the page's Copy for agent block), kept in DATA_DIR/qa-inbox.json:
//   the last 50, each at most 32 KB. The agent reads it with `qa_inbox`, a few at a time, which marks what it returned read.
// - Relay: the open page holds GET /api/qa/events, which carries the commands (`{ type: "command", id, tool, args }`), each MCP call as
//   it starts and ends (`activity`) and the proposals as they change. A page is a browser tab, or the desktop app's QA window
//   (`?role=window`, src-tauri/src/qa_window.rs). Every command, a capture too (`CAPTURES`: `qa_shot`, a proposal's after images), goes
//   to the tab that connected last, the one the owner is using, and to the QA window only when no tab is open: the page that was
//   driven (`qa_open`) is the page that is shot and proved. A tab of the app cannot capture itself, so it asks for each picture
//   (POST /api/qa/capture `{ frameKey, search, tweaks?, timeoutMs? }`, `capture_in_window`): the QA window is opened or woken, brought
//   to the tab's address and the frame's tweaks (`qa_capture`), and takes the frame there; the tab stays the page the agent drives, and a
//   proof's diff, before and after, stays the tab's. The hello says whether the server can (`windowCapture`: the app set its `QaHost`).
//   With no page open, the app (`QaHost`) is asked to open its window hidden and the call waits for it (`OPEN_WAIT`); the window, which
//   sleeps when hidden and idle, is woken before each command. The page answers a command with
//   POST /api/qa/results `{ id, ok, result | error }`, from the page alone (`page_only`, as a confirm); a call waits at most `WAIT`
//   (`CAPTURE_WAIT` for a capture, which takes a browser's start and a frame at a time under `npm run dev`; `set_wait` sets both),
//   its command says until when (`expiresAt`, ms: the page gives what it has by then), and it fails at once when its page goes.
//   At most `PAGES_MAX` pages hold a stream; another one ends the oldest's.
// - Proposals: `qa_resolve` asks for a note to be marked fixed (DATA_DIR/qa-proposals.json, at most 50; one whose note is gone or fixed is
//   dropped when the proposals are read, a page connects, or a note is written). It is stored with the note as it
//   is then, which must exist and be open. The agent proposes; the owner confirms in the page (the notes store marks the note fixed if it is
//   still the note proposed on, 409 if it changed) or rejects, and either way the proposal goes. When it is made, the page is asked
//   for its proof (`qa_proof`: an after image of each frame the note is on, and what changed since the note), kept on it as `proof`
//   (`{ none }` when no page could give it). A confirm or reject must come from a
//   page: `Sec-Fetch-Site: same-origin` and a local `Origin`, which a plain HTTP client does not send. A local program that forges both
//   headers gets through: the gate keeps an agent's ordinary tools from confirming its own proposal, not a determined local process.
//
// Both files are written whole (`store::write_atomic`) under one lock, and every event about them is sent under it too, so the pages
// hear of the changes in the order they were made; a file that does not read as its shape starts over empty.
//
// GET  /api/qa/inbox       → 200 `{ items: [{ id, text, context, at, read }] }`, oldest first
// POST /api/qa/inbox       `{ text, context }` → 200 the item
// GET  /api/qa/events      → the page's stream (`?role=window`: the QA window's); its first event `{ type: "hello", proposals, activity, lastCall }`,
//                            then `command`, `activity`, `proposals` and `proof` (a proposal's, once the page has given it)
// POST /api/qa/results     `{ id, ok, result | error }` → 204; 404 for a command no call waits on now
// POST /api/qa/capture     `{ frameKey, search, tweaks?, timeoutMs? }` → 200 `{ png, width, height, dpr, path }` (png: base64), taken
//                          in the app's QA window; 503 where there is none
// GET  /api/qa/proposals   → 200 `{ proposals }`
// POST /api/qa/proposals   `{ id, action: "confirm" | "reject" }` → 200 `{ proposals, notes? }` (confirm: the notes file after it)

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use axum::body::{Body, Bytes};
use axum::http::{Method, Response};
use serde_json::{json, Map, Value};
use tokio::sync::{mpsc, oneshot, Notify};

use crate::config::now_ms;
use crate::http::{self, Req};
use crate::qa_images::is_hash;
use crate::qa_notes::{is_accept_key, is_note_key, is_widget_id, page_only, page_refusal, QaNotes, Route};
use crate::request_guard::Refusal;
use crate::{sse, store, App};

pub const INBOX_FILE: &str = "qa-inbox.json";
pub const PROPOSALS_FILE: &str = "qa-proposals.json";
/// The most items the inbox keeps (the oldest go first) and the largest one, as JSON.
pub const INBOX_MAX: usize = 50;
pub const ITEM_MAX_BYTES: usize = 32 * 1024;
/// The most proposals waiting at once, and the longest message (characters).
pub const PROPOSALS_MAX: usize = 50;
pub const MESSAGE_MAX: usize = 2000;
/// The largest result a page posts (a screen's findings, every one; a picture the QA window takes for a tab, 1 MB as base64).
pub const RESULT_MAX_BYTES: usize = 2 * 1024 * 1024;
/// The largest ask for a picture in the QA window: its address and the frame's tweaks (src/qa/capture/overlay.ts).
const CAPTURE_ASK_MAX_BYTES: usize = 64 * 1024;
/// What a tab is told where the server has no QA window to take its picture in.
pub const NO_WINDOW: &str =
    "no image here: the desktop app takes a tab's pictures on its own on Windows; elsewhere, run the repro command in the repo";
const SMALL_BODY: usize = 4 * 1024;
/// How long a relayed call waits for the page (the page's own waits stay under it: src/qa/page/index.tsx `RELAY_MS`).
pub const WAIT: Duration = Duration::from_secs(20);
/// How many of the latest calls a page that connects is told of.
const ACTIVITY_KEPT: usize = 8;
/// The most pages holding a stream at once.
pub const PAGES_MAX: usize = 8;
/// What one `qa_inbox` call returns at most: items, and bytes of them as JSON.
pub const TAKE_MAX: usize = 8;
pub const TAKE_MAX_BYTES: usize = 64 * 1024;
/// The longest text of an argument the activity feed repeats (characters).
const SHOWN_MAX: usize = 200;
/// How long a call with no page open waits for the QA window the app opens for it.
pub const OPEN_WAIT: Duration = Duration::from_secs(15);
/// The tools that capture a frame, each a frame at a time.
pub const CAPTURES: [&str; 2] = ["qa_shot", "qa_proof"];
/// How long a capture waits for the page: sized for the Playwright path under `npm run dev` (a cold browser start, then a navigation
/// and a shot a frame, up to 8 frames). The page answers by `expiresAt` with the frames it has taken and why it left the rest out.
pub const CAPTURE_WAIT: Duration = Duration::from_secs(60);
/// The largest proof kept on a proposal (bytes, as JSON); past it its diff is left out, then the proof itself. At most this many
/// frames, `PROOF_TEXT_MAX` characters in a text of it.
pub const PROOF_MAX_BYTES: usize = 32 * 1024;
pub const PROOF_FRAMES_MAX: usize = 8;
const PROOF_TEXT_MAX: usize = 300;
pub const NO_PAGE: &str = "Open Widget QA (Settings > Diagnostics, or ?qa) and try again.";
pub const PAGE_GONE: &str = "The Widget QA page closed before it answered. Open Widget QA (Settings > Diagnostics, or ?qa) and try again.";

const ROUTE: Route = Route {
    name: "qa",
    off: "Widget QA's agent channel is on in debug mode only: turn it on in Settings > Diagnostics.",
    methods: "GET or POST",
};

/// Why a call failed: its message, for the MCP client.
pub type Failed = String;

/// What a page is: a browser tab, or the desktop app's QA window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Tab,
    Window,
}

impl Role {
    /// The role a page's stream asks for (`?role=window`); anything else is a tab.
    pub fn of(search: &str) -> Role {
        let window = url::form_urlencoded::parse(search.trim_start_matches('?').as_bytes()).any(|(k, v)| k == "role" && v == "window");
        if window {
            Role::Window
        } else {
            Role::Tab
        }
    }
}

/// The desktop app's side of its QA window (src-tauri/src/qa_window.rs). The server runs in the app, so these are calls in the
/// process; the browser-only server has none, and a call with no page open fails at once there.
pub trait QaHost: Send + Sync {
    /// Opens the QA window, hidden, unless it is open.
    fn open(&self);
    /// A command is about to go to the window: wake it if it sleeps, and count it as used now.
    fn wake(&self);
}

/// The page a command goes to among those open (`(role, connected)`, the one connected last at the end): the last tab, then the
/// window. A capture is no different: the page that was driven is the page that is shot; a tab takes its pictures through the window
/// (`capture_in_window`). None open: `None`.
pub fn target_of(pages: &[Role]) -> Option<usize> {
    let last = |role: Role| pages.iter().rposition(|r| *r == role);
    last(Role::Tab).or_else(|| last(Role::Window))
}

/// The open pages and the calls waiting on them.
#[derive(Default)]
struct Relay {
    /// Each open page's stream, the one connected last at the end.
    pages: Vec<(u64, Role, mpsc::UnboundedSender<Bytes>)>,
    next: u64,
    /// Each call waiting: the page it was sent to, and where its answer goes.
    pending: HashMap<String, (u64, oneshot::Sender<Result<Value, Failed>>)>,
    activity: VecDeque<Value>,
    last_call: Option<i64>,
}

impl Relay {
    fn tell_all(&mut self, event: &Value) {
        let bytes = sse::event(&crate::json::stringify(event));
        self.pages.retain(|(_, _, tx)| tx.send(bytes.clone()).is_ok());
    }
}

/// The inbox, the proposals and the relay to the open page.
pub struct QaChannel {
    inbox: PathBuf,
    proposals: PathBuf,
    write: Mutex<()>,
    relay: Arc<Mutex<Relay>>,
    /// How long a relayed call waits, ms (`WAIT`; a test sets less), and a capture (`CAPTURE_WAIT`).
    wait_ms: AtomicU64,
    capture_ms: AtomicU64,
    /// The app's QA window, when the server runs in the app.
    host: Mutex<Option<Arc<dyn QaHost>>>,
    /// Told when a page connects, so a call waiting for the window it asked for goes on.
    connected: Notify,
}

/// A page's place on the relay: it leaves when its stream ends.
struct Registered {
    relay: Arc<Mutex<Relay>>,
    id: u64,
}

impl Drop for Registered {
    /// The page leaves, and each call waiting on it fails at once.
    fn drop(&mut self) {
        let mut relay = self.relay.lock().unwrap_or_else(PoisonError::into_inner);
        relay.pages.retain(|(id, _, _)| *id != self.id);
        let gone: Vec<String> = relay.pending.iter().filter(|(_, (page, _))| *page == self.id).map(|(id, _)| id.clone()).collect();
        for id in gone {
            if let Some((_, tx)) = relay.pending.remove(&id) {
                let _ = tx.send(Err(PAGE_GONE.into()));
            }
        }
    }
}

/// A call's place among those waiting: it leaves when the call ends, answered, timed out or dropped (its MCP client went away).
struct Waiting<'a> {
    relay: &'a Arc<Mutex<Relay>>,
    id: String,
}

impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        self.relay.lock().unwrap_or_else(PoisonError::into_inner).pending.remove(&self.id);
    }
}

/// A wait as its message says it: `20 s`, or `300 ms` under a second.
pub fn wait_text(wait: Duration) -> String {
    if wait >= Duration::from_secs(1) {
        format!("{} s", wait.as_secs())
    } else {
        format!("{} ms", wait.as_millis())
    }
}

/// An MCP call's arguments as the activity feed repeats them: each text cut at `SHOWN_MAX` characters, a list at 10 items.
pub fn shown_args(args: &Value) -> Value {
    match args {
        Value::String(s) if s.chars().count() > SHOWN_MAX => Value::String(format!("{}…", s.chars().take(SHOWN_MAX).collect::<String>())),
        Value::Array(items) => Value::Array(items.iter().take(10).map(shown_args).collect()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, v)| (k.clone(), shown_args(v))).collect()),
        other => other.clone(),
    }
}

/// Why a confirm or reject is not the owner's, on the page; allowed: `None`. Only a page sends `Sec-Fetch-Site: same-origin` and an
/// `Origin` (`page_refusal` has checked it is local); a plain HTTP client sends neither. The top of this file says what it does not stop.
pub fn owner_refusal(site: Option<&str>, origin: Option<&str>) -> Option<Refusal> {
    page_only(site, origin, "qa: a proposal is confirmed or rejected in the Widget QA page")
}

fn read_list(file: &Path) -> Vec<Value> {
    store::read_json(file).and_then(|v| v.as_array().cloned()).unwrap_or_default()
}

fn write_list(file: &Path, items: &[Value]) -> Result<(), Failed> {
    let text = format!("{}\n", serde_json::to_string_pretty(items).unwrap_or_else(|_| "[]".into()));
    let name = file.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    store::write_atomic(file, text.as_bytes()).map_err(|e| format!("{name} could not be written: {}", e.kind()))
}

/// The keys of `o` that are not in `known`.
pub fn unknown_keys(o: &Map<String, Value>, known: &[&str]) -> Vec<String> {
    o.keys().filter(|k| !known.contains(&k.as_str())).cloned().collect()
}

/// A tab's ask for a picture in the QA window as it is relayed (`qa_capture`); what is wrong with it otherwise. The frame's key, the
/// tab's own `?qa` address, the frame's tweaks as src/qa/capture/overlay.ts writes them (`overlayProblem`'s rules), and the time it has.
pub fn capture_ask_of(body: &Value) -> Result<Value, Failed> {
    let o = body.as_object().ok_or("send { frameKey, search, tweaks?, timeoutMs? }")?;
    if let Some(extra) = unknown_keys(o, &["frameKey", "search", "tweaks", "timeoutMs"]).first() {
        return Err(format!("unknown field {extra}"));
    }
    let key = o.get("frameKey").and_then(Value::as_str).filter(|k| crate::qa_mcp::is_name(k, 160, &['@', ':']) && k.contains('@'));
    let key = key.ok_or("frameKey is a frame's key (CodingAgents@4x6)")?;
    let search = o.get("search").and_then(Value::as_str).unwrap_or_default();
    let ours = (search == "?qa" || search.starts_with("?qa&")) && search.len() <= 2000 && !search.chars().any(char::is_control);
    if !ours {
        return Err("search is the page's ?qa address".into());
    }
    let mut ask = json!({ "frameKey": key, "search": search });
    if let Some(tweaks) = o.get("tweaks") {
        let entry_ok = |e: &Value| {
            e.as_object().is_some_and(|e| {
                e.len() == 3
                    && e.get("path")
                        .and_then(Value::as_array)
                        .is_some_and(|p| p.len() <= 64 && p.iter().all(|i| i.as_u64().is_some_and(|i| i < 10_000)))
                    && e.get("part").and_then(Value::as_str).is_some_and(|p| !p.is_empty() && p.chars().count() <= 120)
                    && e.get("style").and_then(Value::as_str).is_some_and(|s| s.chars().count() <= 2000)
            })
        };
        if !tweaks.as_array().is_some_and(|t| t.len() <= 24 && t.iter().all(entry_ok)) {
            return Err("tweaks is a list of at most 24 { path, part, style }".into());
        }
        ask["tweaks"] = tweaks.clone();
    }
    if let Some(ms) = o.get("timeoutMs") {
        let ms = ms.as_u64().filter(|ms| (1_000..=CAPTURE_WAIT.as_millis() as u64).contains(ms)).ok_or("timeoutMs is 1000 to 60000")?;
        ask["timeoutMs"] = ms.into();
    }
    Ok(ask)
}

/// Most notes an item points at: `qa_inbox` attaches what each holds besides its text (anchor, markup, pictures).
pub const ITEM_NOTES_MAX: usize = 12;

/// `{ widget, key }`, a note the item is about: a widget id and a span, a view or `*` (an accepted finding is no note).
fn note_ref(v: &Value) -> Option<Value> {
    let o = v.as_object().filter(|o| o.len() == 2)?;
    let (widget, key) = (o.get("widget")?.as_str()?, o.get("key")?.as_str()?);
    (is_widget_id(widget) && is_note_key(key) && !is_accept_key(key)).then(|| json!({ "widget": widget, "key": key }))
}

/// A sent item from the page's body; what is wrong with it: the message.
pub fn inbox_item(body: &Value) -> Result<Value, Failed> {
    let Some(o) = body.as_object() else { return Err("send { text, context }".into()) };
    if let Some(extra) = unknown_keys(o, &["text", "context", "notes"]).first() {
        return Err(format!("unknown field {extra}"));
    }
    let notes: Vec<Value> = match o.get("notes") {
        None => Vec::new(),
        Some(Value::Array(list)) if list.len() <= ITEM_NOTES_MAX => list
            .iter()
            .map(note_ref)
            .collect::<Option<_>>()
            .ok_or_else(|| format!("notes is a list of up to {ITEM_NOTES_MAX} {{ widget, key }}"))?,
        Some(_) => return Err(format!("notes is a list of up to {ITEM_NOTES_MAX} {{ widget, key }}")),
    };
    let field = |k: &str| match o.get(k) {
        None => Ok(String::new()),
        Some(Value::String(s)) => Ok(s.trim().to_string()),
        Some(_) => Err(format!("{k} is not text")),
    };
    let (text, context) = (field("text")?, field("context")?);
    if text.is_empty() && context.is_empty() {
        return Err("nothing to send".into());
    }
    let mut item = json!({ "id": uuid::Uuid::new_v4().to_string(), "text": text, "context": context, "at": now_ms(), "read": false });
    if !notes.is_empty() {
        item["notes"] = Value::Array(notes);
    }
    let bytes = crate::json::stringify(&item).len();
    if bytes > ITEM_MAX_BYTES {
        return Err(format!("the item is {bytes} bytes, over {ITEM_MAX_BYTES}"));
    }
    Ok(item)
}

/// A proposal from `qa_resolve`'s arguments, checked; what is wrong with them: the message.
pub fn proposal_of(args: &Map<String, Value>) -> Result<Value, Failed> {
    if let Some(extra) = unknown_keys(args, &["widget", "span", "noteId", "message"]).first() {
        return Err(format!("unknown argument {extra}"));
    }
    let text = |k: &str| args.get(k).and_then(Value::as_str).ok_or_else(|| format!("{k} is required, as text"));
    let (widget, span, note_id, message) = (text("widget")?, text("span")?, text("noteId")?, text("message")?.trim());
    if !is_widget_id(widget) {
        return Err(format!("{widget} is not a widget id"));
    }
    if !is_note_key(span) {
        return Err(format!("{span} is not a span (2x1), a view (view:gauge) or *"));
    }
    if note_id.is_empty() || note_id.len() > 64 || !note_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("noteId is not a note's id (a finding's id, note-1a2b3c4d)".into());
    }
    if message.is_empty() || message.chars().count() > MESSAGE_MAX {
        return Err(format!("message takes 1 to {MESSAGE_MAX} characters"));
    }
    Ok(json!({
        "id": uuid::Uuid::new_v4().to_string(),
        "noteKey": { "widget": widget, "span": span, "noteId": note_id },
        "message": message,
        "at": now_ms(),
    }))
}

impl QaChannel {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            inbox: data_dir.join(INBOX_FILE),
            proposals: data_dir.join(PROPOSALS_FILE),
            write: Mutex::new(()),
            relay: Arc::new(Mutex::new(Relay::default())),
            wait_ms: AtomicU64::new(WAIT.as_millis() as u64),
            capture_ms: AtomicU64::new(CAPTURE_WAIT.as_millis() as u64),
            host: Mutex::new(None),
            connected: Notify::new(),
        }
    }

    /// The app's QA window: opened when a call finds no page open, woken before each command that goes to it.
    pub fn set_host(&self, host: Arc<dyn QaHost>) {
        *self.host.lock().unwrap_or_else(PoisonError::into_inner) = Some(host);
    }

    fn host(&self) -> Option<Arc<dyn QaHost>> {
        self.host.lock().unwrap_or_else(PoisonError::into_inner).clone()
    }

    fn relay(&self) -> MutexGuard<'_, Relay> {
        self.relay.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn held(&self) -> MutexGuard<'_, ()> {
        self.write.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// How long a relayed call waits for the page.
    pub fn wait(&self) -> Duration {
        Duration::from_millis(self.wait_ms.load(Ordering::Relaxed))
    }

    /// How long a call of `tool` waits: `wait`, or for a capture (`CAPTURES`) its own, longer budget.
    pub fn wait_of(&self, tool: &str) -> Duration {
        if CAPTURES.contains(&tool) {
            Duration::from_millis(self.capture_ms.load(Ordering::Relaxed))
        } else {
            self.wait()
        }
    }

    /// Sets how long a relayed call waits, a capture too (`WAIT` and `CAPTURE_WAIT` unless a test sets less).
    pub fn set_wait(&self, wait: Duration) {
        self.wait_ms.store(wait.as_millis() as u64, Ordering::Relaxed);
        self.capture_ms.store(wait.as_millis() as u64, Ordering::Relaxed);
    }

    /// Every item, oldest first.
    pub fn inbox(&self) -> Vec<Value> {
        let _held = self.held();
        read_list(&self.inbox)
    }

    /// Adds a checked item; the last `INBOX_MAX` are kept.
    pub fn send(&self, item: Value) -> Result<Value, Failed> {
        let _held = self.held();
        let mut items = read_list(&self.inbox);
        items.push(item.clone());
        let from = items.len().saturating_sub(INBOX_MAX);
        write_list(&self.inbox, &items[from..])?;
        Ok(item)
    }

    /// At most `TAKE_MAX` items and `TAKE_MAX_BYTES` of them, listed oldest first: the unread ones from the oldest, or (`all`) the newest
    /// kept, read or not. Only those returned are marked read. With them, how many more there are (unread, or older).
    pub fn take(&self, all: bool) -> Result<(Vec<Value>, usize), Failed> {
        let _held = self.held();
        let mut items = read_list(&self.inbox);
        let wanted: Vec<usize> = (0..items.len()).filter(|&i| all || items[i]["read"] != Value::Bool(true)).collect();
        let order: Vec<usize> = if all { wanted.iter().rev().copied().collect() } else { wanted.clone() };
        let (mut chosen, mut bytes) = (Vec::new(), 0);
        for i in order {
            let size = crate::json::stringify(&items[i]).len();
            if chosen.len() == TAKE_MAX || (!chosen.is_empty() && bytes + size > TAKE_MAX_BYTES) {
                break;
            }
            bytes += size;
            chosen.push(i);
        }
        chosen.sort_unstable();
        let taken: Vec<Value> = chosen.iter().map(|&i| items[i].clone()).collect();
        if taken.iter().any(|i| i["read"] != Value::Bool(true)) {
            for &i in &chosen {
                if let Some(item) = items[i].as_object_mut() {
                    item.insert("read".into(), true.into());
                }
            }
            write_list(&self.inbox, &items)?;
        }
        Ok((taken, wanted.len() - chosen.len()))
    }

    /// The proposals waiting, oldest first.
    pub fn proposals(&self) -> Vec<Value> {
        let _held = self.held();
        read_list(&self.proposals)
    }

    /// Stores a checked proposal with the note it is on as it is now, in place of one on the same note; the proposals after it. A note
    /// that is not in `notes`, is fixed already, or is an accepted finding's entry (no note), is refused.
    pub fn propose(&self, mut proposal: Value, notes: &QaNotes) -> Result<Vec<Value>, Failed> {
        let (widget, span) = (proposal["noteKey"]["widget"].clone(), proposal["noteKey"]["span"].clone());
        let (w, k) = (widget.as_str().unwrap_or_default(), span.as_str().unwrap_or_default());
        if is_accept_key(k) {
            return Err(format!("{k} is an accepted finding, not a note"));
        }
        let _held = self.held();
        let note = notes.note(w, k).map_err(|(_, why)| why)?.ok_or_else(|| format!("{w} has no note on {k} in Widget QA's notes"))?;
        if note.get("status").and_then(Value::as_str) == Some("fixed") {
            return Err(format!("the note on {w} {k} is fixed already"));
        }
        proposal["note"] = note;
        let same = |p: &Value| p["noteKey"]["widget"] == widget && p["noteKey"]["span"] == span;
        let mut items: Vec<Value> = read_list(&self.proposals).into_iter().filter(|p| !same(p)).collect();
        if items.len() >= PROPOSALS_MAX {
            return Err(format!("{PROPOSALS_MAX} proposals are waiting for the owner already"));
        }
        items.push(proposal);
        write_list(&self.proposals, &items)?;
        self.relay().tell_all(&json!({ "type": "proposals", "proposals": items }));
        Ok(items)
    }

    /// Keeps `proof` (the page's `qa_proof` answer, or `{ none }`) on the proposal `id`, its diff left out past `PROOF_MAX_BYTES`, and
    /// tells the pages (`{ type: "proof", id, proof }`); the proposal as kept. One that is gone (settled meanwhile): `None`.
    pub fn attach_proof(&self, id: &str, proof: Value) -> Option<Value> {
        let _held = self.held();
        let mut items = read_list(&self.proposals);
        let proposal = items.iter_mut().find(|p| p["id"].as_str() == Some(id))?;
        proposal["proof"] = proof_of(proof);
        let kept = proposal.clone();
        write_list(&self.proposals, &items).ok()?;
        self.relay().tell_all(&json!({ "type": "proof", "id": id, "proof": kept["proof"] }));
        Some(kept)
    }

    /// Drops each proposal whose note is gone, fixed or an accepted finding's entry (by hand, or deleted, after the agent proposed), so none waits on a note with no card
    /// to carry it. Notes that do not read leave the proposals as they are.
    pub fn prune(&self, notes: &QaNotes) {
        let _held = self.held();
        let Ok(file) = notes.get() else { return };
        let items = read_list(&self.proposals);
        let open = |p: &Value| {
            let span = p["noteKey"]["span"].as_str().unwrap_or_default();
            let note = file.get(p["noteKey"]["widget"].as_str().unwrap_or_default()).and_then(|w| w.get(span));
            note.is_some_and(|_| !is_accept_key(span)) && note.is_some_and(|n| n.get("status").and_then(Value::as_str) != Some("fixed"))
        };
        let kept: Vec<Value> = items.iter().filter(|p| open(p)).cloned().collect();
        if kept.len() != items.len() && write_list(&self.proposals, &kept).is_ok() {
            self.relay().tell_all(&json!({ "type": "proposals", "proposals": kept }));
        }
    }

    /// Takes the proposal `id` out; with `mark` (confirm), first marks its note fixed in `notes`, if it is still the note proposed on.
    /// The proposals after it, and the notes file `mark` wrote. A proposal that is gone: 404; a note that is, or changed: `mark`'s
    /// failure (404, 409), and the proposal stays for the owner to reject.
    pub fn settle(&self, id: &str, mark: Option<&QaNotes>) -> Result<(Vec<Value>, Option<Value>), (u16, String)> {
        let _held = self.held();
        let items = read_list(&self.proposals);
        let Some(proposal) = items.iter().find(|p| p["id"].as_str() == Some(id)) else {
            return Err((404, "qa: no such proposal (it was confirmed or rejected already)".into()));
        };
        let notes = match mark {
            Some(notes) => {
                let key = &proposal["noteKey"];
                let (widget, span) = (key["widget"].as_str().unwrap_or_default(), key["span"].as_str().unwrap_or_default());
                Some(Value::Object(notes.mark_fixed(widget, span, &proposal["note"])?))
            }
            None => None,
        };
        let rest: Vec<Value> = items.iter().filter(|p| p["id"].as_str() != Some(id)).cloned().collect();
        write_list(&self.proposals, &rest).map_err(|e| (500, format!("qa: {e}")))?;
        self.relay().tell_all(&json!({ "type": "proposals", "proposals": rest }));
        Ok((rest, notes))
    }

    /// A page's stream: its first event what it shows before anything happens, then each event as it comes. It is registered under
    /// the write lock, so no change to the proposals falls between what `hello` says and the events after it. Past `PAGES_MAX` pages
    /// the oldest one's stream is ended.
    fn connect(&self, role: Role) -> (mpsc::UnboundedReceiver<Bytes>, Registered) {
        let _held = self.held();
        let proposals = read_list(&self.proposals);
        let (tx, rx) = mpsc::unbounded_channel();
        let mut relay = self.relay();
        let window_capture = self.host().is_some();
        let hello = json!({ "type": "hello", "proposals": proposals, "activity": relay.activity, "lastCall": relay.last_call, "windowCapture": window_capture });
        let _ = tx.send(sse::event(&crate::json::stringify(&hello)));
        relay.pages.retain(|(_, _, tx)| !tx.is_closed());
        while relay.pages.len() >= PAGES_MAX {
            relay.pages.remove(0);
        }
        relay.next += 1;
        let id = relay.next;
        relay.pages.push((id, role, tx));
        drop(relay);
        self.connected.notify_waiters();
        (rx, Registered { relay: Arc::clone(&self.relay), id })
    }

    /// Whether a page is open (its stream is held).
    pub fn page_open(&self) -> bool {
        let mut relay = self.relay();
        relay.pages.retain(|(_, _, tx)| !tx.is_closed());
        !relay.pages.is_empty()
    }

    /// Whether the QA window is open (its stream is held).
    fn window_open(&self) -> bool {
        let mut relay = self.relay();
        relay.pages.retain(|(_, _, tx)| !tx.is_closed());
        relay.pages.iter().any(|(_, role, _)| *role == Role::Window)
    }

    /// Sends `command` (call `id`) to the page `pick` chooses among those open (`target_of`, or the window), and files `answer` as its
    /// call waiting on it, under one lock, so its answer never comes before it waits; the page's role. None: `None`.
    fn send_command(
        &self,
        id: &str,
        command: Bytes,
        answer: oneshot::Sender<Result<Value, Failed>>,
        pick: fn(&[Role]) -> Option<usize>,
    ) -> Option<Role> {
        let mut relay = self.relay();
        relay.pages.retain(|(_, _, tx)| !tx.is_closed());
        let roles: Vec<Role> = relay.pages.iter().map(|(_, role, _)| *role).collect();
        let (page, role, tx) = &relay.pages[pick(&roles)?];
        let (page, role) = (*page, *role);
        tx.send(command).ok()?;
        relay.pending.insert(id.to_string(), (page, answer));
        Some(role)
    }

    /// Sends `tool` with `args` to its page (`target_of`) and waits for its answer, at most `wait`. With no page open, the app's QA
    /// window is opened for it and waited for (`OPEN_WAIT`, within `wait`); the window is woken before the command goes. The call
    /// leaves the waiting list however it ends, dropped included; a page that closes fails its calls at once.
    pub async fn call(&self, tool: &str, args: &Value, wait: Duration) -> Result<Value, Failed> {
        let started = Instant::now();
        let id = uuid::Uuid::new_v4().to_string();
        let (answer, answered) = oneshot::channel();
        let host = self.host();
        let command = |left: Duration| {
            sse::event(&crate::json::stringify(
                &json!({ "type": "command", "id": id, "tool": tool, "args": args, "expiresAt": now_ms() + left.as_millis() as i64 }),
            ))
        };
        if !self.page_open() {
            let Some(host) = &host else { return Err(NO_PAGE.into()) };
            host.open();
            let until = started + OPEN_WAIT.min(wait);
            loop {
                // listening before the look, so a page that connects in between is not missed
                let connected = self.connected.notified();
                tokio::pin!(connected);
                connected.as_mut().enable();
                if self.page_open() {
                    break;
                }
                if tokio::time::timeout_at(until.into(), connected).await.is_err() {
                    return Err(NO_PAGE.into());
                }
            }
        }
        let left = wait.saturating_sub(started.elapsed());
        let Some(role) = self.send_command(&id, command(left), answer, target_of) else { return Err(NO_PAGE.into()) };
        // a window that sleeps reads its stream once it is woken
        if let Some(host) = host.filter(|_| role == Role::Window) {
            host.wake();
        }
        let _waiting = Waiting { relay: &self.relay, id };
        match tokio::time::timeout(left, answered).await {
            Ok(Ok(result)) => result,
            _ => Err(format!(
                "Widget QA did not answer in {}: keep its page open and its tab visible (a hidden tab's timers are slowed), and try again.",
                wait_text(wait)
            )),
        }
    }

    /// A picture a tab asks for (`ask`, `capture_ask_of`), taken in the app's QA window: the window is opened (hidden) or woken, sent
    /// `qa_capture`, and brought to the tab's address and the frame's tweaks there before it captures. A window that goes while it
    /// answers (it loads the page again for other data) is waited for and asked once more. No window here (the browser-only server):
    /// `NO_WINDOW`.
    pub async fn capture_in_window(&self, ask: &Value, wait: Duration) -> Result<Value, Failed> {
        let Some(host) = self.host() else { return Err(NO_WINDOW.into()) };
        let started = Instant::now();
        for again in [false, true] {
            if !self.window_open() {
                host.open();
                let until = started + OPEN_WAIT.min(wait);
                loop {
                    // listening before the look, so a window that connects in between is not missed
                    let connected = self.connected.notified();
                    tokio::pin!(connected);
                    connected.as_mut().enable();
                    if self.window_open() {
                        break;
                    }
                    if tokio::time::timeout_at(until.into(), connected).await.is_err() {
                        return Err("Widget QA's window did not open to take the picture; try again".into());
                    }
                }
            }
            let id = uuid::Uuid::new_v4().to_string();
            let (answer, answered) = oneshot::channel();
            let left = wait.saturating_sub(started.elapsed());
            let command = sse::event(&crate::json::stringify(
                &json!({ "type": "command", "id": id, "tool": "qa_capture", "args": ask, "expiresAt": now_ms() + left.as_millis() as i64 }),
            ));
            let window = |roles: &[Role]| roles.iter().rposition(|r| *r == Role::Window);
            if self.send_command(&id, command, answer, window).is_none() {
                continue;
            }
            host.wake();
            let _waiting = Waiting { relay: &self.relay, id };
            match tokio::time::timeout(left, answered).await {
                Ok(Ok(Err(gone))) if gone == PAGE_GONE && !again => continue,
                Ok(Ok(result)) => return result,
                _ => return Err(format!("Widget QA's window did not take the picture in {}", wait_text(wait))),
            }
        }
        Err("Widget QA's window closed while it took the picture; try again".into())
    }

    /// A page's answer to command `id`; false when no call waits on it (it timed out, or never was).
    pub fn answer(&self, id: &str, result: Result<Value, Failed>) -> bool {
        let waiting = self.relay().pending.remove(id);
        waiting.is_some_and(|(_, tx)| tx.send(result).is_ok())
    }

    /// Tells the pages of an MCP call (`call`, its id): its tool, its arguments as `shown_args`, whether it went through (`ok`; None:
    /// it has started, and its end replaces this), and its result's counts if it has them.
    pub fn activity(&self, call: &str, tool: &str, args: &Value, ok: Option<bool>, summary: Option<&Value>) {
        let at = now_ms();
        let mut entry =
            json!({ "type": "activity", "call": call, "tool": tool, "args": shown_args(args), "ok": ok.unwrap_or(true), "at": at });
        if ok.is_none() {
            entry["pending"] = true.into();
        }
        if let Some(summary) = summary {
            entry["summary"] = summary.clone();
        }
        let mut relay = self.relay();
        relay.last_call = Some(at);
        relay.activity.retain(|a| a["call"].as_str() != Some(call));
        relay.activity.push_back(entry.clone());
        while relay.activity.len() > ACTIVITY_KEPT {
            relay.activity.pop_front();
        }
        relay.tell_all(&entry);
    }
}

/// `text` as a short one: at most `PROOF_TEXT_MAX` characters.
fn short(text: &str) -> String {
    text.chars().take(PROOF_TEXT_MAX).collect()
}

/// A frame of a proof as kept; one that is not a frame of one: `None`. Only the fields the page gives, each of its own type: a
/// frame key, an image's name (`is_hash`), its px, DPR and path, or why there is none.
fn proof_frame(frame: &Value) -> Option<Value> {
    let o = frame.as_object()?;
    let key = o.get("frameKey")?.as_str().filter(|k| crate::qa_mcp::is_name(k, 160, &['@', ':']))?;
    let mut kept = json!({ "frameKey": key });
    for (field, value) in o {
        match field.as_str() {
            "frameKey" => {}
            "hash" => kept[field] = value.as_str().filter(|h| is_hash(h))?.into(),
            "width" | "height" | "dpr" | "scale" => kept[field] = value.as_f64().filter(|n| n.is_finite()).map(|_| value.clone())?,
            "path" | "none" => kept[field] = short(value.as_str()?).into(),
            _ => return None,
        }
    }
    Some(kept)
}

/// A proof as a proposal keeps it: `{ none }`, or at most `PROOF_FRAMES_MAX` frames (`proof_frame`) and the page's diff. Past
/// `PROOF_MAX_BYTES` as JSON its diff is left out and `cut` says so; still past it, or not a proof, it is `{ none }` and says why.
pub fn proof_of(proof: Value) -> Value {
    if let Some(why) = proof["none"].as_str() {
        return json!({ "none": short(why) });
    }
    let frames: Option<Vec<Value>> =
        proof["frames"].as_array().filter(|f| f.len() <= PROOF_FRAMES_MAX).and_then(|f| f.iter().map(proof_frame).collect());
    let Some(frames) = frames else {
        return json!({ "none": format!("the page's proof is not at most {PROOF_FRAMES_MAX} frames of a frame key, an image's name and its px") });
    };
    let mut kept = json!({ "frames": frames });
    if let Some(diff) = proof.get("diff").filter(|d| d.is_object()) {
        kept["diff"] = diff.clone();
    }
    let bytes = crate::json::stringify(&kept).len();
    if bytes > PROOF_MAX_BYTES {
        if let Some(o) = kept.as_object_mut() {
            o.remove("diff");
            o.insert("cut".into(), format!("{} KB, over {} KB: the diff is left out", bytes / 1024, PROOF_MAX_BYTES / 1024).into());
        }
        if crate::json::stringify(&kept).len() > PROOF_MAX_BYTES {
            return json!({ "none": format!("the page's proof is {} KB, over {} KB", bytes / 1024, PROOF_MAX_BYTES / 1024) });
        }
    }
    kept
}

fn refused(status: u16, message: impl Into<String>) -> Response<Body> {
    http::text(status, message.into())
}

/// Reads a JSON body of at most `limit` bytes; a body over it, or not JSON: the answer to send.
#[allow(clippy::result_large_err)]
async fn body_of(req: &mut Req, limit: usize) -> Result<Value, Response<Body>> {
    let body = req.read_body(limit).await.map_err(|_| http::closing(refused(413, "qa: the body is too large")))?;
    crate::json::parse(&body).ok_or_else(|| refused(400, "qa: the body is not JSON"))
}

/// /api/qa/inbox, /api/qa/events, /api/qa/results, /api/qa/proposals and /api/qa/capture.
pub async fn handle(app: &App, mut req: Req) -> std::io::Result<Response<Body>> {
    if let Some(refusal) = page_refusal(app.cfg.debug, app.port, &req, &ROUTE) {
        return Ok(refused(refusal.status, refusal.message));
    }
    let channel = &app.qa_channel;
    let get = req.method == Method::GET;
    Ok(match (req.path.as_str(), get) {
        ("/api/qa/inbox", true) => http::json(200, &json!({ "items": channel.inbox() })),
        ("/api/qa/inbox", false) => {
            let body = match body_of(&mut req, ITEM_MAX_BYTES + 1024).await {
                Ok(body) => body,
                Err(answer) => return Ok(answer),
            };
            match inbox_item(&body).map(|item| channel.send(item)) {
                Ok(Ok(item)) => http::json(200, &item),
                Ok(Err(failed)) => refused(500, format!("qa: {failed}")),
                Err(problem) => refused(400, format!("qa: {problem}")),
            }
        }
        ("/api/qa/events", true) => {
            channel.prune(&app.qa_notes);
            let (rx, registered) = channel.connect(Role::of(&req.search));
            let client = app.debug.sse_open("qa");
            sse::response(rx, app.shutdown.clone(), Box::new((registered, client)))
        }
        ("/api/qa/results", false) => {
            let site = req.header("sec-fetch-site");
            if let Some(refusal) = page_only(site.as_deref(), req.header("origin").as_deref(), "qa: a result comes from the Widget QA page")
            {
                return Ok(refused(refusal.status, refusal.message));
            }
            let body = match body_of(&mut req, RESULT_MAX_BYTES).await {
                Ok(body) => body,
                Err(answer) => return Ok(answer),
            };
            let (Some(id), Some(ok)) = (body["id"].as_str(), body["ok"].as_bool()) else {
                return Ok(refused(400, "qa: send { id, ok, result | error }"));
            };
            let result = if ok {
                Ok(body.get("result").cloned().unwrap_or(Value::Null))
            } else {
                Err(body["error"].as_str().unwrap_or("the page failed").to_string())
            };
            if channel.answer(id, result) {
                http::empty(204)
            } else {
                refused(404, "qa: no call waits on that command now")
            }
        }
        ("/api/qa/proposals", true) => {
            channel.prune(&app.qa_notes);
            http::json(200, &json!({ "proposals": channel.proposals() }))
        }
        ("/api/qa/proposals", false) => {
            if let Some(refusal) = owner_refusal(req.header("sec-fetch-site").as_deref(), req.header("origin").as_deref()) {
                return Ok(refused(refusal.status, refusal.message));
            }
            let body = match body_of(&mut req, SMALL_BODY).await {
                Ok(body) => body,
                Err(answer) => return Ok(answer),
            };
            let (Some(id), Some(action)) = (body["id"].as_str(), body["action"].as_str()) else {
                return Ok(refused(400, "qa: send { id, action: \"confirm\" | \"reject\" }"));
            };
            let mark = match action {
                "confirm" => Some(&app.qa_notes),
                "reject" => None,
                _ => return Ok(refused(400, "qa: the action is confirm or reject")),
            };
            match channel.settle(id, mark) {
                Ok((proposals, notes)) => {
                    let mut answer = json!({ "proposals": proposals });
                    if let Some(notes) = notes {
                        answer["notes"] = notes;
                    }
                    http::json(200, &answer)
                }
                Err((status, message)) => refused(status, message),
            }
        }
        ("/api/qa/capture", false) => {
            if let Some(refusal) = page_only(
                req.header("sec-fetch-site").as_deref(),
                req.header("origin").as_deref(),
                "qa: a picture is asked for by the Widget QA page",
            ) {
                return Ok(refused(refusal.status, refusal.message));
            }
            let body = match body_of(&mut req, CAPTURE_ASK_MAX_BYTES).await {
                Ok(body) => body,
                Err(answer) => return Ok(answer),
            };
            let ask = match capture_ask_of(&body) {
                Ok(ask) => ask,
                Err(problem) => return Ok(refused(400, format!("qa: {problem}"))),
            };
            // the page's own budget for the picture, within a capture's
            let wait = ask["timeoutMs"].as_u64().map_or(channel.wait_of("qa_shot"), Duration::from_millis).min(channel.wait_of("qa_shot"));
            match channel.capture_in_window(&ask, wait).await {
                Ok(shot) => http::json(200, &shot),
                Err(why) if why == NO_WINDOW => refused(503, why),
                Err(why) => refused(502, why),
            }
        }
        ("/api/qa/capture", true) => refused(405, "qa: POST the frame to capture"),
        ("/api/qa/events", false) => refused(405, "qa: GET the stream"),
        ("/api/qa/results", true) => refused(405, "qa: POST a result"),
        _ => http::empty(404),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_item_is_text_and_context_only_and_capped() {
        assert!(inbox_item(&json!({ "text": "Look at the clock.", "context": "Widget QA · Clock" })).is_ok());
        assert_eq!(inbox_item(&json!({ "text": " ", "context": "" })).unwrap_err(), "nothing to send");
        assert_eq!(inbox_item(&json!({ "text": "t", "extra": 1 })).unwrap_err(), "unknown field extra");
        // the notes an item is about, by widget and key
        let item =
            inbox_item(&json!({ "text": "t", "notes": [{ "widget": "CodingAgents", "key": "2x4" }, { "widget": "A", "key": "*" }] }))
                .unwrap();
        assert_eq!(item["notes"][0], json!({ "widget": "CodingAgents", "key": "2x4" }));
        assert!(inbox_item(&json!({ "text": "t" })).unwrap().get("notes").is_none());
        for bad in [
            json!("x"),
            json!([{ "widget": "A" }]),
            json!([{ "widget": "A", "key": "accept:overflow-0123abcd" }]),
            json!([{ "widget": "A", "key": "2x4", "extra": 1 }]),
            json!([{ "widget": "bad id", "key": "2x4" }]),
            json!(vec![json!({ "widget": "A", "key": "1x1" }); ITEM_NOTES_MAX + 1]),
        ] {
            assert!(inbox_item(&json!({ "text": "t", "notes": bad })).unwrap_err().starts_with("notes is a list"), "{bad}");
        }
        assert_eq!(inbox_item(&json!({ "text": 3 })).unwrap_err(), "text is not text");
        assert!(inbox_item(&json!({ "text": "x".repeat(ITEM_MAX_BYTES) })).unwrap_err().contains("over"));
    }

    #[test]
    fn a_proposal_names_a_note_and_says_why() {
        let args = |v: Value| v.as_object().cloned().unwrap();
        let good = json!({ "widget": "Clock", "span": "2x1", "noteId": "note-1a2b3c4d", "message": "Fixed in clock.tsx." });
        let p = proposal_of(&args(good.clone())).unwrap();
        assert_eq!(p["noteKey"], json!({ "widget": "Clock", "span": "2x1", "noteId": "note-1a2b3c4d" }));
        for (patch, says) in [
            (json!({ "widget": "../x" }), "not a widget id"),
            (json!({ "span": "zone:a" }), "not a span"),
            (json!({ "noteId": "a b" }), "noteId"),
            (json!({ "message": " " }), "message takes"),
            (json!({ "extra": 1 }), "unknown argument extra"),
        ] {
            let mut bad = good.clone();
            for (k, v) in patch.as_object().unwrap() {
                bad[k] = v.clone();
            }
            assert!(proposal_of(&args(bad)).unwrap_err().contains(says), "{patch}");
        }
    }

    #[test]
    fn the_inbox_keeps_the_last_50_and_take_marks_them_read() {
        let dir = tempfile::tempdir().unwrap();
        let channel = QaChannel::new(dir.path());
        for i in 0..55 {
            channel.send(inbox_item(&json!({ "text": format!("item {i}") })).unwrap()).unwrap();
        }
        let items = channel.inbox();
        assert_eq!(items.len(), INBOX_MAX);
        assert_eq!(items[0]["text"], "item 5");
        // a few at a time, oldest first, and only those returned are marked read
        let (first, more) = channel.take(false).unwrap();
        assert_eq!((first.len(), more), (TAKE_MAX, INBOX_MAX - TAKE_MAX));
        assert_eq!(first[0]["text"], "item 5");
        assert_eq!(channel.inbox().iter().filter(|i| i["read"] == true).count(), TAKE_MAX);
        let mut read = TAKE_MAX;
        while read < INBOX_MAX {
            read += channel.take(false).unwrap().0.len();
        }
        assert_eq!(read, INBOX_MAX);
        assert_eq!(channel.take(false).unwrap(), (vec![], 0));
        // all: the newest, read or not, listed oldest first
        let (newest, older) = channel.take(true).unwrap();
        assert_eq!((newest.len(), older), (TAKE_MAX, INBOX_MAX - TAKE_MAX));
        assert_eq!(newest[TAKE_MAX - 1]["text"], "item 54");
        assert!(!dir.path().join(format!("{INBOX_FILE}.tmp")).exists());
    }

    #[test]
    fn a_take_stops_at_its_bytes_and_marks_only_what_it_returned() {
        let dir = tempfile::tempdir().unwrap();
        let channel = QaChannel::new(dir.path());
        for _ in 0..3 {
            channel.send(inbox_item(&json!({ "text": "x".repeat(30 * 1024) })).unwrap()).unwrap();
        }
        assert_eq!(channel.take(false).unwrap().0.len(), 2);
        assert_eq!(channel.inbox().iter().map(|i| i["read"] == true).collect::<Vec<_>>(), [true, true, false]);
        assert_eq!(channel.take(false).unwrap().0.len(), 1);
    }

    #[test]
    fn the_feed_cuts_long_arguments_and_a_wait_reads_in_seconds() {
        let shown = shown_args(&json!({ "message": "m".repeat(500), "kinds": (0..20).collect::<Vec<_>>() }));
        assert_eq!(shown["message"].as_str().unwrap().chars().count(), SHOWN_MAX + 1);
        assert_eq!(shown["kinds"].as_array().unwrap().len(), 10);
        assert_eq!(wait_text(WAIT), "20 s");
        assert_eq!(wait_text(Duration::from_millis(300)), "300 ms");
    }

    #[test]
    fn only_a_page_confirms_or_rejects() {
        assert!(owner_refusal(Some("same-origin"), Some("http://127.0.0.1:3922")).is_none());
        assert_eq!(owner_refusal(None, None).map(|r| r.status), Some(403));
        assert_eq!(owner_refusal(Some("none"), Some("http://127.0.0.1:3922")).map(|r| r.status), Some(403));
        assert_eq!(owner_refusal(Some("same-origin"), None).map(|r| r.status), Some(403));
    }

    #[test]
    fn a_proposal_needs_an_open_note_and_carries_it() {
        let dir = tempfile::tempdir().unwrap();
        let (channel, notes) = (QaChannel::new(dir.path()), QaNotes::new(dir.path()));
        let args = |span: &str| json!({ "widget": "Clock", "span": span, "noteId": "n", "message": "Done." }).as_object().cloned().unwrap();
        assert!(channel.propose(proposal_of(&args("2x1")).unwrap(), &notes).unwrap_err().contains("no note on 2x1"));
        notes.edit(&json!({ "module": "Clock", "key": "2x1", "note": "Clips." })).unwrap();
        notes.edit(&json!({ "module": "Clock", "key": "1x1", "note": { "text": "Old.", "status": "fixed" } })).unwrap();
        assert!(channel.propose(proposal_of(&args("1x1")).unwrap(), &notes).unwrap_err().contains("fixed already"));
        let listed = channel.propose(proposal_of(&args("2x1")).unwrap(), &notes).unwrap();
        assert_eq!(listed[0]["note"], "Clips.");
    }

    #[test]
    fn each_note_on_a_span_takes_its_own_proposal_and_a_confirm_marks_that_one_fixed() {
        let dir = tempfile::tempdir().unwrap();
        let (channel, notes) = (QaChannel::new(dir.path()), QaNotes::new(dir.path()));
        notes.edit(&json!({ "module": "Clock", "key": "2x1", "note": "Clips." })).unwrap();
        let tweak = json!({ "changes": [{ "part": "time", "property": "font-size", "from": "14 px", "to": "18 px" }] });
        notes.edit(&json!({ "module": "Clock", "key": "2x1~2", "note": { "text": "Bigger.", "tweak": tweak } })).unwrap();
        let args = |key: &str| json!({ "widget": "Clock", "span": key, "noteId": "n", "message": "Done." }).as_object().cloned().unwrap();
        channel.propose(proposal_of(&args("2x1")).unwrap(), &notes).unwrap();
        let listed = channel.propose(proposal_of(&args("2x1~2")).unwrap(), &notes).unwrap();
        // two proposals, one per note: the second does not replace the first
        assert_eq!(
            listed.iter().map(|p| p["note"].clone()).collect::<Vec<_>>(),
            [json!("Clips."), json!({ "text": "Bigger.", "tweak": tweak })]
        );
        let second = listed[1]["id"].as_str().unwrap().to_string();
        let (rest, file) = channel.settle(&second, Some(&notes)).unwrap();
        assert_eq!(rest.len(), 1);
        let file = file.unwrap();
        assert_eq!(file["Clock"]["2x1"], "Clips.");
        assert_eq!(file["Clock"]["2x1~2"], json!({ "text": "Bigger.", "status": "fixed", "tweak": tweak }));
        assert!(channel.propose(proposal_of(&args("2x1~3")).unwrap(), &notes).unwrap_err().contains("no note on 2x1~3"));
    }

    #[test]
    fn an_accepted_finding_is_no_note_to_propose_on_or_keep_a_proposal_for() {
        let dir = tempfile::tempdir().unwrap();
        let (channel, notes) = (QaChannel::new(dir.path()), QaNotes::new(dir.path()));
        let key = "accept:overflow-1a2b3c4d";
        let accepted =
            json!({ "text": "", "status": "accepted", "finding": { "kind": "overflow", "frameKey": "Clock@2x1", "dx": 0, "dy": 9 } });
        notes.edit(&json!({ "module": "Clock", "key": key, "note": accepted })).unwrap();
        let args = json!({ "widget": "Clock", "span": key, "noteId": "n", "message": "Done." }).as_object().cloned().unwrap();
        let proposal = proposal_of(&args).unwrap();
        assert!(channel.propose(proposal.clone(), &notes).unwrap_err().contains("not a note"));
        assert!(channel.proposals().is_empty());
        // one stored before the entry was an accepted finding's is dropped, not kept
        write_list(&channel.proposals, &[proposal]).unwrap();
        channel.prune(&notes);
        assert!(channel.proposals().is_empty());
    }

    #[tokio::test]
    async fn a_dropped_call_leaves_the_waiting_list_and_a_closed_page_fails_its_calls_at_once() {
        let dir = tempfile::tempdir().unwrap();
        let channel = Arc::new(QaChannel::new(dir.path()));
        let (_rx, registered) = channel.connect(Role::Tab);
        let started = |channel: &Arc<QaChannel>| {
            let channel = Arc::clone(channel);
            tokio::spawn(async move { channel.call("qa_check", &json!({}), WAIT).await })
        };
        // the MCP client went away mid-call: the call's future is dropped
        let call = started(&channel);
        while channel.relay().pending.is_empty() {
            tokio::task::yield_now().await;
        }
        call.abort();
        let _ = call.await;
        assert!(channel.relay().pending.is_empty());
        // the page closes while a call waits on it
        let clock = std::time::Instant::now();
        let call = started(&channel);
        while channel.relay().pending.is_empty() {
            tokio::task::yield_now().await;
        }
        drop(registered);
        assert_eq!(call.await.unwrap().unwrap_err(), PAGE_GONE);
        assert!(clock.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn a_proposal_whose_note_is_gone_or_fixed_is_dropped() {
        let dir = tempfile::tempdir().unwrap();
        let (channel, notes) = (QaChannel::new(dir.path()), QaNotes::new(dir.path()));
        let args = |span: &str| json!({ "widget": "Clock", "span": span, "noteId": "n", "message": "Done." }).as_object().cloned().unwrap();
        for span in ["1x1", "2x1", "3x1"] {
            notes.edit(&json!({ "module": "Clock", "key": span, "note": "Clips." })).unwrap();
            channel.propose(proposal_of(&args(span)).unwrap(), &notes).unwrap();
        }
        let (mut rx, _registered) = channel.connect(Role::Tab);
        rx.try_recv().unwrap();
        notes.edit(&json!({ "module": "Clock", "key": "1x1", "note": { "text": "Clips.", "status": "fixed" } })).unwrap();
        notes.edit(&json!({ "module": "Clock", "key": "2x1", "note": null })).unwrap();
        channel.prune(&notes);
        let kept: Vec<Value> = channel.proposals().iter().map(|p| p["noteKey"]["span"].clone()).collect();
        assert_eq!(kept, [json!("3x1")]);
        assert!(String::from_utf8_lossy(&rx.try_recv().unwrap()).contains("\"3x1\""), "the pages are told");
        channel.prune(&notes);
        assert!(rx.try_recv().is_err(), "nothing to drop: nothing told");
    }

    #[test]
    fn past_the_most_pages_the_oldest_stream_ends() {
        let dir = tempfile::tempdir().unwrap();
        let channel = QaChannel::new(dir.path());
        let mut pages: Vec<_> = (0..PAGES_MAX).map(|_| channel.connect(Role::Tab)).collect();
        let _newest = channel.connect(Role::Tab);
        assert_eq!(channel.relay().pages.len(), PAGES_MAX);
        let (oldest, _) = &mut pages[0];
        assert!(oldest.try_recv().is_ok(), "its hello");
        assert!(matches!(oldest.try_recv(), Err(mpsc::error::TryRecvError::Disconnected)));
    }

    #[tokio::test]
    async fn a_call_with_no_page_says_how_to_open_one_and_one_unanswered_times_out() {
        let dir = tempfile::tempdir().unwrap();
        let channel = QaChannel::new(dir.path());
        assert_eq!(channel.wait(), WAIT, "a relayed call waits WAIT unless a test sets less");
        assert_eq!(channel.call("qa_check", &json!({}), WAIT).await.unwrap_err(), NO_PAGE);
        let (mut rx, registered) = channel.connect(Role::Tab);
        assert!(String::from_utf8_lossy(&rx.recv().await.unwrap()).contains("\"hello\""));
        let err = channel.call("qa_check", &json!({}), Duration::from_millis(50)).await.unwrap_err();
        assert!(err.contains("did not answer"), "{err}");
        assert!(channel.relay().pending.is_empty());
        drop(registered);
        assert!(!channel.page_open());
    }

    #[test]
    fn a_command_and_a_capture_go_to_the_last_tab_and_to_the_window_only_when_no_tab_is_open() {
        use Role::{Tab, Window};
        assert_eq!(Role::of("?role=window"), Window);
        assert_eq!(Role::of("?role=tab&x=1"), Tab);
        assert_eq!(Role::of(""), Tab);
        assert_eq!(target_of(&[]), None);
        assert_eq!(target_of(&[Tab, Window, Tab]), Some(2));
        assert_eq!(target_of(&[Tab, Window]), Some(0), "the window connected last: the tab was driven, so it is shot");
        assert_eq!(target_of(&[Window, Window]), Some(1));
        assert_eq!(target_of(&[Tab]), Some(0));
    }

    #[tokio::test]
    async fn a_capture_and_a_proof_go_to_the_tab_that_was_driven_not_to_the_window() {
        let dir = tempfile::tempdir().unwrap();
        let channel = QaChannel::new(dir.path());
        let (mut tab, _t) = channel.connect(Role::Tab);
        let (mut window, _w) = channel.connect(Role::Window);
        tab.try_recv().unwrap();
        window.try_recv().unwrap();
        for tool in ["qa_open", "qa_shot", "qa_proof"] {
            let _ = channel.call(tool, &json!({}), Duration::from_millis(20)).await;
            assert!(String::from_utf8_lossy(&tab.try_recv().unwrap()).contains(tool), "{tool} went to the tab");
            assert!(window.try_recv().is_err(), "{tool} did not go to the window");
        }
    }

    #[test]
    fn a_capture_has_its_own_longer_wait_and_a_test_sets_both() {
        let dir = tempfile::tempdir().unwrap();
        let channel = QaChannel::new(dir.path());
        assert_eq!(
            (channel.wait_of("qa_findings"), channel.wait_of("qa_shot"), channel.wait_of("qa_proof")),
            (WAIT, CAPTURE_WAIT, CAPTURE_WAIT)
        );
        assert!(CAPTURE_WAIT > WAIT * 2);
        channel.set_wait(Duration::from_millis(30));
        assert_eq!((channel.wait_of("qa_findings"), channel.wait_of("qa_shot")), (Duration::from_millis(30), Duration::from_millis(30)));
    }

    /// The app's side, faked: a window it opens connects as one.
    struct Host {
        channel: std::sync::Weak<QaChannel>,
        opened: AtomicU64,
        woken: AtomicU64,
        held: Mutex<Vec<(mpsc::UnboundedReceiver<Bytes>, Registered)>>,
    }

    impl QaHost for Host {
        fn open(&self) {
            self.opened.fetch_add(1, Ordering::SeqCst);
            if let Some(channel) = self.channel.upgrade() {
                self.held.lock().unwrap().push(channel.connect(Role::Window));
            }
        }
        fn wake(&self) {
            self.woken.fetch_add(1, Ordering::SeqCst);
        }
    }

    #[tokio::test]
    async fn with_no_page_open_the_app_opens_its_window_and_wakes_it_before_the_command() {
        let dir = tempfile::tempdir().unwrap();
        let channel = Arc::new(QaChannel::new(dir.path()));
        let host = Arc::new(Host { channel: Arc::downgrade(&channel), opened: 0.into(), woken: 0.into(), held: Mutex::new(vec![]) });
        channel.set_host(host.clone());
        let err = channel.call("qa_shot", &json!({}), Duration::from_millis(100)).await.unwrap_err();
        assert!(err.contains("did not answer"), "the window it opened got the command: {err}");
        assert_eq!((host.opened.load(Ordering::SeqCst), host.woken.load(Ordering::SeqCst)), (1, 1));
        {
            let mut held = host.held.lock().unwrap();
            let (rx, _) = &mut held[0];
            assert!(String::from_utf8_lossy(&rx.try_recv().unwrap()).contains("\"hello\""));
            assert!(String::from_utf8_lossy(&rx.try_recv().unwrap()).contains("\"qa_shot\""));
        }
        // a tab open: an ordinary command goes to it, and the window is not woken
        let (mut tab, _registered) = channel.connect(Role::Tab);
        tab.try_recv().unwrap();
        let _ = channel.call("qa_findings", &json!({}), Duration::from_millis(50)).await;
        assert!(String::from_utf8_lossy(&tab.try_recv().unwrap()).contains("\"qa_findings\""));
        assert_eq!((host.opened.load(Ordering::SeqCst), host.woken.load(Ordering::SeqCst)), (1, 1));
    }

    /// The event in a page's stream bytes.
    fn event_of(bytes: &Bytes) -> Value {
        let text = String::from_utf8_lossy(bytes);
        serde_json::from_str(text.trim().trim_start_matches("data: ")).unwrap()
    }

    /// Answers the next `qa_capture` the fake host's window `at` gets with `answer`; that window's command.
    async fn answer_window(channel: &QaChannel, host: &Host, at: usize, answer: Result<Value, Failed>) -> Value {
        loop {
            let got = host.held.lock().unwrap().get_mut(at).and_then(|(rx, _)| rx.try_recv().ok());
            match got.map(|b| event_of(&b)) {
                Some(e) if e["type"] == "command" => {
                    assert!(channel.answer(e["id"].as_str().unwrap(), answer));
                    return e;
                }
                _ => tokio::time::sleep(Duration::from_millis(5)).await,
            }
        }
    }

    fn host_of(channel: &Arc<QaChannel>) -> Arc<Host> {
        let host = Arc::new(Host { channel: Arc::downgrade(channel), opened: 0.into(), woken: 0.into(), held: Mutex::new(vec![]) });
        channel.set_host(host.clone());
        host
    }

    #[tokio::test]
    async fn a_tabs_picture_is_taken_in_the_window_the_app_opens_and_wakes_and_the_tab_is_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        let channel = Arc::new(QaChannel::new(dir.path()));
        let host = host_of(&channel);
        let (mut tab, _t) = channel.connect(Role::Tab);
        assert_eq!(event_of(&tab.try_recv().unwrap())["windowCapture"], true);
        let ask = capture_ask_of(&json!({ "frameKey": "Clock@2x1", "search": "?qa&w=Clock&look=tui", "tweaks": [{ "path": [0, 1], "part": "num", "style": "font-size: 18px !important" }] })).unwrap();
        let taking = tokio::spawn({
            let (channel, ask) = (Arc::clone(&channel), ask.clone());
            async move { channel.capture_in_window(&ask, Duration::from_secs(5)).await }
        });
        let shot = json!({ "png": "iVBORw0KGgo=", "width": 2, "height": 2, "dpr": 1, "path": "native" });
        // the window the app opened gets the tab's address and the frame's tweaks
        let command = answer_window(&channel, &host, 0, Ok(shot.clone())).await;
        assert_eq!((command["tool"].clone(), command["args"].clone()), (json!("qa_capture"), ask));
        assert_eq!(taking.await.unwrap(), Ok(shot));
        assert_eq!((host.opened.load(Ordering::SeqCst), host.woken.load(Ordering::SeqCst)), (1, 1));
        assert!(tab.try_recv().is_err(), "the tab got no command");
        // an open window is not opened again, and is woken for each picture
        let again = tokio::spawn({
            let channel = Arc::clone(&channel);
            async move { channel.capture_in_window(&json!({ "frameKey": "Clock@2x1", "search": "?qa" }), Duration::from_secs(5)).await }
        });
        answer_window(&channel, &host, 0, Err("Clock@2x1 is not drawn in Widget QA's window".into())).await;
        assert_eq!(again.await.unwrap(), Err("Clock@2x1 is not drawn in Widget QA's window".into()));
        assert_eq!((host.opened.load(Ordering::SeqCst), host.woken.load(Ordering::SeqCst)), (1, 2));
    }

    #[tokio::test]
    async fn a_window_that_loads_the_page_again_for_the_tabs_data_is_asked_once_more_when_it_is_back() {
        let dir = tempfile::tempdir().unwrap();
        let channel = Arc::new(QaChannel::new(dir.path()));
        let host = host_of(&channel);
        let taking = tokio::spawn({
            let channel = Arc::clone(&channel);
            async move {
                channel.capture_in_window(&json!({ "frameKey": "Clock@2x1", "search": "?qa&data=live" }), Duration::from_secs(5)).await
            }
        });
        // the window reads the command and goes (it loads the page with the other data): its stream ends
        loop {
            let got = host.held.lock().unwrap().first_mut().and_then(|(rx, _)| rx.try_recv().ok());
            if got.is_some_and(|b| event_of(&b)["type"] == "command") {
                break;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        drop(host.held.lock().unwrap().remove(0));
        let shot = json!({ "png": "iVBORw0KGgo=", "width": 2, "height": 2, "dpr": 1, "path": "native" });
        answer_window(&channel, &host, 0, Ok(shot.clone())).await;
        assert_eq!(taking.await.unwrap(), Ok(shot));
        assert_eq!(host.opened.load(Ordering::SeqCst), 2, "the window was waited for again");
    }

    #[tokio::test]
    async fn with_no_window_here_a_tabs_picture_is_refused_at_once_and_the_hello_says_so() {
        let dir = tempfile::tempdir().unwrap();
        let channel = QaChannel::new(dir.path());
        let (mut tab, _t) = channel.connect(Role::Tab);
        assert_eq!(event_of(&tab.try_recv().unwrap())["windowCapture"], false);
        assert_eq!(channel.capture_in_window(&json!({ "frameKey": "Clock@2x1", "search": "?qa" }), WAIT).await, Err(NO_WINDOW.into()));
        assert!(tab.try_recv().is_err());
    }

    #[test]
    fn a_tabs_ask_for_a_picture_is_a_frame_its_own_address_its_tweaks_and_a_time() {
        let good = json!({ "frameKey": "Clock@zone:a1", "search": "?qa&w=Clock", "tweaks": [{ "path": [], "part": "card", "style": "" }], "timeoutMs": 15000 });
        assert_eq!(capture_ask_of(&good).unwrap(), good);
        assert_eq!(
            capture_ask_of(&json!({ "frameKey": "Clock@2x1", "search": "?qa" })).unwrap(),
            json!({ "frameKey": "Clock@2x1", "search": "?qa" })
        );
        let tweak = json!({ "path": [0], "part": "num", "style": "x" });
        for (bad, why) in [
            (json!({ "frameKey": "Clock@2x1", "search": "?qa", "extra": 1 }), "unknown field extra"),
            (json!({ "frameKey": "Clock", "search": "?qa" }), "frameKey"),
            (json!({ "frameKey": "<b>@1", "search": "?qa" }), "frameKey"),
            (json!({ "frameKey": "Clock@2x1", "search": "?qaa" }), "?qa address"),
            (json!({ "frameKey": "Clock@2x1", "search": "https://evil.example/?qa" }), "?qa address"),
            (json!({ "frameKey": "Clock@2x1", "search": "?qa&w=a\nb" }), "?qa address"),
            (json!({ "frameKey": "Clock@2x1", "search": "?qa", "tweaks": vec![tweak.clone(); 25] }), "tweaks"),
            (json!({ "frameKey": "Clock@2x1", "search": "?qa", "tweaks": [{ "path": [-1], "part": "num", "style": "" }] }), "tweaks"),
            (json!({ "frameKey": "Clock@2x1", "search": "?qa", "tweaks": [{ "path": [0], "part": "", "style": "" }] }), "tweaks"),
            (
                json!({ "frameKey": "Clock@2x1", "search": "?qa", "tweaks": [{ "path": [0], "part": "num", "style": "x", "js": 1 }] }),
                "tweaks",
            ),
            (json!({ "frameKey": "Clock@2x1", "search": "?qa", "timeoutMs": 999_999 }), "timeoutMs"),
        ] {
            assert!(capture_ask_of(&bad).unwrap_err().contains(why), "{bad}");
        }
    }

    #[test]
    fn a_proof_is_kept_on_its_proposal_and_its_diff_left_out_past_the_cap() {
        let dir = tempfile::tempdir().unwrap();
        let (channel, notes) = (QaChannel::new(dir.path()), QaNotes::new(dir.path()));
        notes.edit(&json!({ "module": "Clock", "key": "2x1", "note": "Clips." })).unwrap();
        let args = json!({ "widget": "Clock", "span": "2x1", "noteId": "n", "message": "Done." }).as_object().cloned().unwrap();
        let id = channel.propose(proposal_of(&args).unwrap(), &notes).unwrap()[0]["id"].as_str().unwrap().to_string();
        let proof = json!({ "frames": [{ "frameKey": "Clock@2x1", "hash": "a".repeat(64) }], "diff": { "summary": "no change" } });
        assert_eq!(channel.attach_proof(&id, proof.clone()).unwrap()["proof"], proof);
        assert_eq!(channel.proposals()[0]["proof"], proof);
        assert_eq!(channel.attach_proof("gone", proof), None);
        let big = proof_of(json!({ "frames": [], "diff": { "lines": vec!["x".repeat(100); 400] } }));
        assert!(big.get("diff").is_none() && big["cut"].as_str().unwrap().contains("the diff is left out"));
    }

    #[test]
    fn a_proof_is_held_to_its_cap_whole_and_to_frames_of_a_key_a_hash_and_numbers() {
        let frame =
            |key: &str, hash: &str| json!({ "frameKey": key, "hash": hash, "width": 310, "height": 87, "dpr": 1.25, "path": "native" });
        let good = json!({ "frames": [frame("Clock@zone:a1", &"b".repeat(64))], "diff": { "summary": "ok" } });
        assert_eq!(proof_of(good.clone()), good);
        assert_eq!(proof_of(json!({ "none": "n".repeat(900) }))["none"].as_str().unwrap().len(), PROOF_TEXT_MAX);
        // frames the page cannot have sent: too many, a key or a hash that is not one, another field, a number that is text
        let many = json!({ "frames": vec![frame("Clock@2x1", &"b".repeat(64)); PROOF_FRAMES_MAX + 1] });
        let bad = [
            many,
            json!({ "frames": [frame("Clock@2x1", "../../etc")] }),
            json!({ "frames": [frame("<b>@1", &"b".repeat(64))] }),
            json!({ "frames": [{ "frameKey": "Clock@2x1", "extra": "x".repeat(900_000) }] }),
            json!({ "frames": [{ "frameKey": "Clock@2x1", "width": "wide" }] }),
            json!({ "frames": "x" }),
            json!({}),
        ];
        for proof in bad {
            assert!(proof_of(proof.clone())["none"].as_str().unwrap().contains("not at most 8 frames"), "{proof}");
        }
        // a field the page added is not kept; a frame list over the cap with its diff gone is no proof
        assert_eq!(proof_of(json!({ "frames": [], "junk": "x".repeat(100_000) })), json!({ "frames": [] }));
        let long = json!({ "frames": vec![json!({ "frameKey": "Clock@2x1", "none": "y".repeat(10_000) }); PROOF_FRAMES_MAX] });
        assert!(proof_of(long).to_string().len() <= PROOF_MAX_BYTES);
        let huge = json!({ "frames": vec![frame(&format!("Clock@{}", "9".repeat(150)), &"b".repeat(64)); PROOF_FRAMES_MAX], "diff": { "x": "y".repeat(40_000) } });
        let kept = proof_of(huge);
        assert!(kept.get("diff").is_none() && crate::json::stringify(&kept).len() <= PROOF_MAX_BYTES, "{kept}");
    }
}

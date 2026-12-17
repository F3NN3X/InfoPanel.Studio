// Widget QA's notes for a built page (`?qa`, src/qa/data/notes-store.ts): the owner's and a widget author's notes on what they
// saw, kept in DATA_DIR/qa-notes.json. Under `npm run dev` the page writes the repo's notes.json through Vite instead
// (src/qa/data/notes-dev.ts); this is the same writer for the app, with the same guards. A server started for that dev page
// (`npm run dev:server`, tools/start.mjs `--dev`) is given that file (`DEV_ENV`), so qa_inbox and a confirmed proposal read and
// write the notes the dev page shows:
//
// - debug mode only, as the `?qa` page itself (404 while it is off);
// - this machine only: a loopback peer, a loopback `Host`, and an `Origin`, when there is one, of a page on this machine and of this
//   server's port (or the Vite dev server's, which forwards `/api` here: `DEV_PORT`);
// - no cross-site request, and every request carries `X-QA-Notes: 1` (a cross-site page can't send it without a preflight,
//   which nothing here answers); a write is JSON, at most 64 KB, and comes from a page: `Sec-Fetch-Site: same-origin` and a local
//   `Origin` (`page_only`), which a plain HTTP client does not send, so an agent's shell can't mark a note fixed past the owner. A
//   local program that forges both headers gets through;
// - an edit is checked, applied to the file as it is, the result checked again (and held under 1 MB), and written whole
//   (`store::write_atomic`); a batch (`{ edits }`, an import) is all or nothing. Reads and writes take one lock, so a read never
//   meets the rename half done.
//
// The rules (what a widget id, a frame key and a note are; how an edit applies) are notes-file.ts's, ported: the cases in
// tests/fixtures/qa/notes-rules.json are the one source of truth, and both checkers are tested against them.
//
// GET  /api/qa/notes   → 200 the notes file (`{}` before the first note)
// POST /api/qa/notes   a `NoteEdit` (or `{ edits: [...] }`) → 200 the notes file after it

use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use axum::body::Body;
use axum::http::{Method, Response};
use serde_json::{Map, Value};

use crate::http::{self, Req};
use crate::request_guard::{hostname_of, is_loopback, Refusal};
use crate::{js, json, store, App};

pub const FILE: &str = "qa-notes.json";
/// The notes file a dev setup names in place of DATA_DIR/qa-notes.json: the repo's `src/qa/data/notes.json`, which the Vite dev page
/// writes (set by tools/start.mjs `--dev` only).
pub const DEV_ENV: &str = "DASHBOARD_QA_NOTES";
/// The header every request carries (notes-file.ts `NOTES_HEADER`).
pub const HEADER: &str = "x-qa-notes";
pub const MAX_BODY: usize = 64 * 1024;
/// Longest note text, in UTF-16 units as JavaScript counts a string's length (notes-file.ts `NOTE_MAX`).
pub const NOTE_MAX: usize = 2000;
/// Longest `at` (UTF-16 units), widget id, and whole file as written (UTF-8 bytes): notes-file.ts's `AT_MAX`, `WIDGET_ID_MAX`, `NOTES_MAX_BYTES`.
pub const AT_MAX: usize = 300;
pub const WIDGET_ID_MAX: usize = 64;
pub const NOTES_MAX_BYTES: usize = 1024 * 1024;
/// Longest string in an accepted finding, and most edges it names (notes-file.ts's `FINDING_STR_MAX`, `FINDING_EDGES_MAX`).
pub const FINDING_STR_MAX: usize = 300;
pub const FINDING_EDGES_MAX: usize = 4;
/// The fields V3 adds to a note (anchor, markup, reference images, the before image), in the order the file writes them
/// (notes-file.ts `NOTE_EXTRA_KEYS`).
pub const NOTE_EXTRA_KEYS: [&str; 5] = ["anchor", "markup", "images", "before", "tweak"];
/// Most reference images a note holds, shapes in its markup, styles in its anchor, and longest anchor text.
pub const NOTE_IMAGES_MAX: usize = 4;
pub const MARKUP_SHAPES_MAX: usize = 4;
pub const ANCHOR_STYLES_MAX: usize = 12;
pub const ANCHOR_STR_MAX: usize = 300;
/// Most changes a tweak holds, longest text in one, and the properties it may change (notes-file.ts's `TWEAK_CHANGES_MAX`, `TWEAK_STR_MAX`, `TWEAK_PROPERTIES`).
pub const TWEAK_CHANGES_MAX: usize = 24;
pub const TWEAK_STR_MAX: usize = 120;
const TWEAK_PROPERTIES: [&str; 6] = ["font-size", "font-weight", "padding", "gap", "color", "hidden"];
const STATUSES: [&str; 2] = ["open", "fixed"];
/// The Vite dev server's port (vite.config.ts `server.port`): its page reaches this server through Vite's `/api` proxy, so its
/// `Origin` is the one other this server takes, in a debug build only: a release build is no one's dev setup, and 5173 is the port
/// of any other project's Vite.
pub const DEV_PORT: u16 = 5173;
const LOOPBACK_HOSTS: [&str; 3] = ["localhost", "127.0.0.1", "[::1]"];

/// A notes file: widget ids to their notes by frame key.
pub type Notes = Map<String, Value>;
/// Why a read or a write failed: its status and message.
pub type Failed = (u16, String);

/// `/^([A-Za-z][\w-]*|recipe:[a-z0-9][a-z0-9-]{0,47})$/`, at most `WIDGET_ID_MAX` long: a built-in's id (`CpuMonitor`), or a recipe's as
/// its package names it (`recipe:cpu-card`, recipe.schema.json's `id`).
pub fn is_widget_id(s: &str) -> bool {
    if s.len() > WIDGET_ID_MAX {
        return false;
    }
    if let Some(name) = s.strip_prefix("recipe:") {
        let lower = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit();
        return (1..=48).contains(&name.len()) && name.chars().next().is_some_and(lower) && name.chars().all(|c| lower(c) || c == '-');
    }
    let mut chars = s.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphabetic()) && chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// `/^accept:/`: an accepted finding's entry, not a note.
pub fn is_accept_key(s: &str) -> bool {
    s.starts_with("accept:")
}

/// `/^((\*|\d+x\d+|view:[\w-]+)(~\d+)?|accept:[a-z]+-[0-9a-f]{8}(~\d+)?)$/`: the widget, a span or a view, with `~<n>` for a second
/// note on it and on (`2x1~2`), or an accepted finding (`~<n>`: its id's duplicate suffix). A checker from before several notes per frame
/// refuses a `~<n>` note key, so an older app or importer refuses such a file whole instead of dropping a note.
pub fn is_note_key(s: &str) -> bool {
    let digits = |d: &str| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit());
    if s.starts_with("accept:") {
        return is_frame_key(s);
    }
    match s.split_once('~') {
        Some((frame, n)) => digits(n) && is_frame_key(frame),
        None => is_frame_key(s),
    }
}

/// The widget, a span, a view or an accepted finding: `is_note_key` without a note's `~<n>`.
fn is_frame_key(s: &str) -> bool {
    let digits = |d: &str| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit());
    if s == "*" {
        return true;
    }
    if let Some(id) = s.strip_prefix("accept:") {
        return id.split_once('-').is_some_and(|(kind, rest)| {
            let (hash, dup) = rest.split_once('~').map_or((rest, None), |(hash, dup)| (hash, Some(dup)));
            !kind.is_empty()
                && dup.is_none_or(digits)
                && kind.bytes().all(|b| b.is_ascii_lowercase())
                && hash.len() == 8
                && hash.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        });
    }
    if let Some(view) = s.strip_prefix("view:") {
        return !view.is_empty() && view.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    }
    s.split_once('x').is_some_and(|(c, r)| digits(c) && digits(r))
}

/// `String(value)`, a missing value as `undefined`.
fn js_string(value: Option<&Value>) -> String {
    match value {
        None => "undefined".into(),
        Some(Value::Null) => "null".into(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => js::json_number_to_string(n),
        Some(Value::Array(items)) => {
            items.iter().map(|v| if v.is_null() { String::new() } else { js_string(Some(v)) }).collect::<Vec<_>>().join(",")
        }
        Some(Value::Object(_)) => "[object Object]".into(),
    }
}

/// What is wrong with an accepted finding (an `accept:` entry's `finding`); none: `None`.
fn finding_problem(f: Option<&Value>) -> Option<String> {
    let Some(Value::Object(o)) = f else { return Some("finding is not an object".into()) };
    let extra: Vec<&str> = json::keys(o)
        .into_iter()
        .map(String::as_str)
        .filter(|k| !matches!(*k, "kind" | "frameKey" | "evidence" | "edges" | "amounts" | "dx" | "dy"))
        .collect();
    if !extra.is_empty() {
        return Some(format!("unknown finding field {}", extra.join(", ")));
    }
    for k in ["kind", "frameKey"] {
        if !o.get(k).and_then(Value::as_str).is_some_and(|t| !t.is_empty()) {
            return Some(format!("finding {k} is not text"));
        }
    }
    for k in ["kind", "frameKey", "evidence"] {
        if o.get(k).and_then(Value::as_str).is_some_and(|t| t.encode_utf16().count() > FINDING_STR_MAX) {
            return Some(format!("finding {k} longer than {FINDING_STR_MAX} characters"));
        }
    }
    if o.get("evidence").is_some_and(|e| !e.is_string()) {
        return Some("finding evidence is not text".into());
    }
    if let Some(edge) = o.get("edges") {
        let ok = edge.as_array().is_some_and(|edges| {
            edges.len() <= FINDING_EDGES_MAX
                && edges.iter().all(|e| e.as_str().is_some_and(|e| !e.is_empty() && e.encode_utf16().count() <= FINDING_STR_MAX))
        });
        if !ok {
            return Some(format!("finding edges is not up to {FINDING_EDGES_MAX} edge names"));
        }
    }
    if let Some(a) = o.get("amounts") {
        let ok = a.as_object().is_some_and(|m| m.len() <= FINDING_EDGES_MAX && m.values().all(|n| n.as_f64().is_some_and(f64::is_finite)));
        if !ok {
            return Some(format!("finding amounts is not up to {FINDING_EDGES_MAX} finite numbers"));
        }
    }
    for k in ["dx", "dy"] {
        if o.get(k).is_some_and(|n| !n.as_f64().is_some_and(f64::is_finite)) {
            return Some(format!("finding {k} is not a finite number"));
        }
    }
    None
}

/// Whether `v` is text of at most `max` characters (UTF-16 units, as the page counts them).
fn text_within(v: Option<&Value>, max: usize) -> bool {
    v.and_then(Value::as_str).is_some_and(|s| s.encode_utf16().count() <= max)
}

/// Whether `v` is an image's name: 64 lowercase hex digits.
fn is_image_name(v: &Value) -> bool {
    v.as_str().is_some_and(crate::qa_images::is_hash)
}

fn is_finite(v: Option<&Value>) -> bool {
    v.is_some_and(|n| n.as_f64().is_some_and(f64::is_finite))
}

fn anchor_ok(a: &Value) -> bool {
    let Some(o) = a.as_object() else { return false };
    if json::keys(o).into_iter().any(|k| !matches!(k.as_str(), "part" | "box" | "styles" | "src")) {
        return false;
    }
    if !text_within(o.get("part"), ANCHOR_STR_MAX) || o["part"].as_str().is_some_and(str::is_empty) {
        return false;
    }
    if !o.get("box").and_then(Value::as_array).is_some_and(|b| b.len() == 4 && b.iter().all(|n| is_finite(Some(n)))) {
        return false;
    }
    let Some(styles) = o.get("styles").and_then(Value::as_object) else { return false };
    if styles.len() > ANCHOR_STYLES_MAX
        || styles.iter().any(|(k, v)| k.encode_utf16().count() > ANCHOR_STR_MAX || !text_within(Some(v), ANCHOR_STR_MAX))
    {
        return false;
    }
    o.get("src").is_none_or(|s| text_within(Some(s), ANCHOR_STR_MAX))
}

fn markup_ok(m: &Value) -> bool {
    let Some(o) = m.as_object() else { return false };
    if json::keys(o).into_iter().any(|k| !matches!(k.as_str(), "boxes" | "arrows")) {
        return false;
    }
    let shapes = |list: Option<&Value>, keys: &[&str]| {
        list.is_none_or(|l| {
            l.as_array().is_some_and(|l| {
                l.len() <= MARKUP_SHAPES_MAX
                    && l.iter().all(|s| s.as_object().is_some_and(|s| s.len() == keys.len() && keys.iter().all(|k| is_finite(s.get(*k)))))
            })
        })
    };
    shapes(o.get("boxes"), &["x", "y", "w", "h"]) && shapes(o.get("arrows"), &["x1", "y1", "x2", "y2"])
}

/// What is wrong with a note's tweak; none: `None`.
fn tweak_problem(t: &Value) -> Option<String> {
    let Some(o) = t.as_object() else { return Some("tweak is not an object".into()) };
    let extra: Vec<&str> =
        json::keys(o).into_iter().map(String::as_str).filter(|k| !matches!(*k, "changes" | "before" | "after")).collect();
    if !extra.is_empty() {
        return Some(format!("unknown tweak field {}", extra.join(", ")));
    }
    let Some(changes) = o.get("changes").and_then(Value::as_array).filter(|c| !c.is_empty() && c.len() <= TWEAK_CHANGES_MAX) else {
        return Some(format!("tweak changes is not 1 to {TWEAK_CHANGES_MAX} changes"));
    };
    for c in changes {
        let text = |k: &str| c.get(k).and_then(Value::as_str).filter(|s| s.encode_utf16().count() <= TWEAK_STR_MAX);
        let ok = c.as_object().is_some_and(|m| m.len() == 4) && ["part", "property", "from", "to"].iter().all(|k| text(k).is_some());
        if !ok {
            return Some(format!("a tweak change is a part, property, from and to, each text of at most {TWEAK_STR_MAX} characters"));
        }
        if !TWEAK_PROPERTIES.contains(&text("property").unwrap_or_default()) {
            return Some(format!("tweak property {} is not one of {}", json::stringify(&c["property"]), TWEAK_PROPERTIES.join(", ")));
        }
    }
    for k in ["before", "after"] {
        if o.get(k).is_some_and(|h| !is_image_name(h)) {
            return Some(format!("tweak {k} is not an image name"));
        }
    }
    None
}

/// What is wrong with a note's V3 and V5 fields; none: `None`.
fn extras_problem(o: &Map<String, Value>) -> Option<String> {
    if o.get("anchor").is_some_and(|a| !anchor_ok(a)) {
        return Some("anchor is not { part, box, styles, src? }".into());
    }
    if o.get("markup").is_some_and(|m| !markup_ok(m)) {
        return Some("markup is not boxes and arrows as fractions of the frame".into());
    }
    if o.get("images").is_some_and(|i| !i.as_array().is_some_and(|i| i.len() <= NOTE_IMAGES_MAX && i.iter().all(is_image_name))) {
        return Some(format!("images is not up to {NOTE_IMAGES_MAX} image names"));
    }
    let before_ok = |b: &Value| {
        b.as_object().is_some_and(|b| {
            json::keys(b).into_iter().all(|k| matches!(k.as_str(), "hash" | "path"))
                && b.get("hash").is_some_and(is_image_name)
                && text_within(b.get("path"), ANCHOR_STR_MAX)
                && b["path"].as_str().is_some_and(|p| !p.is_empty())
        })
    };
    if o.get("before").is_some_and(|b| !before_ok(b)) {
        return Some("before is not { hash, path }".into());
    }
    o.get("tweak").and_then(tweak_problem)
}

/// What is wrong with one note, filed under `key`; none: `None`. An `accept:` key takes an accepted entry only, and only it does.
fn note_problem(n: Option<&Value>, key: &str) -> Option<String> {
    let accept = is_accept_key(key);
    let text = match n {
        Some(Value::String(s)) => Some(s.as_str()),
        Some(Value::Object(o)) => o.get("text").and_then(Value::as_str),
        _ => None,
    };
    let Some(text) = text.filter(|t| accept || !js::trim(t).is_empty()) else { return Some("no text".into()) };
    if text.encode_utf16().count() > NOTE_MAX {
        return Some(format!("longer than {NOTE_MAX} characters"));
    }
    if accept && n.is_some_and(Value::is_string) {
        return Some("an accepted finding is not a note".into());
    }
    if let Some(Value::Object(o)) = n {
        let extra: Vec<&str> = json::keys(o)
            .into_iter()
            .map(String::as_str)
            .filter(|k| !matches!(*k, "text" | "status" | "at") && !(if accept { *k == "finding" } else { NOTE_EXTRA_KEYS.contains(k) }))
            .collect();
        if !extra.is_empty() {
            return Some(format!("unknown field {}", extra.join(", ")));
        }
        if accept && o.get("status").and_then(Value::as_str) != Some("accepted") {
            return Some("an accepted finding's status is accepted".into());
        }
        if let Some(status) = o.get("status").filter(|s| !accept && !s.as_str().is_some_and(|s| STATUSES.contains(&s))) {
            return Some(format!("status {} is not open or fixed", json::stringify(status)));
        }
        match o.get("at") {
            Some(Value::String(at)) if at.encode_utf16().count() > AT_MAX => return Some(format!("at longer than {AT_MAX} characters")),
            Some(at) if !at.is_string() => return Some("at is not text".into()),
            _ => {}
        }
        if accept {
            return finding_problem(o.get("finding"));
        }
        return extras_problem(o);
    }
    None
}

/// What is wrong with a notes file's shape: widget ids, frame keys and notes; none: empty.
pub fn notes_problems(file: &Value) -> Vec<String> {
    let Some(file) = file.as_object() else { return vec!["not an object of widgets".into()] };
    json::keys(file)
        .into_iter()
        .flat_map(|id| {
            if !is_widget_id(id) {
                return vec![format!("{id}: not a widget id")];
            }
            let Some(by_key) = file[id].as_object() else { return vec![format!("{id}: not an object of frames")] };
            json::keys(by_key)
                .into_iter()
                .filter_map(|key| {
                    if !is_note_key(key) {
                        return Some(format!("{id} {key}: not a span, a view or *"));
                    }
                    note_problem(by_key.get(key), key).map(|p| format!("{id} {key}: {p}"))
                })
                .collect()
        })
        .collect()
}

/// What is wrong with an edit before it is applied; none: `None`.
pub fn edit_problem(edit: &Value) -> Option<String> {
    one_edit_problem(edit, false)
}

fn one_edit_problem(edit: &Value, in_batch: bool) -> Option<String> {
    let empty = Map::new();
    let e = match edit {
        Value::Object(o) => o,
        Value::Array(_) => &empty,
        _ => return Some("not an edit".into()),
    };
    if let Some(clear) = e.get("clear") {
        return (clear.as_str() != Some("fixed")).then(|| "clear takes only fixed".into());
    }
    if let Some(edits) = e.get("edits") {
        if in_batch {
            return Some("a batch inside a batch".into());
        }
        let Some(edits) = edits.as_array() else { return Some("edits is not a list".into()) };
        return edits.iter().enumerate().find_map(|(i, one)| one_edit_problem(one, true).map(|p| format!("edit {}: {p}", i + 1)));
    }
    if !e.get("module").and_then(Value::as_str).is_some_and(is_widget_id) {
        return Some("no widget id".into());
    }
    if !e.get("key").and_then(Value::as_str).is_some_and(is_note_key) {
        return Some(format!("{}: not a span, a view or *", js_string(e.get("key"))));
    }
    match e.get("note") {
        Some(Value::Null) => None,
        note => note_problem(note, js_string(e.get("key")).as_str()),
    }
}

fn is_fixed(n: &Value) -> bool {
    n.get("status").and_then(Value::as_str) == Some("fixed")
}

/// A note as the file writes it: an open note is its text alone, a fixed one `{ text, status }`, and `at` or any of the V3 fields
/// `extras` (the note they come from) carries make either the object form.
fn note_of(text: &str, fixed: bool, at: Option<&str>, extras: &Value) -> Value {
    let at = at.filter(|a| !a.is_empty());
    let extras: Vec<(&str, &Value)> = NOTE_EXTRA_KEYS.iter().filter_map(|k| extras.get(*k).map(|v| (*k, v))).collect();
    if at.is_none() && !fixed && extras.is_empty() {
        return Value::String(text.into());
    }
    let mut o = Map::new();
    o.insert("text".into(), text.into());
    if fixed {
        o.insert("status".into(), "fixed".into());
    }
    if let Some(at) = at {
        o.insert("at".into(), at.into());
    }
    for (k, v) in extras {
        o.insert(k.into(), v.clone());
    }
    Value::Object(o)
}

/// An accepted finding's entry as the file writes it: `{ text, status, finding, at? }`.
fn accepted_note_of(text: &str, finding: &Value, at: Option<&str>) -> Value {
    let mut o = Map::new();
    o.insert("text".into(), text.into());
    o.insert("status".into(), "accepted".into());
    o.insert("finding".into(), finding.clone());
    if let Some(at) = at.filter(|a| !a.is_empty()) {
        o.insert("at".into(), at.into());
    }
    Value::Object(o)
}

/// The file after a checked edit; a widget left with no notes leaves the file. Keys keep their order; a new one goes last.
pub fn apply_edit(file: &Map<String, Value>, edit: &Value) -> Map<String, Value> {
    if edit.get("clear").is_none() {
        if let Some(edits) = edit.get("edits").and_then(Value::as_array) {
            return edits.iter().fold(file.clone(), |next, one| apply_edit(&next, one));
        }
    } else {
        return file
            .iter()
            .filter_map(|(id, by_key)| {
                let kept: Map<String, Value> =
                    by_key.as_object()?.iter().filter(|(_, n)| !is_fixed(n)).map(|(k, n)| (k.clone(), n.clone())).collect();
                (!kept.is_empty()).then(|| (id.clone(), Value::Object(kept)))
            })
            .collect();
    }
    let module = edit["module"].as_str().unwrap_or_default();
    let key = edit["key"].as_str().unwrap_or_default();
    let mut by_key: Map<String, Value> = file.get(module).and_then(Value::as_object).cloned().unwrap_or_default();
    match &edit["note"] {
        Value::Null => by_key = by_key.into_iter().filter(|(k, _)| k != key).collect(),
        n => {
            let text = n.as_str().or_else(|| n.get("text").and_then(Value::as_str)).unwrap_or_default();
            let at = n.get("at").and_then(Value::as_str);
            let note = match n.get("finding") {
                Some(finding) if is_accept_key(key) => accepted_note_of(js::trim(text), finding, at),
                _ => note_of(js::trim(text), is_fixed(n), at, n),
            };
            by_key.insert(key.into(), note);
        }
    }
    let mut next: Map<String, Value> = Map::new();
    for (id, v) in file {
        if id != module {
            next.insert(id.clone(), v.clone());
        } else if !by_key.is_empty() {
            next.insert(id.clone(), Value::Object(by_key.clone()));
        }
    }
    if !file.contains_key(module) && !by_key.is_empty() {
        next.insert(module.into(), Value::Object(by_key));
    }
    next
}

/// The file as written: two-space JSON and a final line end, in `eol`.
pub fn notes_json(file: &Map<String, Value>, eol: &str) -> String {
    let text = serde_json::to_string_pretty(file).unwrap_or_else(|_| "{}".into());
    format!("{text}\n").replace('\n', eol)
}

/// What is wrong with a file of `bytes` as written; none: `None`.
pub fn size_problem(bytes: usize) -> Option<String> {
    (bytes > NOTES_MAX_BYTES).then(|| format!("the notes would be {bytes} bytes, over {NOTES_MAX_BYTES}"))
}

/// What a Widget QA route says when it refuses: its name (each message starts with it), and what it says while debug mode is off
/// and to a method it does not take.
#[derive(Debug, Clone, Copy)]
pub struct Route {
    pub name: &'static str,
    pub off: &'static str,
    pub methods: &'static str,
}

const NOTES: Route = Route {
    name: "notes",
    off: "Widget QA's notes are kept in debug mode only: turn it on in Settings > Diagnostics.",
    methods: "GET the file or POST an edit",
};

/// Why a request to the notes may not go on; allowed: `None`. Debug mode, this machine and this server (`port`), the header, and a
/// write as JSON.
pub fn refusal(debug: bool, port: u16, req: &Req) -> Option<Refusal> {
    page_refusal(debug, port, req, &NOTES)
}

/// `refusal` for any Widget QA route a page calls (`/api/qa/*`): every one holds the notes' guards and takes `X-QA-Notes: 1`.
pub fn page_refusal(debug: bool, port: u16, req: &Req, route: &Route) -> Option<Refusal> {
    let (host, origin, site) = (req.header("host"), req.header("origin"), req.header("sec-fetch-site"));
    let (marker, content_type) = (req.header(HEADER), req.header("content-type"));
    let asked = Asked {
        method: &req.method,
        port,
        peer: Some(&req.peer),
        host: host.as_deref(),
        origin: origin.as_deref(),
        site: site.as_deref(),
        marker: marker.as_deref(),
        content_type: content_type.as_deref(),
    };
    page_refusal_of(debug, &asked, route)
}

/// What a request to the notes says of itself: its method, peer address and the headers the guards read, and the port the server
/// listens on.
#[derive(Debug, Clone, Copy)]
pub struct Asked<'a> {
    pub method: &'a Method,
    pub port: u16,
    pub peer: Option<&'a str>,
    pub host: Option<&'a str>,
    pub origin: Option<&'a str>,
    pub site: Option<&'a str>,
    pub marker: Option<&'a str>,
    pub content_type: Option<&'a str>,
}

pub fn refusal_of(debug: bool, asked: &Asked) -> Option<Refusal> {
    page_refusal_of(debug, asked, &NOTES)
}

pub fn page_refusal_of(debug: bool, asked: &Asked, route: &Route) -> Option<Refusal> {
    let Asked { method, port, peer, host, origin, site, marker, content_type } = *asked;
    let name = route.name;
    if !debug {
        return Some(Refusal::new(404, route.off));
    }
    if method != Method::GET && method != Method::POST {
        return Some(Refusal::new(405, format!("{name}: {}", route.methods)));
    }
    if let Some(refusal) = local_refusal(name, peer, host, origin, port) {
        return Some(refusal);
    }
    if site.is_some_and(|s| s != "same-origin" && s != "none") {
        return Some(Refusal::new(403, format!("{name}: a cross-site request")));
    }
    if marker != Some("1") {
        return Some(Refusal::new(403, format!("{name}: a request carries X-QA-Notes: 1")));
    }
    if method == Method::POST && !is_json(content_type) {
        return Some(Refusal::new(415, format!("{name}: send application/json")));
    }
    None
}

/// Why a request is not from this machine: a loopback peer, a loopback `Host`, and an `Origin`, when there is one, of a page on this
/// machine (the DNS-rebinding rule) served by this server, on its `port`, or in a debug build by the Vite dev server (`DEV_PORT`), and
/// over http; allowed: `None`. A page of another local server (another port) is not this one's. Every Widget QA route holds it, `/mcp` too.
pub fn local_refusal(name: &str, peer: Option<&str>, host: Option<&str>, origin: Option<&str>, port: u16) -> Option<Refusal> {
    local_refusal_in(name, peer, host, origin, port, cfg!(debug_assertions))
}

/// `local_refusal`, with whether the Vite dev server's origin (`DEV_PORT`) is taken (`dev`: a debug build).
pub fn local_refusal_in(name: &str, peer: Option<&str>, host: Option<&str>, origin: Option<&str>, port: u16, dev: bool) -> Option<Refusal> {
    if !is_loopback(peer) || !hostname_of(host).is_some_and(|h| LOOPBACK_HOSTS.contains(&h.as_str())) {
        return Some(Refusal::new(403, format!("{name}: served to this machine only")));
    }
    if let Some(origin) = origin {
        let url = url::Url::parse(origin).ok();
        let host = url.as_ref().and_then(|u| u.host_str().map(str::to_ascii_lowercase));
        if !host.is_some_and(|h| LOOPBACK_HOSTS.contains(&h.as_str())) {
            return Some(Refusal::new(403, format!("{name}: the page is not one on this machine")));
        }
        let at = url.as_ref().filter(|u| u.scheme() == "http").and_then(url::Url::port_or_known_default);
        if !at.is_some_and(|p| p == port || (dev && p == DEV_PORT)) {
            return Some(Refusal::new(403, format!("{name}: the page is not this server's")));
        }
    }
    None
}

/// Why a write is not a page's; allowed: `None`. Only a page sends `Sec-Fetch-Site: same-origin` and an `Origin` (`page_refusal` has
/// checked it is local); a plain HTTP client sends neither. It keeps an agent's ordinary tools from writing what the owner does in the
/// page (a note marked fixed, a proposal confirmed, a command's answer), not a local program that forges both headers.
pub fn page_only(site: Option<&str>, origin: Option<&str>, message: &str) -> Option<Refusal> {
    (site != Some("same-origin") || origin.is_none()).then(|| Refusal::new(403, message))
}

/// Whether two notes say the same: their text, status and where they were seen, whatever form the file gives them (a plain text is
/// an open note seen nowhere). The page's stale test is the same (src/qa/page/index.tsx `proposalOf`).
pub fn same_note(a: &Value, b: &Value) -> bool {
    let fields = |n: &Value| {
        let text = n.as_str().or_else(|| n.get("text").and_then(Value::as_str)).unwrap_or_default().to_string();
        let status = n.get("status").and_then(Value::as_str).unwrap_or("open").to_string();
        let at = n.get("at").and_then(Value::as_str).unwrap_or_default().to_string();
        (text, status, at)
    };
    fields(a) == fields(b)
}

/// Whether a `Content-Type` says JSON.
pub fn is_json(content_type: Option<&str>) -> bool {
    js::trim(content_type.unwrap_or("").split(';').next().unwrap_or("")).eq_ignore_ascii_case("application/json")
}

/// The notes file in the data folder, written one edit at a time.
pub struct QaNotes {
    file: PathBuf,
    write: Mutex<()>,
}

impl QaNotes {
    pub fn new(data_dir: &Path) -> Self {
        Self::at(data_dir.join(FILE))
    }

    /// The notes in `file`: the data folder's, or the one a dev setup names (`DEV_ENV`).
    pub fn at(file: PathBuf) -> Self {
        Self { file, write: Mutex::new(()) }
    }

    /// The file's name, for a message.
    fn name(&self) -> std::borrow::Cow<'_, str> {
        self.file.file_name().map_or(FILE.into(), |n| n.to_string_lossy())
    }

    /// The file and its line end; none yet: empty. One that does not read, or is not a notes file now: the status and why.
    fn read(&self) -> Result<(Notes, &'static str), Failed> {
        let text = match store::read_text(&self.file) {
            // a BOM an editor left reads as nothing
            Ok(text) => text.strip_prefix('\u{feff}').map(String::from).unwrap_or(text),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok((Map::new(), "\n")),
            Err(e) => return Err((500, format!("notes: {} could not be read: {e}", self.name()))),
        };
        let Some(value) = json::parse(&text) else { return Err((500, format!("notes: {} is not JSON", self.name()))) };
        if let Some(broken) = notes_problems(&value).into_iter().next() {
            return Err((409, format!("notes: {} is not a notes file now ({broken}); fix it by hand first", self.name())));
        }
        let eol = if text.contains("\r\n") { "\r\n" } else { "\n" };
        Ok((value.as_object().cloned().unwrap_or_default(), eol))
    }

    /// The notes now.
    pub fn get(&self) -> Result<Notes, Failed> {
        let _held = self.write.lock().unwrap_or_else(PoisonError::into_inner);
        self.read().map(|(file, _)| file)
    }

    /// Applies a checked edit to the file as it is, checks the result and writes it whole; the file it wrote.
    pub fn edit(&self, edit: &Value) -> Result<Notes, Failed> {
        if let Some(problem) = edit_problem(edit) {
            return Err((400, format!("notes: {problem}")));
        }
        let _held = self.write.lock().unwrap_or_else(PoisonError::into_inner);
        let (current, eol) = self.read()?;
        self.write_edit(&current, eol, edit)
    }

    /// The note on `widget` at `key` as the file has it; none: `None`.
    pub fn note(&self, widget: &str, key: &str) -> Result<Option<Value>, Failed> {
        let _held = self.write.lock().unwrap_or_else(PoisonError::into_inner);
        Ok(self.read()?.0.get(widget).and_then(|by_key| by_key.get(key)).cloned())
    }

    /// Marks the note on `widget` at `key` fixed, its text and `at` kept (a proposal of the agent's, which the owner confirmed, qa_channel.rs),
    /// as long as it is still `was`, the note the proposal was made on; the file it wrote. No such note: 404; another note now: 409.
    pub fn mark_fixed(&self, widget: &str, key: &str, was: &Value) -> Result<Notes, Failed> {
        let _held = self.write.lock().unwrap_or_else(PoisonError::into_inner);
        let (current, eol) = self.read()?;
        let Some(note) = current.get(widget).and_then(|by_key| by_key.get(key)) else {
            return Err((404, format!("notes: no note on {widget} {key}")));
        };
        if !same_note(note, was) {
            return Err((409, format!("notes: the note on {widget} {key} changed after the agent proposed it fixed; reject the proposal")));
        }
        let text = note.as_str().or_else(|| note.get("text").and_then(Value::as_str)).unwrap_or_default();
        let edit =
            serde_json::json!({ "module": widget, "key": key, "note": note_of(text, true, note.get("at").and_then(Value::as_str), note) });
        if let Some(problem) = edit_problem(&edit) {
            return Err((400, format!("notes: {problem}")));
        }
        self.write_edit(&current, eol, &edit)
    }

    /// Applies a checked edit to `current`, checks the result and writes it whole; held under the lock.
    fn write_edit(&self, current: &Notes, eol: &str, edit: &Value) -> Result<Notes, Failed> {
        let next = apply_edit(current, edit);
        if let Some(problem) = notes_problems(&Value::Object(next.clone())).into_iter().next() {
            return Err((400, format!("notes: {problem}")));
        }
        let text = notes_json(&next, eol);
        if let Some(problem) = size_problem(text.len()) {
            return Err((409, format!("notes: {problem}")));
        }
        store::write_atomic(&self.file, text.as_bytes()).map_err(|e| (500, format!("notes: {} could not be written: {e}", self.name())))?;
        Ok(next)
    }
}

/// GET and POST /api/qa/notes.
pub async fn handle(app: &App, mut req: Req) -> std::io::Result<Response<Body>> {
    if let Some(refusal) = refusal(app.cfg.debug, app.port, &req) {
        return Ok(http::text(refusal.status, refusal.message));
    }
    let answer = |r: Result<Notes, Failed>| match r {
        Ok(file) => http::json(200, &Value::Object(file)),
        Err((status, message)) => http::text(status, message),
    };
    if req.method == Method::GET {
        return Ok(answer(app.qa_notes.get()));
    }
    if let Some(refusal) =
        page_only(req.header("sec-fetch-site").as_deref(), req.header("origin").as_deref(), "notes: an edit is made in the Widget QA page")
    {
        return Ok(http::text(refusal.status, refusal.message));
    }
    let edit = match req.read_body(MAX_BODY).await {
        Ok(body) => json::parse(&body),
        Err(http::BodyRefused) => return Ok(http::closing(http::text(413, "notes: the edit is too large"))),
    };
    let Some(edit) = edit else { return Ok(http::text(400, "notes: the edit is not JSON")) };
    let wrote = app.qa_notes.edit(&edit);
    // a proposal whose note this fixed or deleted goes
    if wrote.is_ok() {
        app.qa_channel.prune(&app.qa_notes);
    }
    Ok(answer(wrote))
}

#[cfg(test)]
mod tests {
    use super::*;

    const RULES: &str = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../../tests/fixtures/qa/notes-rules.json"));

    fn rules() -> Value {
        serde_json::from_str(RULES).unwrap()
    }

    #[test]
    fn checks_each_edit_as_notes_file_ts_does() {
        for case in rules()["edits"].as_array().unwrap() {
            assert_eq!(edit_problem(&case["edit"]), case["problem"].as_str().map(String::from), "{}", case["edit"]);
        }
    }

    #[test]
    fn checks_each_file_as_notes_file_ts_does() {
        for case in rules()["files"].as_array().unwrap() {
            let want: Vec<String> = case["problems"].as_array().unwrap().iter().map(|p| p.as_str().unwrap().to_string()).collect();
            assert_eq!(notes_problems(&case["file"]), want, "{}", case["file"]);
        }
    }

    #[test]
    fn applies_each_edit_as_notes_file_ts_does_keys_in_order() {
        for case in rules()["applies"].as_array().unwrap() {
            let next = apply_edit(case["file"].as_object().unwrap(), &case["edit"]);
            assert_eq!(json::stringify(&Value::Object(next)), json::stringify(&case["after"]), "{}", case["edit"]);
        }
    }

    #[test]
    fn a_widget_id_is_a_built_ins_or_a_recipes_as_its_package_names_it() {
        for id in ["CpuMonitor", "My-Widget_2", "recipe:cpu-card", "recipe:0", &format!("recipe:{}", "x".repeat(48))] {
            assert!(is_widget_id(id), "{id}");
        }
        for id in ["recipe:CPU", "recipe:-cpu", "recipe:", &format!("recipe:{}", "x".repeat(49)), "ext:acme.clock", "recipe:../x", "2Fast"]
        {
            assert!(!is_widget_id(id), "{id}");
        }
    }

    #[test]
    fn writes_the_file_as_it_is_checked_in() {
        let file = serde_json::json!({ "A": { "1x1": "t" } });
        assert_eq!(notes_json(file.as_object().unwrap(), "\n"), "{\n  \"A\": {\n    \"1x1\": \"t\"\n  }\n}\n");
        assert_eq!(notes_json(file.as_object().unwrap(), "\r\n"), "{\r\n  \"A\": {\r\n    \"1x1\": \"t\"\r\n  }\r\n}\r\n");
        assert_eq!(notes_json(&Map::new(), "\n"), "{}\n");
    }

    #[test]
    fn the_vite_dev_origin_is_taken_in_a_debug_build_only() {
        let local = |dev: bool, origin: &str| {
            local_refusal_in("qa", Some("127.0.0.1"), Some("localhost:3922"), Some(origin), 3922, dev).map(|r| r.status)
        };
        assert_eq!(local(true, "http://localhost:5173"), None);
        assert_eq!(local(false, "http://localhost:5173"), Some(403), "a release build is no dev setup, and 5173 is any project's Vite");
        assert_eq!(local(false, "http://localhost:3922"), None, "its own origin always");
        assert_eq!(local(true, "http://localhost:5174"), Some(403));
        // the build under test is a debug one, where the plain function takes it too
        assert_eq!(
            local_refusal("qa", Some("127.0.0.1"), Some("localhost:3922"), Some("http://localhost:5173"), 3922).is_none(),
            cfg!(debug_assertions)
        );
    }

    #[test]
    fn refuses_debug_off_another_machine_another_page_no_header_and_a_write_not_json() {
        let at = |m: &Method, peer: &str, host: &str, origin: Option<&str>, site: Option<&str>, marker: Option<&str>, ct: Option<&str>| {
            let asked = Asked { method: m, port: 3922, peer: Some(peer), host: Some(host), origin, site, marker, content_type: ct };
            refusal_of(true, &asked).map(|r| r.status)
        };
        let ok = |m: &Method, peer: &str, origin: Option<&str>, site: Option<&str>, marker: Option<&str>, ct: Option<&str>| {
            at(m, peer, "127.0.0.1:3922", origin, site, marker, ct)
        };
        let json = Some("application/json; charset=utf-8");
        let get = Asked {
            method: &Method::GET,
            port: 3922,
            peer: Some("127.0.0.1"),
            host: Some("127.0.0.1:3922"),
            origin: None,
            site: None,
            marker: Some("1"),
            content_type: None,
        };
        let off = refusal_of(false, &get);
        assert_eq!(off.map(|r| r.status), Some(404));
        assert_eq!(ok(&Method::GET, "127.0.0.1", None, None, Some("1"), None), None);
        assert_eq!(at(&Method::POST, "::1", "localhost:5173", Some("http://localhost:5173"), Some("same-origin"), Some("1"), json), None);
        assert_eq!(at(&Method::POST, "::ffff:127.0.0.1", "[::1]:3922", Some("http://[::1]:3922"), None, Some("1"), json), None);
        assert_eq!(ok(&Method::PUT, "127.0.0.1", None, None, Some("1"), json), Some(405));
        assert_eq!(ok(&Method::OPTIONS, "127.0.0.1", None, None, None, None), Some(405));
        assert_eq!(ok(&Method::GET, "192.168.1.20", None, None, Some("1"), None), Some(403));
        assert_eq!(at(&Method::GET, "127.0.0.1", "studio-pc:3922", None, None, Some("1"), None), Some(403));
        assert_eq!(ok(&Method::POST, "127.0.0.1", Some("http://studio-pc:3922"), None, Some("1"), json), Some(403));
        assert_eq!(ok(&Method::POST, "127.0.0.1", Some("null"), None, Some("1"), json), Some(403));
        // a page on this machine, but another server's: another port, the default one, or https
        assert_eq!(ok(&Method::POST, "127.0.0.1", Some("http://127.0.0.1:8080"), Some("same-origin"), Some("1"), json), Some(403));
        assert_eq!(ok(&Method::POST, "127.0.0.1", Some("http://localhost"), Some("same-origin"), Some("1"), json), Some(403));
        assert_eq!(ok(&Method::POST, "127.0.0.1", Some("https://127.0.0.1:3922"), Some("same-origin"), Some("1"), json), Some(403));
        assert_eq!(ok(&Method::POST, "127.0.0.1", Some("http://127.0.0.1:3922"), Some("same-origin"), Some("1"), json), None);
        assert_eq!(ok(&Method::POST, "127.0.0.1", None, Some("cross-site"), Some("1"), json), Some(403));
        assert_eq!(ok(&Method::POST, "127.0.0.1", None, Some("same-site"), Some("1"), json), Some(403));
        assert_eq!(ok(&Method::GET, "127.0.0.1", None, None, None, None), Some(403));
        assert_eq!(ok(&Method::POST, "127.0.0.1", None, None, Some("yes"), json), Some(403));
        assert_eq!(ok(&Method::POST, "127.0.0.1", None, None, Some("1"), Some("text/plain")), Some(415));
        let page = refusal_of(true, &Asked { method: &Method::POST, origin: Some("http://evil.example"), content_type: json, ..get });
        assert!(!page.unwrap().message.contains("evil"), "the refusal does not echo the Origin");
    }

    #[test]
    fn writes_whole_keeps_line_ends_and_refuses_a_file_broken_by_hand() {
        let dir = tempfile::tempdir().unwrap();
        let notes = QaNotes::new(dir.path());
        assert_eq!(notes.get().unwrap(), Map::new());
        let edit = serde_json::json!({ "module": "A", "key": "2x1", "note": " t " });
        notes.edit(&edit).unwrap();
        assert_eq!(std::fs::read_to_string(dir.path().join(FILE)).unwrap(), "{\n  \"A\": {\n    \"2x1\": \"t\"\n  }\n}\n");
        assert!(!dir.path().join(format!("{FILE}.tmp")).exists());
        std::fs::write(dir.path().join(FILE), "{\r\n  \"A\": {}\r\n}\r\n").unwrap();
        notes.edit(&edit).unwrap();
        assert!(std::fs::read_to_string(dir.path().join(FILE)).unwrap().ends_with("}\r\n}\r\n"));
        std::fs::write(dir.path().join(FILE), "{ \"bad id\": {} }").unwrap();
        assert_eq!(notes.edit(&edit).unwrap_err().0, 409);
        assert_eq!(notes.edit(&serde_json::json!({ "module": "A" })).unwrap_err().0, 400);
    }

    #[test]
    fn a_note_is_the_same_by_its_text_status_and_where_it_was_seen_whatever_its_form() {
        let plain = serde_json::json!("Clips.");
        assert!(same_note(&plain, &serde_json::json!({ "text": "Clips." })));
        assert!(same_note(&plain, &serde_json::json!({ "text": "Clips.", "status": "open" })));
        assert!(!same_note(&plain, &serde_json::json!({ "text": "Clips.", "status": "fixed" })));
        assert!(!same_note(&plain, &serde_json::json!({ "text": "Clips.", "at": "MyDefault" })));
        assert!(!same_note(&plain, &serde_json::json!("Wraps.")));
    }

    #[test]
    fn only_a_page_writes() {
        assert!(page_only(Some("same-origin"), Some("http://127.0.0.1:3922"), "m").is_none());
        assert_eq!(page_only(None, None, "m").map(|r| (r.status, r.message)), Some((403, "m".to_string())));
        assert!(page_only(Some("none"), Some("http://127.0.0.1"), "m").is_some());
        assert!(page_only(Some("same-origin"), None, "m").is_some());
    }

    #[test]
    fn marks_a_note_fixed_only_as_it_was_proposed_on() {
        let dir = tempfile::tempdir().unwrap();
        let notes = QaNotes::new(dir.path());
        notes.edit(&serde_json::json!({ "module": "Clock", "key": "2x1", "note": "The seconds clip." })).unwrap();
        let was = notes.note("Clock", "2x1").unwrap().unwrap();
        assert_eq!(was, "The seconds clip.");
        assert_eq!(notes.note("Clock", "1x1").unwrap(), None);
        // a plain-string note becomes the object form, fixed
        let file = notes.mark_fixed("Clock", "2x1", &was).unwrap();
        let fixed = serde_json::json!({ "text": "The seconds clip.", "status": "fixed" });
        assert_eq!(file["Clock"]["2x1"], fixed);
        // already fixed, as the proposal saw it: stays as it is
        assert_eq!(notes.mark_fixed("Clock", "2x1", &fixed).unwrap()["Clock"]["2x1"], fixed);
        // the note as it was before (or rewritten since): 409, and the file is left
        let before = std::fs::read_to_string(dir.path().join(FILE)).unwrap();
        assert_eq!(notes.mark_fixed("Clock", "2x1", &was).unwrap_err().0, 409);
        assert_eq!(notes.mark_fixed("Clock", "4x4", &was).unwrap_err().0, 404);
        assert_eq!(std::fs::read_to_string(dir.path().join(FILE)).unwrap(), before);
    }

    #[test]
    fn holds_the_limits_notes_file_ts_holds() {
        let limits = &rules()["limits"];
        assert_eq!(limits["note"], NOTE_MAX);
        assert_eq!(limits["at"], AT_MAX);
        assert_eq!(limits["widgetId"], WIDGET_ID_MAX);
        assert_eq!(limits["fileBytes"], NOTES_MAX_BYTES);
        for case in rules()["sizes"].as_array().unwrap() {
            assert_eq!(size_problem(case["bytes"].as_u64().unwrap() as usize), case["problem"].as_str().map(String::from));
        }
    }

    #[test]
    fn keys_a_second_note_on_a_frame_with_a_tilde_and_a_number() {
        for good in ["2x1~2", "2x1~12", "*~2", "view:gauge~3", "view:surface-toast~2"] {
            assert!(is_note_key(good) && !is_accept_key(good), "{good}");
        }
        for bad in ["2x1~", "2x1~x", "2x1~2~3", "~2", "2x1~-2", "zone:a~2", "view:~2"] {
            assert!(!is_note_key(bad), "{bad}");
        }
    }

    #[test]
    fn keys_an_accepted_finding_as_accept_kind_and_8_hex() {
        assert!(is_note_key("accept:overflow-1a2b3c4d") && is_accept_key("accept:overflow-1a2b3c4d"));
        assert!(!is_accept_key("2x1"));
        for good in ["accept:overflow-1a2b3c4d~2", "accept:overflow-1a2b3c4d~12"] {
            assert!(is_note_key(good) && is_accept_key(good), "{good}");
        }
        for bad in [
            "accept:overflow-1a2b3c4d~",
            "accept:overflow-1a2b3c4d~x",
            "accept:overflow-1a2b3c4d~2~3",
            "accept:overflow-1a2b3c4d2",
            "accept:",
            "accept:overflow",
            "accept:Overflow-1a2b3c4d",
            "accept:overflow-1A2B3C4D",
            "accept:overflow-1a2b3c4",
            "accept:overflow-1a2b3c4de",
            "accept:over-flow-1a2b3c4d",
        ] {
            assert!(!is_note_key(bad), "{bad}");
        }
    }

    #[test]
    fn stores_an_accepted_finding_through_the_file_and_clear_fixed_leaves_it() {
        let dir = tempfile::tempdir().unwrap();
        let notes = QaNotes::new(dir.path());
        let key = "accept:overflow-1a2b3c4d";
        let accepted = serde_json::json!({
            "text": " Fine here. ", "status": "accepted", "at": "MyDefault 1920x550 p1 · 475x87 px",
            "finding": { "kind": "overflow", "frameKey": "A@2x1", "edges": ["bottom"], "dx": 0, "dy": 9 }
        });
        notes.edit(&serde_json::json!({ "module": "A", "key": "2x1", "note": { "text": "Done.", "status": "fixed" } })).unwrap();
        let file = notes.edit(&serde_json::json!({ "module": "A", "key": key, "note": accepted })).unwrap();
        assert_eq!(json::keys(file["A"][key].as_object().unwrap()), ["text", "status", "finding", "at"]);
        assert_eq!(file["A"][key]["text"], "Fine here.");
        // an old file (no accepted entries) and one with them both load
        assert_eq!(notes.get().unwrap(), file);
        let cleared = notes.edit(&serde_json::json!({ "clear": "fixed" })).unwrap();
        assert_eq!(cleared["A"].as_object().unwrap().len(), 1);
        assert_eq!(cleared["A"][key], file["A"][key]);
        // a string, or a note kind with a finding, is no accepted entry
        assert_eq!(notes.edit(&serde_json::json!({ "module": "A", "key": key, "note": "x" })).unwrap_err().0, 400);
        assert_eq!(
            notes
                .edit(&serde_json::json!({ "module": "A", "key": "1x1", "note": { "text": "t", "finding": accepted["finding"] } }))
                .unwrap_err()
                .0,
            400
        );
        // a file broken by hand: an accept key holding an open note
        std::fs::write(dir.path().join(FILE), "{ \"A\": { \"accept:overflow-1a2b3c4d\": \"x\" } }").unwrap();
        assert_eq!(notes.get().unwrap_err().0, 409);
        std::fs::write(dir.path().join(FILE), "{ \"A\": { \"1x1\": \"x\", \"view:gauge\": { \"text\": \"t\", \"at\": \"here\" } } }")
            .unwrap();
        assert!(notes.get().is_ok());
    }

    #[test]
    fn refuses_a_write_past_1_mb_and_reads_past_a_bom() {
        let dir = tempfile::tempdir().unwrap();
        let notes = QaNotes::new(dir.path());
        // just under the cap (widgets of one 500-character note each), so a 2000-character note takes it past
        let file = |n: usize| -> Map<String, Value> {
            (0..n).map(|i| (format!("W{i:05}"), serde_json::json!({ "1x1": "x".repeat(500) }))).collect()
        };
        let (one, two) = (notes_json(&file(1), "\n").len(), notes_json(&file(2), "\n").len());
        let big = file((NOTES_MAX_BYTES - 1000 - one) / (two - one) + 1);
        assert!(notes_json(&big, "\n").len() < NOTES_MAX_BYTES);
        std::fs::write(dir.path().join(FILE), notes_json(&big, "\n")).unwrap();
        let before = std::fs::read(dir.path().join(FILE)).unwrap();
        let err = notes.edit(&serde_json::json!({ "module": "A", "key": "1x1", "note": "y".repeat(2000) })).unwrap_err();
        assert_eq!(err.0, 409, "{}", err.1);
        assert_eq!(std::fs::read(dir.path().join(FILE)).unwrap(), before);
        std::fs::write(dir.path().join(FILE), "\u{feff}{ \"A\": { \"1x1\": \"t\" } }").unwrap();
        assert_eq!(Value::Object(notes.get().unwrap()), serde_json::json!({ "A": { "1x1": "t" } }));
    }
}

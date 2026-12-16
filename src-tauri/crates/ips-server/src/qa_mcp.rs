// Widget QA's tools for an agent session on this machine, over MCP (Streamable HTTP, JSON-RPC 2.0) at POST /mcp:
//
//   claude mcp add --transport http infopanel-qa http://127.0.0.1:3922/mcp
//
// The tools read what the owner sent (`qa_inbox`), drive the open `?qa` page through its relay (`qa_open`, `qa_check`, `qa_findings`,
// `qa_shot`: qa_channel.rs) and propose a note fixed (`qa_resolve`, with the page's proof: an after image of each frame the note is on,
// and what changed): The agent proposes; the owner confirms in the page. `qa_shot` returns the frames the page captured (the QA window
// natively, for a tab of the app too through the window, or Playwright under `npm run dev`) as MCP image content, scaled down to fit
// the result cap together. Every call is told
// to the page's live strip as it starts and as it ends. An MCP client is not a browser: it sends no `Sec-Fetch-*` and no custom header, so the guards are debug mode only, a
// loopback peer and `Host`, and an `Origin`, when there is one, of a page on this machine served by this server (its port, or the
// Vite dev server's: the spec's DNS-rebinding rule, qa_notes.rs `local_refusal`); a browser's cross-site request is refused, and a
// body is JSON, at most 256 KB.
//
// Methods: `initialize` (the protocol version negotiated, `capabilities.tools`), `notifications/initialized` and any other notification
// or response (202), `ping`, `tools/list`, `tools/call`. Answers are `application/json`; there is no server-initiated stream, so GET is
// 405. A tool's bad arguments are its error (`isError: true`), not a JSON-RPC one. One message per request: a batch (an array, which
// 2025-03-26 allowed and 2025-06-18 removed) is refused.
//
// A tool's answer is its text, what the agent reads, and `structuredContent`, the same as JSON for a client that takes it; neither is
// longer than `RESULT_MAX` (a findings list past it is left out of the JSON, and the text cut). `qa_inbox` returns a few items at a time.

use axum::body::Body;
use axum::http::{Method, Response};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde_json::{json, Map, Value};

use crate::config::now_ms;
use crate::http::{self, Req};
use crate::qa_channel::{proposal_of, unknown_keys};
use crate::qa_images::fit_png;
use crate::qa_notes::{is_json, is_widget_id, local_refusal, Asked};
use crate::request_guard::Refusal;
use crate::App;

pub const MAX_BODY: usize = 256 * 1024;
/// The protocol versions this server speaks, newest first: a client asking for another is answered with the newest.
pub const PROTOCOL_VERSIONS: [&str; 3] = ["2025-06-18", "2025-03-26", "2024-11-05"];
/// The most a tool's text, or its JSON, carries (bytes).
pub const RESULT_MAX: usize = 64 * 1024;
const CANVASES: [&str; 4] = ["sizes", "screen", "free", "surfaces"];
const DATA: [&str; 3] = ["fixtures", "stress", "live"];
const KINDS: [&str; 10] = ["overflow", "bleed", "flag", "empty", "note", "unsettled", "truncated", "tiny", "wasted", "stacked"];
const INSTRUCTIONS: &str = "Widget QA in InfoPanel Studio. qa_inbox reads what the owner sent from the page. qa_open, qa_check, \
qa_findings and qa_shot drive the open Widget QA page (Settings > Diagnostics, or ?qa): a browser tab \
when one is open (it must stay visible), else the desktop app's QA window, which opens on its own when nothing else is open. qa_shot \
returns the frames as images: the QA window takes them, for a tab of the app too (the app opens or wakes the window and brings it to \
the tab's view and tweaks for each picture, and the tab stays the page you drive); a tab under npm run dev takes them itself. \
qa_check with scope all starts Check all and returns at once: qa_findings tells its progress and results. To say a note is fixed, \
use qa_resolve: the agent proposes, with an after image of each frame and what changed; the owner confirms in the page. Leave \
the owner's notes file to the owner.";
/// The most frames one `qa_shot` asks for.
const SHOT_FRAMES_MAX: usize = 8;

/// Why a request to /mcp may not go on; allowed: `None`. `port`: the one the server listens on.
pub fn refusal(debug: bool, port: u16, req: &Req) -> Option<Refusal> {
    let (host, origin, site, content_type) =
        (req.header("host"), req.header("origin"), req.header("sec-fetch-site"), req.header("content-type"));
    let asked = Asked {
        method: &req.method,
        port,
        peer: Some(&req.peer),
        host: host.as_deref(),
        origin: origin.as_deref(),
        site: site.as_deref(),
        marker: None,
        content_type: content_type.as_deref(),
    };
    refusal_of(debug, &asked)
}

/// `refusal` of what a request says of itself (an MCP client sends no `X-QA-Notes`: `marker` is not read).
pub fn refusal_of(debug: bool, asked: &Asked) -> Option<Refusal> {
    let Asked { method, port, peer, host, origin, site, content_type, .. } = *asked;
    if !debug {
        return Some(Refusal::new(404, "Widget QA's MCP server is on in debug mode only: turn it on in Settings > Diagnostics."));
    }
    if method != Method::POST {
        return Some(Refusal::new(405, "mcp: POST a JSON-RPC message (no stream is served)"));
    }
    if let Some(refusal) = local_refusal("mcp", peer, host, origin, port) {
        return Some(refusal);
    }
    if site.is_some_and(|s| s != "same-origin" && s != "none") {
        return Some(Refusal::new(403, "mcp: a cross-site request"));
    }
    if !is_json(content_type) {
        return Some(Refusal::new(415, "mcp: send application/json"));
    }
    None
}

fn tool(name: &str, description: &str, properties: Value, required: &[&str]) -> Value {
    json!({
        "name": name,
        "description": description,
        "inputSchema": { "type": "object", "properties": properties, "required": required, "additionalProperties": false },
    })
}

/// The tools, as `tools/list` lists them.
pub fn tools() -> Value {
    let kind = json!({ "type": "string", "enum": KINDS });
    json!([
        tool("qa_inbox", "What the owner sent from Widget QA (Send to agent): up to 8 unread items, oldest first, each with the page's context (frames, findings, notes, the repro command), and how many more wait. Marks those returned read. all: the newest kept, read or not.", json!({ "all": { "type": "boolean" } }), &[]),
        tool("qa_open", "Moves the open Widget QA page: a widget's Sizes (widget), or a screen layout's page (layout, page), on a canvas (sizes, screen, free, or surfaces: the app's own rail, alerts, toast and island, the widget AppSurfaces), Panel (1920x550/12x12[/gap,padding]), Look (id or id/variant) and data. Returns the page's state once it has moved.", json!({
            "widget": { "type": "string", "description": "A widget id, as the page lists it (NowPlaying)" },
            "layout": { "type": "string", "description": "my-default or a screen template id" },
            "page": { "type": "integer", "minimum": 1 },
            "canvas": { "type": "string", "enum": CANVASES },
            "panel": { "type": "string" },
            "look": { "type": "string" },
            "data": { "type": "string", "enum": DATA },
        }), &[]),
        tool("qa_check", "Checks what the page shows (scope visible, the default: once its frames have settled) and returns the counts; or starts Check all on every listed widget at its sizes (all) and returns at once: qa_findings tells its progress and, once done, its counts.", json!({ "scope": { "type": "string", "enum": ["visible", "all"] } }), &[]),
        tool("qa_findings", "The findings of what the page shows (the page's Copy for agent text; the list as JSON), and Check all's progress and counts. Under npm run dev, after Vite reloaded a shown widget's files, changedSinceReload says what that changed on its shown frames: findings gone and new, boxes, fonts and colours. kinds: only those.", json!({ "kinds": { "type": "array", "items": kind, "minItems": 1 } }), &[]),
        tool("qa_shot", "Pictures of frames of what the page shows: frames (frame keys, CodingAgents@4x6), or the flagged ones of the widget shown. Each comes back as an image (scaled down so they fit together), with its frame key, px size, device pixel ratio and how it was taken (native: the desktop app's QA window; playwright: under npm run dev); a tab of the app has them taken in the QA window, brought to the tab's view and tweaks; where no picture can be taken (macOS, Linux, a server with no QA window), it says why. Always returns the repro command that writes the same frames as PNGs on the same Panel (node tools/qa/report.mjs --module <widget> --spans <spans> --panel <panel> … --shots <dir>, run in the repo).", json!({
            "frames": { "type": "array", "items": { "type": "string" }, "minItems": 1, "maxItems": SHOT_FRAMES_MAX },
        }), &[]),
        tool("qa_resolve", "Proposes one of the owner's open notes fixed, saying why: the note on a widget's span (2x1, view:gauge or *), or a later one on the same span (2x1~2: a span holds several notes, each its own, as qa_inbox and qa_findings give their keys). The page adds the proof: an after image of each frame the note is on and what changed since the note (boxes, colours and fonts; findings gone and new). The agent proposes; the owner confirms in the page (on the note's card in Widget QA) or rejects it. The note must exist and be open; a confirm marks it fixed only if it is still the note proposed on.", json!({
            "widget": { "type": "string" },
            "span": { "type": "string", "description": "The note's key: its span, view or *, with ~<n> for a later note on it (2x1~2)" },
            "noteId": { "type": "string", "description": "The note's finding id (qa_findings)" },
            "message": { "type": "string", "maxLength": 2000 },
        }), &["widget", "span", "noteId", "message"]),
    ])
}

const TOOL_NAMES: [&str; 6] = ["qa_inbox", "qa_open", "qa_check", "qa_findings", "qa_shot", "qa_resolve"];

/// A short text that is all letters, digits, `-`, `_`, `.` and those of `also`.
pub(crate) fn is_name(s: &str, max: usize, also: &[char]) -> bool {
    !s.is_empty() && s.len() <= max && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') || also.contains(&c))
}

/// What is wrong with a tool's arguments; none: `None`. Every tool takes only its own arguments, each of its own type.
pub fn args_problem(tool: &str, args: &Map<String, Value>) -> Option<String> {
    let known: &[&str] = match tool {
        "qa_inbox" => &["all"],
        "qa_open" => &["widget", "layout", "page", "canvas", "panel", "look", "data"],
        "qa_check" => &["scope"],
        "qa_findings" => &["kinds"],
        "qa_shot" => &["frames"],
        "qa_resolve" => return proposal_of(args).err(),
        _ => return Some(format!("no tool {tool}")),
    };
    if let Some(extra) = unknown_keys(args, known).first() {
        return Some(format!("unknown argument {extra}"));
    }
    let text = |k: &str| args.get(k).map(|v| v.as_str().ok_or_else(|| format!("{k} is not text")));
    let one_of = |k: &str, options: &[&str]| -> Option<String> {
        match text(k)? {
            Ok(v) if options.contains(&v) => None,
            Ok(v) => Some(format!("{k} {v} is not one of {}", options.join(", "))),
            Err(e) => Some(e),
        }
    };
    match tool {
        "qa_inbox" => args.get("all").filter(|v| !v.is_boolean()).map(|_| "all is not true or false".into()),
        "qa_open" => {
            if let Some(widget) = text("widget") {
                match widget {
                    Ok(w) if is_widget_id(w) => {}
                    Ok(w) => return Some(format!("{w} is not a widget id")),
                    Err(e) => return Some(e),
                }
            }
            match text("layout") {
                Some(Ok(l)) if !is_name(l, 64, &[]) => return Some(format!("{l} is not a layout id")),
                Some(Err(e)) => return Some(e),
                _ => {}
            }
            if args.contains_key("widget") && args.contains_key("layout") {
                return Some("open a widget or a layout, not both".into());
            }
            if let Some(page) = args.get("page") {
                if !page.as_u64().is_some_and(|p| (1..=99).contains(&p)) {
                    return Some("page is a number from 1".into());
                }
                if !args.contains_key("layout") {
                    return Some("page goes with a layout".into());
                }
            }
            match text("panel") {
                Some(Ok(p)) if !is_name(p, 64, &['/', ',']) => return Some(format!("{p} is not a Panel (1920x550/12x12)")),
                Some(Err(e)) => return Some(e),
                _ => {}
            }
            match text("look") {
                Some(Ok(l)) if !is_name(l, 128, &['/']) => return Some(format!("{l} is not a Look id")),
                Some(Err(e)) => return Some(e),
                _ => {}
            }
            one_of("canvas", &CANVASES).or_else(|| one_of("data", &DATA))
        }
        "qa_check" => one_of("scope", &["visible", "all"]),
        "qa_findings" => match args.get("kinds") {
            None => None,
            Some(Value::Array(kinds)) if !kinds.is_empty() && kinds.iter().all(|k| k.as_str().is_some_and(|k| KINDS.contains(&k))) => None,
            Some(_) => Some(format!("kinds is a list of {}", KINDS.join(", "))),
        },
        "qa_shot" => match args.get("frames") {
            None => None,
            Some(Value::Array(frames))
                if (1..=SHOT_FRAMES_MAX).contains(&frames.len())
                    && frames.iter().all(|f| f.as_str().is_some_and(|f| f.contains('@') && is_name(f, 160, &['@', ':']))) =>
            {
                None
            }
            Some(_) => Some(format!("frames is a list of 1 to {SHOT_FRAMES_MAX} frame keys (CodingAgents@4x6)")),
        },
        _ => None,
    }
}

/// `text` cut at `RESULT_MAX` bytes, on a character boundary, saying so.
fn capped(text: String) -> String {
    if text.len() <= RESULT_MAX {
        return text;
    }
    let mut end = RESULT_MAX;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}\n… cut at {} KB of {} KB", &text[..end], RESULT_MAX / 1024, text.len() / 1024)
}

/// `value` held to `RESULT_MAX` bytes as JSON: past it, its lists are left out and `cut` says how long it was.
fn capped_json(mut value: Value) -> Value {
    let bytes = crate::json::stringify(&value).len();
    if bytes <= RESULT_MAX {
        return value;
    }
    if let Some(o) = value.as_object_mut() {
        o.retain(|_, v| !v.is_array());
        o.insert(
            "cut".into(),
            format!("{} KB, over {} KB: the lists are left out; narrow it (qa_findings kinds)", bytes / 1024, RESULT_MAX / 1024).into(),
        );
    }
    value
}

/// A tool's answer: its text, and an object as JSON.
fn tool_result(text: String, structured: Value) -> Value {
    let mut result = json!({ "content": [{ "type": "text", "text": capped(text) }], "isError": false });
    if structured.is_object() {
        result["structuredContent"] = capped_json(structured);
    }
    result
}

/// What a relayed tool's result reads as: for the findings, the page's Copy for agent text; for the rest, the result itself.
fn relayed_text(name: &str, result: &Value) -> String {
    match (name, result.get("text").and_then(Value::as_str)) {
        ("qa_findings", Some(copy)) => {
            let all = result.get("all").map(|a| format!("\n\nCheck all: {}", crate::json::stringify(a))).unwrap_or_default();
            // under `npm run dev`, what Vite's last reload of a shown widget changed (the page's watch mode)
            let reloaded =
                result["changedSinceReload"]["summary"].as_str().map(|s| format!("\n\nChanged since the reload: {s}")).unwrap_or_default();
            format!("{copy}{all}{reloaded}")
        }
        _ => crate::json::stringify(result),
    }
}

/// What `qa_shot`'s result reads as: the page's note, the repro command, and each frame with its image (or why there is none).
fn shot_text(result: &Value) -> String {
    let mut lines: Vec<String> = result["note"].as_str().map(|n| vec![n.to_string()]).unwrap_or_default();
    let mut image = 0;
    for shot in result["shots"].as_array().into_iter().flatten() {
        let key = shot["frameKey"].as_str().unwrap_or_default();
        let px = format!("{}x{} px", shot["width"], shot["height"]);
        lines.push(match (shot.get("sent"), shot["none"].as_str()) {
            (Some(sent), _) => {
                image += 1;
                let (w, h) = (&sent["width"], &sent["height"]);
                format!("{key}: image {image}, {px} at DPR {} ({}), sent at {w}x{h} px", shot["dpr"], shot["path"].as_str().unwrap_or("?"))
            }
            (None, Some(why)) => format!("{key}: no image: {why}"),
            (None, None) => format!("{key}: no image"),
        });
    }
    if let Some(command) = result["command"].as_str() {
        lines.push(format!("Repro (run in the repo): {command}"));
    }
    lines.join("\n")
}

/// What each shot's text and JSON add once its image is sent (`sent at WxH px`, `"sent": {..}`), which the budget leaves room for.
const SENT_SLACK: usize = 160;

/// `qa_shot`'s answer: its text, its JSON (each shot without its PNG), and each PNG the page took as MCP image content, scaled down so
/// all of them fit in `RESULT_MAX` together with that text and JSON (qa_images.rs `fit_png`, which also holds each to `SHOT_EDGE` px).
/// At most `SHOT_FRAMES_MAX` shots are read. It decodes and encodes: run it off the async workers.
fn shot_result(mut result: Value) -> Value {
    let mut shots = result.get_mut("shots").and_then(Value::as_array_mut).map(std::mem::take).unwrap_or_default();
    shots.truncate(SHOT_FRAMES_MAX);
    // the PNGs come out of the JSON first: its size is what the images share the answer with
    let pngs: Vec<Option<Option<Vec<u8>>>> = shots
        .iter_mut()
        .map(|shot| shot.as_object_mut().and_then(|o| o.remove("png")).map(|png| png.as_str().and_then(|p| STANDARD.decode(p).ok())))
        .collect();
    let taken = pngs.iter().flatten().count().max(1);
    result["shots"] = Value::Array(shots.clone());
    let around = shot_text(&result).len().min(RESULT_MAX) + crate::json::stringify(&result).len().min(RESULT_MAX) + SENT_SLACK * taken;
    // base64 is 4/3 of the bytes it carries (and rounds up to 4): each image's share of what is left
    let budget = (RESULT_MAX.saturating_sub(around) / taken * 3 / 4).saturating_sub(4);
    let mut images = Vec::new();
    for (shot, png) in shots.iter_mut().zip(&pngs) {
        let Some(png) = png else { continue };
        match png.as_deref().and_then(|png| fit_png(png, budget)) {
            Some((png, w, h)) => {
                shot["sent"] = json!({ "width": w, "height": h });
                images.push(json!({ "type": "image", "data": STANDARD.encode(png), "mimeType": "image/png" }));
            }
            None => {
                shot["none"] =
                    "the page's image did not read as a PNG, declared a size too large to read, or would not fit the result".into()
            }
        }
    }
    result["shots"] = Value::Array(shots);
    let mut answer = tool_result(shot_text(&result), result);
    if let Some(content) = answer["content"].as_array_mut() {
        content.extend(images);
    }
    answer
}

/// What a proposal's proof reads as: its after images and its diff in a line, or why there is none.
fn proof_text(proof: &Value) -> String {
    if let Some(why) = proof["none"].as_str() {
        return format!("No proof: {why}");
    }
    let frames = proof["frames"].as_array().map_or(&[][..], Vec::as_slice);
    let taken = frames.iter().filter(|f| f["hash"].is_string()).count();
    let paths: Vec<&str> = frames.iter().filter_map(|f| f["path"].as_str()).collect();
    let mut text = format!("Proof: {taken} of {} after images", frames.len());
    if let Some(path) = paths.first() {
        text.push_str(&format!(" ({path})"));
    }
    if let Some(diff) = proof["diff"]["summary"].as_str() {
        text.push_str(&format!("; {diff}"));
    }
    text
}

fn tool_error(message: &str) -> Value {
    json!({ "content": [{ "type": "text", "text": message }], "isError": true })
}

/// What the inbox's items read as.
fn inbox_text(items: &[Value]) -> String {
    if items.is_empty() {
        return "Nothing new from the owner.".into();
    }
    items
        .iter()
        .map(|i| {
            let (text, context) = (i["text"].as_str().unwrap_or_default(), i["context"].as_str().unwrap_or_default());
            let minutes = (now_ms() - i["at"].as_i64().unwrap_or_default()).max(0) / 60_000;
            let when = if minutes == 0 { "just now".to_string() } else { format!("{minutes} min ago") };
            format!(
                "Sent {when}\n{}{}",
                if text.is_empty() { "(no message)" } else { text },
                if context.is_empty() { String::new() } else { format!("\n\n{context}") }
            )
        })
        .collect::<Vec<_>>()
        .join("\n\n---\n\n")
}

/// The most pictures one `qa_inbox` answer carries (before and reference images of the notes its items point at).
const INBOX_IMAGES_MAX: usize = 8;

/// A fraction as a percentage: `0.062` → `6%`.
fn percent(v: &Value) -> String {
    format!("{}%", (v.as_f64().unwrap_or_default() * 100.0).round())
}

/// What a note holds besides its text, as text for the agent, and the pictures it sends as (label, image name) in the order the text numbers
/// them (`image 1`…, from `first`); a note with none of it, and one past `INBOX_IMAGES_MAX` pictures, say so. Empty when no note holds any.
fn notes_detail(notes: &[(String, String, Value)], pictures: &mut Vec<(String, String)>) -> String {
    let mut out = Vec::new();
    for (widget, key, note) in notes {
        let held = |k: &str| note.get(k).filter(|v| !v.is_null());
        if held("anchor").is_none()
            && held("markup").is_none()
            && held("images").is_none()
            && held("before").is_none()
            && held("tweak").is_none()
        {
            continue;
        }
        let text = note.as_str().or_else(|| note["text"].as_str()).unwrap_or_default();
        let name = if key == "*" { format!("{widget} (widget)") } else { format!("{widget} {key}") };
        let mut lines = vec![format!("- {name}: \"{text}\"")];
        if let Some(a) = held("anchor") {
            let b = a["box"].as_array().map_or(String::new(), |b| b.iter().map(percent).collect::<Vec<_>>().join(" "));
            let src = a["src"].as_str().map_or(String::new(), |s| format!(" · {s}"));
            lines.push(format!(
                "  anchor: {} · box {b} (left, top, width, height) of the frame{src}",
                a["part"].as_str().unwrap_or_default()
            ));
            let styles: Vec<String> = a["styles"]
                .as_object()
                .map_or(Vec::new(), |s| s.iter().map(|(k, v)| format!("{k} {}", v.as_str().unwrap_or_default())).collect());
            if !styles.is_empty() {
                lines.push(format!("  styles: {}", styles.join(" · ")));
            }
        }
        let sent = |label: String, hash: &str, pictures: &mut Vec<(String, String)>| {
            if pictures.len() >= INBOX_IMAGES_MAX {
                return format!("{label} not sent (an answer carries {INBOX_IMAGES_MAX} images at most)");
            }
            pictures.push((format!("{name}: {label}"), hash.to_string()));
            format!("{label}: image {}", pictures.len())
        };
        if let Some(m) = held("markup") {
            let boxes = m["boxes"].as_array().map_or(Vec::new(), |l| {
                l.iter()
                    .map(|b| format!("a box at {} {}, {} × {}", percent(&b["x"]), percent(&b["y"]), percent(&b["w"]), percent(&b["h"])))
                    .collect()
            });
            let arrows = m["arrows"].as_array().map_or(Vec::new(), |l| {
                l.iter()
                    .map(|a| {
                        format!(
                            "an arrow from {}, {} to {}, {}",
                            percent(&a["x1"]),
                            percent(&a["y1"]),
                            percent(&a["x2"]),
                            percent(&a["y2"])
                        )
                    })
                    .collect()
            });
            let drawn = [boxes, arrows].concat().join("; ");
            let image = match held("before").and_then(|b| b["hash"].as_str().map(|h| (h, b["path"].as_str().unwrap_or("?")))) {
                Some((hash, path)) => sent(format!("before image ({path})"), hash, pictures),
                None => "no image was taken".to_string(),
            };
            lines.push(format!("  markup (fractions of the frame): {drawn} · {image}"));
        } else if let Some((hash, path)) = held("before").and_then(|b| b["hash"].as_str().map(|h| (h, b["path"].as_str().unwrap_or("?")))) {
            lines.push(format!("  {}", sent(format!("before image ({path})"), hash, pictures)));
        }
        if let Some(images) = held("images").and_then(Value::as_array) {
            let each: Vec<String> = images
                .iter()
                .filter_map(Value::as_str)
                .enumerate()
                .map(|(i, hash)| sent(format!("reference {}", i + 1), hash, pictures))
                .collect();
            lines.push(format!("  reference images: {}", each.join(", ")));
        }
        if let Some(t) = held("tweak") {
            // the changes are in the note's text too; here as data, with the pictures (the result wanted, not CSS to paste)
            let changes: Vec<String> = t["changes"].as_array().map_or(Vec::new(), |l| {
                l.iter()
                    .map(|c| {
                        format!(
                            "{}: {} {} → {}",
                            c["part"].as_str().unwrap_or_default(),
                            c["property"].as_str().unwrap_or_default(),
                            c["from"].as_str().unwrap_or_default(),
                            c["to"].as_str().unwrap_or_default()
                        )
                    })
                    .collect()
            });
            let mut shown = vec![format!("  tweak (the result wanted, not CSS to paste): {}", changes.join("; "))];
            for (field, label) in [("before", "before image"), ("after", "after image (tweak drawn)")] {
                if let Some(hash) = t[field].as_str() {
                    shown.push(sent(label.to_string(), hash, pictures));
                }
            }
            lines.push(shown.join(" · "));
        }
        out.push(lines.join("\n"));
    }
    if out.is_empty() {
        String::new()
    } else {
        format!("Notes with an anchor, markup or pictures:\n{}", out.join("\n"))
    }
}

/// The notes an inbox's items point at that hold any of it, as the store has them now: (widget, key, note), each once.
fn notes_of_items(app: &App, items: &[Value]) -> Vec<(String, String, Value)> {
    let mut seen = Vec::new();
    for r in items.iter().flat_map(|i| i["notes"].as_array().into_iter().flatten()) {
        let (Some(widget), Some(key)) = (r["widget"].as_str(), r["key"].as_str()) else { continue };
        if seen.iter().any(|(w, k, _): &(String, String, Value)| w == widget && k == key) {
            continue;
        }
        if let Ok(Some(note)) = app.qa_notes.note(widget, key) {
            seen.push((widget.to_string(), key.to_string(), note));
        }
    }
    seen
}

/// Each picture (the page's PNG, or none where the store no longer has it) as MCP image content, scaled down so all of them fit in
/// `RESULT_MAX` together with `around` bytes of text and JSON (as `shot_result` shares it). It decodes and encodes: run it off the async workers.
fn picture_content(pngs: &[Option<Vec<u8>>], around: usize) -> Vec<Option<Value>> {
    let taken = pngs.iter().flatten().count().max(1);
    let around = around.min(RESULT_MAX) + SENT_SLACK * taken;
    let budget = (RESULT_MAX.saturating_sub(around) / taken * 3 / 4).saturating_sub(4);
    pngs.iter()
        .map(|png| {
            let (png, _, _) = fit_png(png.as_deref()?, budget)?;
            Some(json!({ "type": "image", "data": STANDARD.encode(png), "mimeType": "image/png" }))
        })
        .collect()
}

/// Whether `qa_inbox` asks for every item kept.
fn all_items(args: &Map<String, Value>) -> bool {
    args.get("all") == Some(&Value::Bool(true))
}

/// Runs a tool with checked arguments: its result (`isError` on failure) and the counts the live strip shows, if any.
async fn run(app: &App, name: &str, args: &Map<String, Value>) -> (Value, bool, Option<Value>) {
    let channel = &app.qa_channel;
    match name {
        "qa_inbox" => match channel.take(all_items(args)) {
            Ok((items, remaining)) => {
                // with all, the newest come back each time: no hint to call again
                let more =
                    if remaining > 0 && !all_items(args) { format!("\n\n{remaining} more: call qa_inbox again.") } else { String::new() };
                // the notes the items point at, as the store has them now: their anchor, markup and pictures
                let notes = notes_of_items(app, &items);
                let mut pictures = Vec::new();
                let detail = notes_detail(&notes, &mut pictures);
                let pngs: Vec<Option<Vec<u8>>> = pictures.iter().map(|(_, hash)| app.qa_images.get(hash)).collect();
                let text =
                    format!("{}{}{more}", inbox_text(&items), if detail.is_empty() { String::new() } else { format!("\n\n{detail}") });
                // a client that shows the JSON in place of the text (some clients does) still reads every message: each item carries its
                // own, and `text` the whole answer as the text block has it (a string, so it stays when the lists are cut for size)
                let listed: Vec<Value> = items
                    .iter()
                    .map(|i| json!({ "id": i["id"], "at": i["at"], "read": i["read"], "text": i["text"], "notes": i["notes"] }))
                    .collect();
                let held: Vec<Value> =
                    notes.iter().map(|(widget, key, note)| json!({ "widget": widget, "key": key, "note": note })).collect();
                let structured = if held.is_empty() {
                    json!({ "text": capped(text.clone()), "items": listed, "remaining": remaining })
                } else {
                    json!({ "text": capped(text.clone()), "items": listed, "remaining": remaining, "notes": held })
                };
                let mut answer = tool_result(text, structured);
                if !pictures.is_empty() {
                    let around = answer["content"][0]["text"].as_str().map_or(0, str::len) + answer["structuredContent"].to_string().len();
                    // decoding and scaling a picture is work for a blocking thread, not an async worker
                    let content = tokio::task::spawn_blocking(move || picture_content(&pngs, around)).await.unwrap_or_default();
                    let mut told = Vec::new();
                    for ((label, _), image) in pictures.iter().zip(content) {
                        match image {
                            Some(image) => {
                                if let Some(c) = answer["content"].as_array_mut() {
                                    c.push(json!({ "type": "text", "text": format!("Image: {label}") }));
                                    c.push(image);
                                }
                            }
                            None => told.push(label.clone()),
                        }
                    }
                    if !told.is_empty() {
                        answer["content"][0]["text"] = format!(
                            "{}\n\nImages not sent (gone from the store, not a PNG, or too large for the answer): {}",
                            answer["content"][0]["text"].as_str().unwrap_or_default(),
                            told.join("; ")
                        )
                        .into();
                    }
                }
                (answer, true, None)
            }
            Err(e) => (tool_error(&e), false, None),
        },
        "qa_resolve" => match proposal_of(args).and_then(|p| channel.propose(p.clone(), &app.qa_notes).map(|_| p)) {
            Ok(p) => {
                // the proof is the page's: the after images are taken now, when the proposal arrives
                let key = p["noteKey"].clone();
                let proof = channel.call("qa_proof", &key, channel.wait_of("qa_proof")).await.unwrap_or_else(|why| json!({ "none": why }));
                let kept = channel.attach_proof(p["id"].as_str().unwrap_or_default(), proof).unwrap_or(p);
                let text = format!(
                    "Proposed {} {} fixed. {}. The agent proposes; the owner confirms in the page (on the note's card in Widget QA) or rejects it. The note stays as it is until then.",
                    key["widget"].as_str().unwrap_or_default(),
                    key["span"].as_str().unwrap_or_default(),
                    proof_text(&kept["proof"])
                );
                (tool_result(text, kept), true, None)
            }
            Err(e) => (tool_error(&e), false, None),
        },
        "qa_shot" => match channel.call(name, &Value::Object(args.clone()), channel.wait_of(name)).await {
            // decoding and scaling a picture is work for a blocking thread, not an async worker
            Ok(result) => match tokio::task::spawn_blocking(move || shot_result(result)).await {
                Ok(answer) => (answer, true, None),
                Err(_) => (tool_error("qa_shot: the pictures could not be prepared"), false, None),
            },
            Err(e) => (tool_error(&e), false, None),
        },
        _ => match channel.call(name, &Value::Object(args.clone()), channel.wait_of(name)).await {
            Ok(mut result) => {
                let summary = result.get("summary").cloned();
                let text = relayed_text(name, &result);
                if let Some(o) = result.as_object_mut().filter(|_| name == "qa_findings") {
                    o.remove("text");
                }
                (tool_result(text, result), true, summary)
            }
            Err(e) => (tool_error(&e), false, None),
        },
    }
}

/// One JSON-RPC answer.
fn answer(id: &Value, outcome: Result<Value, (i64, String)>) -> Value {
    match outcome {
        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Err((code, message)) => json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }),
    }
}

/// The answer to one request (its `method` and `params`).
async fn respond(app: &App, method: &str, params: &Value) -> Result<Value, (i64, String)> {
    match method {
        "initialize" => {
            let asked = params["protocolVersion"].as_str().unwrap_or_default();
            let version = PROTOCOL_VERSIONS.iter().find(|v| **v == asked).unwrap_or(&PROTOCOL_VERSIONS[0]);
            Ok(json!({
                "protocolVersion": version,
                "capabilities": { "tools": { "listChanged": false } },
                "serverInfo": { "name": "infopanel-studio-qa", "title": "InfoPanel Studio Widget QA", "version": app.cfg.version },
                "instructions": INSTRUCTIONS,
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tools() })),
        "tools/call" => {
            let Some(name) = params["name"].as_str().filter(|n| TOOL_NAMES.contains(n)) else {
                return Err((-32602, format!("Unknown tool: {}", params["name"].as_str().unwrap_or("(none)"))));
            };
            let call = uuid::Uuid::new_v4().to_string();
            let channel = &app.qa_channel;
            let empty = Map::new();
            // arguments that do not check are never repeated to the pages: only the tool and that it failed
            let args = match params.get("arguments") {
                None | Some(Value::Null) => &empty,
                Some(Value::Object(o)) => o,
                Some(_) => {
                    channel.activity(&call, name, &Value::Null, Some(false), None);
                    return Ok(tool_error("arguments is not an object"));
                }
            };
            if let Some(problem) = args_problem(name, args) {
                channel.activity(&call, name, &Value::Null, Some(false), None);
                return Ok(tool_error(&format!("{name}: {problem}")));
            }
            let shown = Value::Object(args.clone());
            if !matches!(name, "qa_inbox" | "qa_resolve") {
                channel.activity(&call, name, &shown, None, None);
            }
            let (result, ok, summary) = run(app, name, args).await;
            channel.activity(&call, name, &shown, Some(ok), summary.as_ref());
            Ok(result)
        }
        _ => Err((-32601, format!("Method not found: {method}"))),
    }
}

/// Whether a client's `MCP-Protocol-Version` is one this server answers: one it speaks, or a later revision (`YYYY-MM-DD` after the
/// newest), whose client was told the newest at `initialize`.
pub fn speaks(version: &str) -> bool {
    let dated =
        version.len() == 10 && version.bytes().enumerate().all(|(i, b)| if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() });
    PROTOCOL_VERSIONS.contains(&version) || (dated && version > PROTOCOL_VERSIONS[0])
}

/// POST /mcp.
pub async fn handle(app: &App, mut req: Req) -> std::io::Result<Response<Body>> {
    if let Some(refusal) = refusal(app.cfg.debug, app.port, &req) {
        let mut response = http::text(refusal.status, refusal.message);
        if refusal.status == 405 {
            response.headers_mut().insert("Allow", axum::http::HeaderValue::from_static("POST"));
        }
        return Ok(response);
    }
    if let Some(version) = req.header("mcp-protocol-version").filter(|v| !speaks(v)) {
        return Ok(http::text(400, format!("mcp: protocol version {version} is not one this server speaks")));
    }
    let body = match req.read_body(MAX_BODY).await {
        Ok(body) => body,
        Err(http::BodyRefused) => return Ok(http::closing(http::text(413, "mcp: the message is too large"))),
    };
    let Some(message) = crate::json::parse(&body) else {
        return Ok(http::json(400, &answer(&Value::Null, Err((-32700, "Parse error".into())))));
    };
    let Some(o) = message.as_object().filter(|o| o.get("jsonrpc").and_then(Value::as_str) == Some("2.0")) else {
        return Ok(http::json(400, &answer(&Value::Null, Err((-32600, "Invalid Request: one JSON-RPC 2.0 message".into())))));
    };
    // an id is a string or a number, never null
    if o.get("id").is_some_and(|id| !id.is_string() && !id.is_number()) {
        return Ok(http::json(400, &answer(&Value::Null, Err((-32600, "Invalid Request: an id is a string or a number".into())))));
    }
    // a notification (no id) or a client's response: accepted, nothing to answer
    let (Some(method), Some(id)) = (o.get("method").and_then(Value::as_str), o.get("id")) else {
        return Ok(http::empty(202));
    };
    let outcome = respond(app, method, o.get("params").unwrap_or(&Value::Null)).await;
    Ok(http::json(200, &answer(id, outcome)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(v: Value) -> Map<String, Value> {
        v.as_object().cloned().unwrap()
    }

    #[test]
    fn checks_each_tools_arguments_strictly() {
        assert_eq!(args_problem("qa_open", &args(json!({ "widget": "NowPlaying", "canvas": "screen" }))), None);
        assert_eq!(args_problem("qa_open", &args(json!({ "canvas": "surfaces" }))), None);
        assert_eq!(args_problem("qa_open", &args(json!({ "widget": "AppSurfaces" }))), None);
        assert_eq!(
            args_problem(
                "qa_open",
                &args(json!({ "layout": "my-default", "page": 2, "panel": "1920x550/12x12/4,4", "look": "tui/dark", "data": "stress" }))
            ),
            None
        );
        assert_eq!(args_problem("qa_check", &args(json!({}))), None);
        assert_eq!(args_problem("qa_findings", &args(json!({ "kinds": ["overflow", "note"] }))), None);
        assert_eq!(args_problem("qa_findings", &args(json!({ "kinds": ["unsettled"] }))), None);
        assert_eq!(args_problem("qa_inbox", &args(json!({ "all": true }))), None);
        assert_eq!(args_problem("qa_shot", &args(json!({ "frames": ["CodingAgents@4x6", "Clock@zone:a1"] }))), None);
        for (tool, bad, says) in [
            ("qa_open", json!({ "widget": "../x" }), "not a widget id"),
            ("qa_open", json!({ "widget": "Clock", "layout": "my-default" }), "not both"),
            ("qa_open", json!({ "page": 2 }), "goes with a layout"),
            ("qa_open", json!({ "layout": "a", "page": 0 }), "page is a number"),
            ("qa_open", json!({ "canvas": "wall" }), "canvas wall is not one of"),
            ("qa_open", json!({ "data": 1 }), "data is not text"),
            ("qa_open", json!({ "panel": "<script>" }), "not a Panel"),
            ("qa_open", json!({ "zoom": 2 }), "unknown argument zoom"),
            ("qa_check", json!({ "scope": "some" }), "scope some"),
            ("qa_findings", json!({ "kinds": [] }), "kinds is a list"),
            ("qa_findings", json!({ "kinds": ["bug"] }), "kinds is a list"),
            ("qa_shot", json!({ "frame": "2x1" }), "unknown argument frame"),
            ("qa_shot", json!({ "frames": [] }), "frames is a list"),
            ("qa_shot", json!({ "frames": ["2x1"] }), "frames is a list"),
            ("qa_shot", json!({ "frames": ["Clock@<b>"] }), "frames is a list"),
            ("qa_inbox", json!({ "all": "yes" }), "all is not"),
            ("qa_resolve", json!({ "widget": "Clock" }), "span is required"),
        ] {
            let problem = args_problem(tool, &args(bad.clone())).unwrap_or_default();
            assert!(problem.contains(says), "{tool} {bad}: {problem}");
        }
    }

    #[test]
    fn qa_open_offers_the_surfaces_canvas() {
        let listed = tools();
        let open = listed.as_array().unwrap().iter().find(|t| t["name"] == "qa_open").unwrap();
        let canvases: Vec<&str> =
            open["inputSchema"]["properties"]["canvas"]["enum"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
        assert_eq!(canvases, ["sizes", "screen", "free", "surfaces"]);
        assert!(open["description"].as_str().unwrap().contains("AppSurfaces"));
    }

    #[test]
    fn refuses_debug_off_another_method_machine_or_page_and_a_body_not_json() {
        let json = Some("application/json");
        let at = |debug: bool, m: &Method, peer: &str, host: &str, origin: Option<&str>, site: Option<&str>, ct: Option<&str>| {
            let asked = Asked { method: m, port: 3922, peer: Some(peer), host: Some(host), origin, site, marker: None, content_type: ct };
            refusal_of(debug, &asked).map(|r| r.status)
        };
        assert_eq!(at(true, &Method::POST, "127.0.0.1", "127.0.0.1:3922", None, None, json), None);
        assert_eq!(at(true, &Method::POST, "::1", "localhost:3922", Some("http://localhost:5173"), None, json), None);
        assert_eq!(at(false, &Method::POST, "127.0.0.1", "127.0.0.1:3922", None, None, json), Some(404));
        assert_eq!(at(true, &Method::GET, "127.0.0.1", "127.0.0.1:3922", None, None, None), Some(405));
        assert_eq!(at(true, &Method::POST, "192.168.1.20", "127.0.0.1:3922", None, None, json), Some(403));
        assert_eq!(at(true, &Method::POST, "127.0.0.1", "studio-pc:3922", None, None, json), Some(403));
        assert_eq!(at(true, &Method::POST, "127.0.0.1", "127.0.0.1:3922", Some("https://evil.example"), None, json), Some(403));
        // a page on this machine, of another server
        assert_eq!(at(true, &Method::POST, "127.0.0.1", "127.0.0.1:3922", Some("http://127.0.0.1:8080"), None, json), Some(403));
        assert_eq!(at(true, &Method::POST, "127.0.0.1", "127.0.0.1:3922", Some("http://127.0.0.1:3922"), None, json), None);
        assert_eq!(at(true, &Method::POST, "127.0.0.1", "127.0.0.1:3922", None, Some("cross-site"), json), Some(403));
        assert_eq!(at(true, &Method::POST, "127.0.0.1", "127.0.0.1:3922", None, None, Some("text/plain")), Some(415));
    }

    #[test]
    fn lists_six_tools_each_with_a_closed_object_schema() {
        let tools = tools();
        let names: Vec<&str> = tools.as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap()).collect();
        assert_eq!(names, TOOL_NAMES);
        assert!(tools.as_array().unwrap().iter().all(|t| t["inputSchema"]["additionalProperties"] == false));
        // the proposal tool says who confirms, and claims no more
        let resolve =
            tools.as_array().unwrap().iter().find(|t| t["name"] == "qa_resolve").unwrap()["description"].as_str().unwrap().to_string();
        assert!(resolve.contains("The agent proposes; the owner confirms in the page"), "{resolve}");
        assert!(!resolve.contains("never") && !resolve.contains("cannot"), "{resolve}");
    }

    #[test]
    fn speaks_its_versions_and_a_later_dated_one_but_no_other() {
        assert!(PROTOCOL_VERSIONS.iter().all(|v| speaks(v)));
        assert!(speaks("2025-11-25"));
        assert!(!speaks("1999-01-01"));
        assert!(!speaks("2025-01-01"));
        assert!(!speaks("2026-1-1"));
        assert!(!speaks("next"));
    }

    #[test]
    fn the_findings_text_adds_what_the_last_reload_changed_when_the_page_says() {
        let plain = json!({ "text": "1 issue" });
        assert_eq!(relayed_text("qa_findings", &plain), "1 issue");
        let reloaded = json!({ "text": "1 issue", "changedSinceReload": { "summary": "Clock reloaded: 1 finding gone" } });
        assert_eq!(relayed_text("qa_findings", &reloaded), "1 issue\n\nChanged since the reload: Clock reloaded: 1 finding gone");
    }

    #[test]
    fn holds_a_result_to_its_cap() {
        let small = json!({ "findings": [1, 2], "summary": { "total": 2 } });
        assert_eq!(capped_json(small.clone()), small);
        let big = json!({ "findings": vec!["x".repeat(100); 1000], "summary": { "total": 1000 } });
        let held = capped_json(big);
        assert!(held.get("findings").is_none());
        assert_eq!(held["summary"]["total"], 1000);
        assert!(held["cut"].as_str().unwrap().contains("over 64 KB"));
        let text = capped("é".repeat(RESULT_MAX));
        assert!(text.len() < RESULT_MAX + 100 && text.ends_with("KB"), "{}", &text[text.len() - 40..]);
        assert_eq!(capped("short".into()), "short");
    }

    /// A `width` × `height` PNG of noise, which does not compress away.
    fn noise_png(width: u32, height: u32) -> Vec<u8> {
        let mut seed = 0x9e37_79b9_u32;
        let pixels: Vec<u8> = (0..width * height * 4)
            .map(|_| {
                seed ^= seed << 13;
                seed ^= seed >> 17;
                seed ^= seed << 5;
                seed as u8
            })
            .collect();
        let mut out = Vec::new();
        let mut encoder = png::Encoder::new(&mut out, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().unwrap();
        writer.write_image_data(&pixels).unwrap();
        writer.finish().unwrap();
        out
    }

    #[test]
    fn a_shot_returns_each_frame_as_an_image_under_the_cap_with_its_key_and_the_repro_command() {
        let shot = |key: &str, png: Option<Vec<u8>>| {
            let mut s = json!({ "frameKey": key, "width": 634, "height": 269, "dpr": 1.25, "path": "native" });
            match png {
                Some(png) => s["png"] = STANDARD.encode(png).into(),
                None => s["none"] = "no image here: open Widget QA in the Studio".into(),
            }
            s
        };
        let page = json!({
            "command": "node tools/qa/report.mjs --module CodingAgents --spans 4x6 --shots out",
            "frames": [{ "key": "CodingAgents@4x6", "label": "4x6", "px": "634x269" }],
            "shots": [shot("CodingAgents@4x6", Some(noise_png(300, 130))), shot("CodingAgents@2x4", Some(noise_png(200, 90))), shot("CodingAgents@1x2", None)],
        });
        let answer = shot_result(page);
        let content = answer["content"].as_array().unwrap();
        let images: Vec<&Value> = content.iter().filter(|c| c["type"] == "image").collect();
        assert_eq!(images.len(), 2);
        assert!(images.iter().all(|i| i["mimeType"] == "image/png"));
        let image_bytes: usize = images.iter().map(|i| i["data"].as_str().unwrap().len()).sum();
        assert!(image_bytes <= RESULT_MAX, "{image_bytes}");
        let text = content[0]["text"].as_str().unwrap();
        assert!(text.contains("CodingAgents@4x6: image 1, 634x269 px at DPR 1.25 (native), sent at "), "{text}");
        assert!(text.contains("CodingAgents@1x2: no image: no image here"), "{text}");
        assert!(text.contains("Repro (run in the repo): node tools/qa/report.mjs"), "{text}");
        let shots = answer["structuredContent"]["shots"].as_array().unwrap();
        assert!(shots.iter().all(|s| s.get("png").is_none()), "the JSON carries no PNG");
        let sent = &shots[0]["sent"];
        let (w, h) = (sent["width"].as_u64().unwrap(), sent["height"].as_u64().unwrap());
        assert!(w < 300 && h < 130, "{w}x{h}: scaled down to fit");
        assert_eq!(answer["structuredContent"]["command"], "node tools/qa/report.mjs --module CodingAgents --spans 4x6 --shots out");
    }

    #[test]
    fn a_shot_answer_holds_its_images_text_and_json_together_under_the_cap_and_none_is_read_past_8() {
        let shot = |key: String, png: Vec<u8>| json!({ "frameKey": key, "width": 634, "height": 269, "dpr": 1.0, "path": "playwright", "png": STANDARD.encode(png) });
        let shots: Vec<Value> = (0..10).map(|i| shot(format!("CodingAgents@{i}x6"), noise_png(160, 100))).collect();
        let answer = shot_result(json!({ "command": "node tools/qa/report.mjs", "frames": [], "shots": shots }));
        let content = answer["content"].as_array().unwrap();
        assert_eq!(content.iter().filter(|c| c["type"] == "image").count(), SHOT_FRAMES_MAX, "past 8 shots none is read");
        let total: usize =
            content.iter().map(|c| c["text"].as_str().map_or(0, str::len) + c["data"].as_str().map_or(0, str::len)).sum::<usize>()
                + crate::json::stringify(&answer["structuredContent"]).len();
        assert!(total <= RESULT_MAX + 2 * SENT_SLACK, "{total}");
    }

    fn anchored_note() -> (String, String, Value) {
        let (before, reference) = ("a".repeat(64), "b".repeat(64));
        (
            "CodingAgents".into(),
            "2x4".into(),
            json!({
                "text": "Too small.",
                "anchor": { "part": "CodingAgents › card.num", "box": [0.1, 0.2, 0.3, 0.4], "styles": { "fontSize": "14px", "color": "rgb(1, 2, 3)" }, "src": "src/widgets/coding-agents/view.tsx:12" },
                "markup": { "boxes": [{ "x": 0.1, "y": 0.2, "w": 0.3, "h": 0.4 }], "arrows": [{ "x1": 0.5, "y1": 0.5, "x2": 0.8, "y2": 0.2 }] },
                "images": [reference],
                "before": { "hash": before, "path": "native" }
            }),
        )
    }

    #[test]
    fn a_notes_detail_says_its_anchor_styles_markup_and_numbers_its_pictures() {
        let mut pictures = Vec::new();
        let plain = ("A".to_string(), "1x1".to_string(), json!("Plain."));
        let text = notes_detail(&[plain, anchored_note()], &mut pictures);
        assert!(text.starts_with("Notes with an anchor, markup or pictures:\n- CodingAgents 2x4: \"Too small.\""), "{text}");
        assert!(!text.contains("Plain."), "a note with none of it is the context's already");
        assert!(text.contains("anchor: CodingAgents › card.num · box 10% 20% 30% 40% (left, top, width, height) of the frame · src/widgets/coding-agents/view.tsx:12"), "{text}");
        assert!(text.contains("styles: fontSize 14px · color rgb(1, 2, 3)"), "{text}");
        assert!(text.contains("markup (fractions of the frame): a box at 10% 20%, 30% × 40%; an arrow from 50%, 50% to 80%, 20% · before image (native): image 1"), "{text}");
        assert!(text.contains("reference images: reference 1: image 2"), "{text}");
        assert_eq!(pictures.iter().map(|(_, h)| h.chars().next().unwrap()).collect::<String>(), "ab");
    }

    #[test]
    fn a_notes_detail_carries_a_tweaks_changes_and_its_before_and_after_pictures() {
        let tweak = json!({
            "changes": [{ "part": "value", "property": "font-size", "from": "14 px", "to": "18 px" }, { "part": "unit", "property": "hidden", "from": "shown", "to": "hidden" }],
            "before": "c".repeat(64),
            "after": "d".repeat(64)
        });
        let note = ("Clock".to_string(), "2x1".to_string(), json!({ "text": "Tweak.", "tweak": tweak }));
        let mut pictures = Vec::new();
        let text = notes_detail(&[note], &mut pictures);
        assert!(text.contains("tweak (the result wanted, not CSS to paste): value: font-size 14 px → 18 px; unit: hidden shown → hidden · before image: image 1 · after image (tweak drawn): image 2"), "{text}");
        assert_eq!(pictures.iter().map(|(_, h)| h.chars().next().unwrap()).collect::<String>(), "cd");
    }

    #[test]
    fn a_notes_detail_lists_each_note_on_a_span_on_its_own_with_its_own_pictures() {
        let tweak = json!({ "changes": [{ "part": "value", "property": "gap", "from": "4 px", "to": "2 px" }], "before": "c".repeat(64) });
        let second = ("CodingAgents".to_string(), "2x4~2".to_string(), json!({ "text": "Tighter.", "tweak": tweak }));
        let mut pictures = Vec::new();
        let text = notes_detail(&[anchored_note(), second], &mut pictures);
        assert!(text.contains("- CodingAgents 2x4: \"Too small.\""), "{text}");
        assert!(text.contains("- CodingAgents 2x4~2: \"Tighter.\""), "{text}");
        let (first, rest) = text.split_once("- CodingAgents 2x4~2").unwrap();
        assert!(first.contains("anchor: CodingAgents › card.num") && !first.contains("tweak"), "{text}");
        assert!(rest.contains("value: gap 4 px → 2 px · before image: image 3") && !rest.contains("anchor"), "{text}");
        assert_eq!(pictures.iter().map(|(_, h)| h.chars().next().unwrap()).collect::<String>(), "abc");
    }

    #[test]
    fn markup_with_no_before_image_says_no_image_was_taken_and_pictures_stop_at_the_cap() {
        let mut note = anchored_note();
        note.2.as_object_mut().unwrap().remove("before");
        let mut pictures = Vec::new();
        assert!(notes_detail(&[note.clone()], &mut pictures)
            .contains("a box at 10% 20%, 30% × 40%; an arrow from 50%, 50% to 80%, 20% · no image was taken"));
        let many = vec![note.clone(); INBOX_IMAGES_MAX + 1];
        let mut pictures = Vec::new();
        let text = notes_detail(&many, &mut pictures);
        assert_eq!(pictures.len(), INBOX_IMAGES_MAX);
        assert!(text.contains("reference 1 not sent (an answer carries 8 images at most)"), "{text}");
    }

    #[test]
    fn pictures_share_the_result_cap_with_the_text_and_one_the_store_lost_is_none() {
        let pngs = vec![Some(noise_png(300, 130)), None, Some(noise_png(200, 90))];
        let content = picture_content(&pngs, 4000);
        assert!(content[0].is_some() && content[1].is_none() && content[2].is_some());
        let bytes: usize = content.iter().flatten().map(|i| i["data"].as_str().unwrap().len()).sum();
        assert!(bytes + 4000 <= RESULT_MAX + 2 * SENT_SLACK, "{bytes}");
        assert!(content[0].as_ref().unwrap()["mimeType"] == "image/png");
    }

    #[test]
    fn a_hostile_shot_is_told_no_image_and_decodes_nothing() {
        // 33 bytes that declare 65535 x 65535 px, RGBA 16 bits: a decode would ask for 17 GB
        let mut hostile = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
        hostile.extend_from_slice(b"IHDR");
        hostile.extend_from_slice(&65_535u32.to_be_bytes());
        hostile.extend_from_slice(&65_535u32.to_be_bytes());
        hostile.extend_from_slice(&[16, 6, 0, 0, 0]);
        let wide = noise_png(40, 30);
        let shots = json!([
            { "frameKey": "Clock@2x1", "width": 1, "height": 1, "png": STANDARD.encode(&hostile) },
            { "frameKey": "Clock@3x1", "width": 1, "height": 1, "png": "not base64 !" },
            { "frameKey": "Clock@4x1", "width": 40, "height": 30, "png": STANDARD.encode(&wide) },
        ]);
        let answer = shot_result(json!({ "shots": shots }));
        let listed = answer["structuredContent"]["shots"].as_array().unwrap();
        assert!(listed[0]["none"].as_str().unwrap().contains("too large to read"), "{}", listed[0]);
        assert!(listed[1]["none"].is_string());
        assert_eq!(listed[2]["sent"], json!({ "width": 40, "height": 30 }));
        assert_eq!(answer["content"].as_array().unwrap().iter().filter(|c| c["type"] == "image").count(), 1);
    }

    #[test]
    fn a_proofs_text_says_its_images_and_its_diff_or_why_there_is_none() {
        let proof = json!({
            "frames": [{ "frameKey": "Clock@2x1", "hash": "a".repeat(64), "path": "native" }, { "frameKey": "Clock@3x1", "none": "not drawn" }],
            "diff": { "summary": "1 finding gone · value 14 → 18 px · no new findings" },
        });
        assert_eq!(proof_text(&proof), "Proof: 1 of 2 after images (native); 1 finding gone · value 14 → 18 px · no new findings");
        assert_eq!(proof_text(&json!({ "none": "Open Widget QA" })), "No proof: Open Widget QA");
    }
}

// Every `/events/*` stream, and `/events/mux`: several of them over one connection.
//
// A browser keeps at most 6 HTTP/1.1 connections open to one server, and each EventSource holds one for as long as it lives. A
// kiosk with a touch panel had six (config, extras, control, devices, Stream Deck, touch), so nothing else it asked for ever
// started: icons, a package's script, its data. The page now opens one `/events/mux?s=<stream>&s=<stream>…`, each `s` the path
// and query of a stream below (`/events/control?profile=desk`), and the mux relays every stream's events as
//
//   data: {"s": <index of the stream in the list>, "e": "<event name, message if none>", "d": "<the event's data>"}
//
// with one `{"s": i, "e": "__end"}` when a stream ends (the page opens the mux again). Its own keep-alive is the only comment.
// The streams are the same handlers a direct `/events/<name>` reaches, so each sends what it sends there, its first state included.

use axum::body::{Body, Bytes};
use axum::http::{Method, Response};
use futures_util::StreamExt;
use serde_json::json;
use tokio::sync::mpsc;

use crate::http::{self, Req};
use crate::App;

/// The most streams one mux carries.
const STREAMS_MAX: usize = 24;
/// The longest event the mux relays (a bigger one ends that stream with `__end`): a config snapshot is the largest there is.
const EVENT_MAX: usize = 8 * 1024 * 1024;

/// The `/events/<name>` stream `req` names (its path and query), or None for one that doesn't exist.
pub fn stream_for(app: &App, req: &Req) -> Option<Response<Body>> {
    Some(match req.path.as_str() {
        "/events/config" => crate::config::handle_events(app),
        "/events/control" => crate::control_store::handle_events(app, req),
        "/events/extras" => crate::extras::handle_events(app),
        "/events/audio" => crate::audio::handle_events(app),
        "/events/wavelink-meters" => crate::audio::handle_meter_events(app, req),
        "/events/streamdeck" => crate::streamdeck::routes::handle_events(app),
        "/events/chat" => crate::twitch::routes::handle_chat_events(app),
        "/events/touch" => crate::touch_hub::handle_events(app, req),
        "/events/weather" => crate::weather::handle_events(app, req),
        "/events/media" => crate::media_session::handle_events(app, req),
        "/events/ping" => crate::ping::handle_events(app, req),
        "/events/devices" => crate::devices::handle_events(app, req),
        "/events/steam" => crate::steam::routes::handle_events(app, req),
        _ => return None,
    })
}

/// One event block of a stream (`event:` and `data:` lines, `\n\n` cut off) as the mux's line for stream `index`; None for a
/// comment or an empty block.
fn relay(index: usize, block: &str) -> Option<Bytes> {
    let mut name = None;
    let mut data: Vec<&str> = Vec::new();
    for line in block.split('\n') {
        let line = line.strip_suffix('\r').unwrap_or(line);
        if line.starts_with(':') || line.is_empty() {
            continue;
        }
        let (field, value) = line.split_once(':').map_or((line, ""), |(f, v)| (f, v.strip_prefix(' ').unwrap_or(v)));
        match field {
            "event" => name = Some(value),
            "data" => data.push(value),
            _ => {}
        }
    }
    if data.is_empty() && name.is_none() {
        return None;
    }
    let line = json!({ "s": index, "e": name.unwrap_or("message"), "d": data.join("\n") });
    Some(Bytes::from(format!("data: {line}\n\n")))
}

/// GET /events/mux?s=<path?query>&s=… : the streams together (see the top of this file). 400 for a list that is empty, too long or
/// names something that isn't a stream.
pub fn handle(app: &App, req: &Req) -> Response<Body> {
    if req.method != Method::GET {
        return http::empty(405);
    }
    let query = req.search.strip_prefix('?').unwrap_or(&req.search);
    let wanted: Vec<String> =
        url::form_urlencoded::parse(query.as_bytes()).filter(|(k, _)| k == "s").map(|(_, v)| v.into_owned()).collect();
    if wanted.is_empty() || wanted.len() > STREAMS_MAX {
        return http::text(400, format!("send 1 to {STREAMS_MAX} streams as s=/events/<name>?<query>"));
    }
    let mut bodies = Vec::with_capacity(wanted.len());
    for target in &wanted {
        let (path, search) = target.split_once('?').map_or((target.as_str(), String::new()), |(p, q)| (p, format!("?{q}")));
        if path == "/events/mux" || !path.starts_with("/events/") {
            return http::text(400, format!("{path} is not an event stream"));
        }
        let sub = Req {
            method: Method::GET,
            headers: req.headers.clone(),
            peer: req.peer.clone(),
            url: target.clone(),
            path: path.to_string(),
            search,
            body: Body::empty(),
        };
        let Some(response) = stream_for(app, &sub) else {
            return http::text(400, format!("{path} is not an event stream"));
        };
        if !response.status().is_success() {
            return response;
        }
        bodies.push(response.into_body());
    }
    let (tx, rx) = mpsc::unbounded_channel::<Bytes>();
    let mut tasks = Vec::with_capacity(bodies.len());
    for (index, body) in bodies.into_iter().enumerate() {
        let tx = tx.clone();
        tasks.push(tokio::spawn(async move {
            let mut chunks = body.into_data_stream();
            let mut buffer = String::new();
            while let Some(Ok(chunk)) = chunks.next().await {
                buffer.push_str(&String::from_utf8_lossy(&chunk));
                if buffer.len() > EVENT_MAX {
                    break;
                }
                while let Some(end) = buffer.find("\n\n") {
                    let block: String = buffer.drain(..end + 2).collect();
                    if let Some(line) = relay(index, &block[..end]) {
                        if tx.send(line).is_err() {
                            return;
                        }
                    }
                }
            }
            let _ = tx.send(Bytes::from(format!("data: {}\n\n", json!({ "s": index, "e": "__end" }))));
        }));
    }
    drop(tx);
    // the streams' tasks end with the mux: dropping the guard aborts them, and with them their handlers' client counts
    struct Abort(Vec<tokio::task::JoinHandle<()>>);
    impl Drop for Abort {
        fn drop(&mut self) {
            for t in &self.0 {
                t.abort();
            }
        }
    }
    let client = app.debug.sse_open("mux");
    crate::sse::response(rx, app.shutdown.clone(), Box::new((Abort(tasks), client)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_block_becomes_one_line_naming_its_stream_and_event() {
        let line = |b: &str| relay(2, b).map(|x| String::from_utf8(x.to_vec()).unwrap());
        assert_eq!(line("data: {\"a\":1}").unwrap(), "data: {\"s\":2,\"e\":\"message\",\"d\":\"{\\\"a\\\":1}\"}\n\n");
        assert_eq!(line("event: reload\ndata: x\ndata: y").unwrap(), "data: {\"s\":2,\"e\":\"reload\",\"d\":\"x\\ny\"}\n\n");
        assert_eq!(line(": keep-alive"), None);
        assert_eq!(line(""), None);
    }
}

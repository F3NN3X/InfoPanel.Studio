// The audio control the Stream Mixer and the audio buttons use: this PC's Windows audio (Core Audio) and Elgato Wave Link,
// read into one state and written by POST /api/audio/act. GET /api/audio and the SSE /events/audio carry that state; Wave Link's
// level meters, which change about 20 times a second, have their own SSE, /events/wavelink-meters (see `meters`); a
// write is refused from other machines (unless remote editing is on) and needs the control marker header. Windows' side
// exists on Windows only; elsewhere it reports `available: false` and its writes answer 503.

pub mod act;
#[cfg(windows)]
mod coreaudio;
pub mod meters;
mod scale;
pub mod state;
pub mod wavelink;
pub mod wire;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError, Weak};

use axum::body::{Body, Bytes};
use axum::http::{Method, Response};
use serde_json::Value;
use tokio::sync::watch;
use tokio::task::JoinHandle;

use crate::http::{self, Req};
use crate::request_guard::control_write_refusal;
use crate::{sse, supervisor, App};
use act::{Act, WinAct};
use state::{AudioState, WindowsState};
use wavelink::WaveLink;

const MAX_BODY_BYTES: usize = 4 * 1024;

/// Windows' audio and Wave Link as kiosks see them, and the way to write to both.
pub struct Audio {
    windows: Mutex<WindowsState>,
    wavelink: WaveLink,
    #[cfg(windows)]
    core: Arc<coreaudio::Backend>,
    /// Set by `start`: a server that never started its backends (a test) neither writes to Windows nor opens its settings.
    #[cfg_attr(not(windows), allow(dead_code))]
    started: AtomicBool,
    /// The newest state as an event; a stream only ever needs this one, so a reader that stalls costs nothing.
    latest: watch::Sender<Bytes>,
}

/// Wave Link's `ws-info.json` under this user's local app data, when there is one.
pub fn local_ws_info() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|dir| wavelink::ws_info_path(dir.as_ref()))
}

impl Audio {
    /// The audio over Wave Link's `ws-info.json` (None: no Wave Link is looked for). Nothing runs until `start`.
    pub fn new(ws_info: Option<PathBuf>) -> Arc<Self> {
        Arc::new_cyclic(|weak: &Weak<Self>| {
            let weak = weak.clone();
            Self {
                windows: Mutex::new(WindowsState::default()),
                wavelink: WaveLink::new(ws_info, move || {
                    if let Some(audio) = weak.upgrade() {
                        audio.publish();
                    }
                }),
                #[cfg(windows)]
                core: Arc::new(coreaudio::Backend::new()),
                started: AtomicBool::new(false),
                latest: watch::channel(Bytes::new()).0,
            }
        })
    }

    pub fn state(&self) -> AudioState {
        AudioState { windows: self.windows.lock().unwrap_or_else(PoisonError::into_inner).clone(), wavelink: self.wavelink.state() }
    }

    fn json(&self) -> String {
        serde_json::to_string(&self.state()).unwrap_or_else(|_| "{}".into())
    }

    /// Makes the full state the one every open stream sends next. The state is read inside the channel's lock, so of two
    /// publishes the later reader wins.
    pub fn publish(&self) {
        self.latest.send_modify(|event| *event = sse::event(&self.json()));
    }

    /// A stream's receiver, holding the state as of now.
    fn listen(&self) -> watch::Receiver<Bytes> {
        self.publish();
        self.latest.subscribe()
    }

    /// Starts the Windows audio thread and the Wave Link connection, each under the supervisor.
    pub fn start(self: &Arc<Self>, shutdown: &watch::Receiver<bool>) -> Vec<JoinHandle<()>> {
        self.started.store(true, Ordering::SeqCst);
        let mut tasks = Vec::new();
        #[cfg(windows)]
        tasks.push({
            let audio = Arc::clone(self);
            let stop = shutdown.clone();
            supervisor::spawn("audio-windows", shutdown.clone(), move || {
                let (audio, stop) = (Arc::clone(&audio), stop.clone());
                async move {
                    let on_state: Arc<dyn Fn(WindowsState) + Send + Sync> = {
                        let audio = Arc::clone(&audio);
                        Arc::new(move |next| {
                            *audio.windows.lock().unwrap_or_else(PoisonError::into_inner) = next;
                            audio.publish();
                        })
                    };
                    audio.core.run(stop, on_state).await;
                }
            })
        });
        let audio = Arc::clone(self);
        tasks.push(supervisor::spawn("wavelink", shutdown.clone(), move || {
            let audio = Arc::clone(&audio);
            async move { audio.wavelink.run().await }
        }));
        tasks
    }

    /// Hands a Windows write to its backend; false when there is none (or the platform has none).
    #[cfg(windows)]
    fn send_windows(&self, act: WinAct) -> bool {
        if act == WinAct::Settings {
            return self.started.load(Ordering::SeqCst)
                && std::process::Command::new("explorer.exe").arg("ms-settings:sound").spawn().is_ok();
        }
        self.windows.lock().unwrap_or_else(PoisonError::into_inner).available && self.core.send(act)
    }

    #[cfg(not(windows))]
    fn send_windows(&self, _act: WinAct) -> bool {
        false
    }
}

/// GET /api/audio → the state; any other method 405.
pub fn handle_state(app: &App, req: &Req) -> Response<Body> {
    if req.method != Method::GET {
        return http::empty(405);
    }
    let state = serde_json::to_value(app.audio.state()).unwrap_or(Value::Null);
    http::json(200, &state)
}

/// /events/audio: the state now, then each change.
pub fn handle_events(app: &App) -> Response<Body> {
    let rx = app.audio.listen();
    let client = app.debug.sse_open("audio");
    sse::latest_response(rx, app.shutdown.clone(), Box::new(client))
}

/// /events/wavelink-meters: every Wave Link meter as it stands now, then only the meters that changed (`{"meters":{key:{left,right,
/// leftDb,rightDb}},"removed":[key]}`, ~20 a second; `"full":true` on the first and after a stretch the reader missed). While no
/// stream is open the connection neither asks for nor reads meters. 429 once a client holds 16 streams or 32 are open in all.
pub fn handle_meter_events(app: &App, req: &Req) -> Response<Body> {
    let hub = Arc::clone(app.audio.wavelink.meters());
    let Some((first, rx, guard)) = hub.subscribe(&req.peer) else {
        return http::text(429, "Too many Wave Link meter streams are open.");
    };
    let client = app.debug.sse_open("wavelink-meters");
    let resync = Box::new({
        let hub = Arc::clone(&hub);
        move || hub.snapshot()
    });
    sse::broadcast_response(first, rx, resync, app.shutdown.clone(), Box::new((guard, client)))
}

/// POST /api/audio/act → 204 once the write is handed on. Needs a JSON body and `X-Dashboard-Control: 1`; 403 from another
/// machine while remote editing is off; 400 for a body that is not an action; 503 when that backend isn't running.
pub async fn handle_act(app: &App, mut req: Req) -> std::io::Result<Response<Body>> {
    if req.method != Method::POST {
        return Ok(http::empty(405));
    }
    if let Some(response) = app.refuse_remote_edit(&req) {
        return Ok(response);
    }
    if let Some(refusal) = control_write_refusal(req.header("content-type").as_deref(), req.header("x-dashboard-control").as_deref()) {
        return Ok(http::text(refusal.status, refusal.message));
    }
    let body = match req.read_body(MAX_BODY_BYTES).await {
        Ok(body) => body,
        Err(http::BodyRefused) => return Ok(http::closing(http::text(400, "expected a JSON object"))),
    };
    let act = match act::parse(&body) {
        Ok(act) => act,
        Err(message) => return Ok(http::text(400, message)),
    };
    let audio = &app.audio;
    let (sent, backend) = match act {
        Act::Windows(act) => (audio.send_windows(act), "Windows audio"),
        Act::WaveLink(act) => (audio.wavelink.send(act), "Wave Link"),
    };
    Ok(if sent { http::empty(204) } else { http::text(503, format!("{backend} isn't available")) })
}

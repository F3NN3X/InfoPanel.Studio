// Widget QA's own window: `?qa` in a Studio window, the primary host of Claude's QA tools on Windows, where a hidden Tauri window keeps
// drawing at full rate and captures a frame natively (the v3 investigation's spike). The studio's Widget QA entry opens or focuses it
// (`open_qa_window`); the server opens it hidden when a call finds no page open and wakes it before each command (ips-server
// qa_channel.rs `QaHost`). Hidden and unused for `IDLE`, its webview is suspended (webview2.rs, its own state, never the studio's), and
// the next command resumes it. Its page tells the relay it is the window (src/qa/page/channel.ts) and captures through `qa_capture`:
// CDP `Page.captureScreenshot` clipped to the frame, `CapturePreview` cropped to it when that fails, each within `CAPTURE_TIMEOUT`, since
// a suspended webview never answers. Both commands are this window's and the studio's alone (control.rs), and debug mode's only.
// macOS and Linux keep Widget QA in a browser tab: a hidden webview there is throttled (unverified on macOS 14+), so `supported` is
// false and the studio opens the tab as before.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Manager, Url, WebviewWindow};

use crate::state::{lock, AppState, Phase};

pub const QA: &str = "qa";
/// How long the window may sit hidden and unused before its webview is suspended.
pub const IDLE: Duration = Duration::from_secs(10 * 60);
/// How often the window is looked at for that.
const IDLE_CHECK: Duration = Duration::from_secs(30);
/// The most a capture may take: a suspended webview never calls back.
pub const CAPTURE_TIMEOUT: Duration = Duration::from_secs(5);

/// When the window was last used: opened, shown, or sent a command.
static LAST_USE: Mutex<Option<Instant>> = Mutex::new(None);
/// A thread is building the window for the server (`Host::open`): a second call meanwhile builds nothing.
static OPENING: AtomicBool = AtomicBool::new(false);

/// Whether Widget QA has its own window on this platform.
pub fn supported() -> bool {
    cfg!(windows)
}

fn touch() {
    *lock(&LAST_USE) = Some(Instant::now());
}

/// Whether a window hidden since `last_use` is suspended now: hidden, not suspended yet, and unused for `IDLE`.
pub fn wants_sleep(visible: bool, suspended: bool, last_use: Option<Instant>, now: Instant) -> bool {
    !visible && !suspended && last_use.is_none_or(|t| now.duration_since(t) >= IDLE)
}

/// `?qa` (and `query`, `&w=…`) on the server's origin while it runs; otherwise `None`.
fn qa_url(app: &AppHandle, query: &str) -> Option<Url> {
    let status = app.state::<AppState>().status();
    (status.state == Phase::Running).then(|| Url::parse(&format!("{}/?qa{query}", status.origin)).ok()).flatten()
}

/// Builds the window at `query` unless it is open; whether it is open now.
fn build(app: &AppHandle, query: &str, visible: bool) -> bool {
    if app.get_webview_window(QA).is_some() {
        return true;
    }
    let Some(url) = qa_url(app, query) else { return false };
    touch();
    match crate::windows::build_qa(app, QA, url, visible) {
        Ok(window) => {
            // a window closed while asleep leaves no sleep behind for the next one
            window.on_window_event(|event| {
                if matches!(event, tauri::WindowEvent::Destroyed) {
                    crate::webview2::forget(QA);
                }
            });
            true
        }
        Err(e) => {
            log::error!("could not open Widget QA's window: {e}");
            false
        }
    }
}

/// The studio's Widget QA entry: shows and focuses the window (built if needed, at `query`; an open one moves there). False where
/// Widget QA has no window (the studio opens a tab), or the server is not running.
pub fn show(app: &AppHandle, query: &str) -> bool {
    if !supported() {
        return false;
    }
    let Some(window) = app.get_webview_window(QA) else { return build(app, query, true) };
    touch();
    crate::webview2::resume(&window);
    if !query.is_empty() {
        if let Some(url) = qa_url(app, query) {
            let _ = window.navigate(url);
        }
    }
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
    true
}

/// A command is about to reach the window: count it as used, void any suspend decided before now, and resume it if it sleeps.
pub fn wake(app: &AppHandle) {
    touch();
    crate::webview2::cancel_suspends(QA);
    if let Some(window) = app.get_webview_window(QA).filter(|_| crate::webview2::is_suspended(QA)) {
        crate::webview2::resume(&window);
    }
}

/// Suspends the window once it has been hidden and unused for `IDLE`; runs for the app's life.
pub fn watch_idle(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(IDLE_CHECK);
        let Some(window) = app.get_webview_window(QA) else { continue };
        // read before the decision: a command that wakes the window after this makes the suspend stale, not just late
        let asked = crate::webview2::shows(QA);
        let visible = window.is_visible().unwrap_or(true) && !window.is_minimized().unwrap_or(false);
        if wants_sleep(visible, crate::webview2::is_suspended(QA), *lock(&LAST_USE), Instant::now()) {
            log::debug!("Widget QA's window is hidden and idle: suspending it");
            crate::webview2::suspend_asked(&window, asked);
        }
    });
}

/// The server's side of the window (ips-server qa_channel.rs `QaHost`).
pub struct Host(pub AppHandle);

impl ips_server::qa_channel::QaHost for Host {
    fn open(&self) {
        // one build at a time: two calls that both find no window would build two
        if OPENING.swap(true, Ordering::SeqCst) {
            return;
        }
        // built off the server's thread: building a webview waits on the event loop
        let app = self.0.clone();
        std::thread::spawn(move || {
            // a window that exists but finds no page open is asleep: its page's stream dropped while it was suspended, and only a
            // resume lets the page reconnect (build leaves an existing window as it is)
            wake(&app);
            build(&app, "", false);
            OPENING.store(false, Ordering::SeqCst);
        });
    }

    fn wake(&self) {
        wake(&self.0);
    }
}

/// A frame as `qa_capture` took it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Capture {
    /// The PNG, base64.
    pub png: String,
    /// How: `native` (CDP `Page.captureScreenshot`) or `native-preview` (`CapturePreview`, cropped).
    pub path: &'static str,
}

/// A rect of the page, in its CSS px (document coordinates for CDP; the viewport's for the fallback, which captures the viewport).
#[derive(Debug, Clone, Copy, serde::Deserialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// The page's devicePixelRatio, which the fallback's viewport PNG is drawn at.
    pub dpr: f64,
}

/// How far past the window's size a rect may reach (CSS px), and the most it may take (device px a side, squared).
const RECT_SLACK: f64 = 64.0;
const RECT_PX_MAX: f64 = 4096.0 * 4096.0;

/// What a page's rect may be, in a window `viewport` CSS px across: finite, not empty, inside the window (the page does not scroll
/// its document: the frame is scrolled into view first) and at most `RECT_PX_MAX` device px.
pub fn rect_problem(r: &Rect, viewport: (f64, f64)) -> Option<&'static str> {
    let finite = [r.x, r.y, r.width, r.height, r.dpr, viewport.0, viewport.1].iter().all(|v| v.is_finite());
    let inside =
        finite && r.x >= 0.0 && r.y >= 0.0 && r.x + r.width <= viewport.0 + RECT_SLACK && r.y + r.height <= viewport.1 + RECT_SLACK;
    (!inside || r.width < 1.0 || r.height < 1.0 || !(0.25..=8.0).contains(&r.dpr) || r.width * r.dpr * r.height * r.dpr > RECT_PX_MAX)
        .then_some("the frame's rect is not one on the page")
}

/// Whether `url` is the QA page: the server's `/` with `qa` in its query. The window loads nothing else (`windows.rs` `build_qa`),
/// and `qa_capture` answers nothing else.
pub fn is_qa_url(url: &Url) -> bool {
    url.path() == "/" && url.query_pairs().any(|(k, _)| k == "qa")
}

/// What `open_qa_window`'s query may be: empty, or the page's own params after `?qa`: `&key=value` pairs of URL characters.
pub fn query_ok(query: &str) -> bool {
    (query.is_empty() || query.starts_with('&')) && query.chars().all(|c| c.is_ascii_alphanumeric() || "&=-_./%,".contains(c))
}

/// The frame at `rect` of Widget QA's window as a PNG. Its window and debug mode only.
#[tauri::command]
pub async fn qa_capture(app: AppHandle, window: WebviewWindow, rect: Rect) -> Result<Capture, String> {
    if window.label() != QA {
        return Err("only Widget QA's window captures a frame".into());
    }
    if !app.state::<AppState>().debug() {
        return Err("Widget QA captures in debug mode only".into());
    }
    // only the QA page itself: not whatever else this origin serves
    if !window.url().is_ok_and(|url| is_qa_url(&url)) {
        return Err("Widget QA's window captures its own page only".into());
    }
    // the window's inner size in CSS px (it is not zoomed: windows.rs `build_qa`)
    let viewport = window.inner_size().map(|s| (f64::from(s.width), f64::from(s.height))).unwrap_or_default();
    let scale = window.scale_factor().unwrap_or(1.0).max(0.25);
    if let Some(problem) = rect_problem(&rect, (viewport.0 / scale, viewport.1 / scale)) {
        return Err(problem.into());
    }
    touch();
    capture(&window, rect).await
}

/// Opens or focuses Widget QA's window (`query`: the page's own params, `&w=Clock`); false where it has none, and the studio opens a
/// tab. Debug mode only, as the page. Async: a sync command runs on the main thread, and building a window there deadlocks on
/// Windows (the window stays at about:blank and the call never returns).
#[tauri::command]
pub async fn open_qa_window(app: AppHandle, query: Option<String>) -> bool {
    let query = query.unwrap_or_default();
    // the page's own params only: `&key=value` pairs, nothing that leaves `?qa` (`?qax` is another page)
    app.state::<AppState>().debug() && query_ok(&query) && show(&app, &query)
}

#[cfg(not(windows))]
async fn capture(_window: &WebviewWindow, _rect: Rect) -> Result<Capture, String> {
    Err("no native capture here: Widget QA's window captures on Windows only".into())
}

#[cfg(windows)]
async fn capture(window: &WebviewWindow, rect: Rect) -> Result<Capture, String> {
    let timed_out = || format!("Widget QA's window did not capture in {} s (asleep?)", CAPTURE_TIMEOUT.as_secs());
    match tokio::time::timeout(CAPTURE_TIMEOUT, native::screenshot(window, rect)).await {
        Ok(Ok(png)) => Ok(Capture { png, path: "native" }),
        Err(_) => Err(timed_out()),
        Ok(Err(e)) => {
            log::debug!("CDP capture failed ({e}); trying CapturePreview");
            let viewport = tokio::time::timeout(CAPTURE_TIMEOUT, native::preview(window)).await.map_err(|_| timed_out())??;
            let px = |v: f64| (v * rect.dpr).round().max(0.0) as u32;
            let (x, y, w, h) = (px(rect.x), px(rect.y), px(rect.width), px(rect.height));
            let png = ips_server::qa_images::crop_png(&viewport, x, y, w, h).ok_or("the window's capture did not crop to the frame")?;
            use base64::Engine;
            Ok(Capture { png: base64::engine::general_purpose::STANDARD.encode(png), path: "native-preview" })
        }
    }
}

#[cfg(windows)]
mod native {
    use super::Rect;
    use ::windows::Win32::System::Com::{IStream, STREAM_SEEK_SET};
    use ::windows::Win32::UI::Shell::SHCreateMemStream;
    use serde_json::{json, Value};
    use tauri::WebviewWindow;
    use tokio::sync::oneshot;
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2, COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG};
    use webview2_com::{CallDevToolsProtocolMethodCompletedHandler, CapturePreviewCompletedHandler};
    use windows_core::HSTRING;

    type Sent<T> = oneshot::Sender<Result<T, String>>;

    /// Runs `f` on the webview's thread with its core; what it sends.
    async fn on_core<T: Send + 'static>(
        window: &WebviewWindow,
        f: impl FnOnce(ICoreWebView2, Sent<T>) + Send + 'static,
    ) -> Result<T, String> {
        let (tx, rx) = oneshot::channel();
        window
            .with_webview(move |webview| match unsafe { webview.controller().CoreWebView2() } {
                Ok(core) => f(core, tx),
                Err(e) => {
                    let _ = tx.send(Err(e.to_string()));
                }
            })
            .map_err(|e| e.to_string())?;
        rx.await.map_err(|_| "the webview dropped the capture".to_string())?
    }

    /// CDP `Page.captureScreenshot`, clipped to `rect` (CSS px of the document, which does not scroll; the viewport only, so the page is
    /// not resized and laid out again mid-check): the PNG, base64.
    pub async fn screenshot(window: &WebviewWindow, rect: Rect) -> Result<String, String> {
        let params = json!({
            "format": "png",
            "clip": { "x": rect.x, "y": rect.y, "width": rect.width, "height": rect.height, "scale": 1 },
            "captureBeyondViewport": false,
        });
        let raw = on_core(window, move |core, tx| {
            let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |result, json| {
                let _ = tx.send(result.map(|_| json.clone()).map_err(|e| format!("{e} {json}")));
                Ok(())
            }));
            if let Err(e) = unsafe {
                core.CallDevToolsProtocolMethod(&HSTRING::from("Page.captureScreenshot"), &HSTRING::from(params.to_string()), &done)
            } {
                log::warn!("could not ask for a capture: {e}");
            }
        })
        .await?;
        let value: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
        value["data"].as_str().map(String::from).ok_or_else(|| "the capture had no image".into())
    }

    fn read_stream(stream: &IStream) -> Result<Vec<u8>, String> {
        unsafe {
            stream.Seek(0, STREAM_SEEK_SET, None).map_err(|e| e.to_string())?;
            let (mut out, mut buf) = (Vec::new(), vec![0u8; 1 << 16]);
            loop {
                let mut n = 0u32;
                stream.Read(buf.as_mut_ptr().cast(), buf.len() as u32, Some(&mut n)).ok().map_err(|e| e.to_string())?;
                if n == 0 {
                    return Ok(out);
                }
                out.extend_from_slice(&buf[..n as usize]);
            }
        }
    }

    /// `CapturePreview`: the visible viewport as a PNG, at the page's DPR.
    pub async fn preview(window: &WebviewWindow) -> Result<Vec<u8>, String> {
        on_core(window, move |core, tx| unsafe {
            let Some(stream) = SHCreateMemStream(None) else {
                let _ = tx.send(Err("no memory stream for the capture".into()));
                return;
            };
            let read = stream.clone();
            let done = CapturePreviewCompletedHandler::create(Box::new(move |result| {
                let _ = tx.send(result.map_err(|e| e.to_string()).and_then(|_| read_stream(&read)));
                Ok(())
            }));
            if let Err(e) = core.CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG, &stream, &done) {
                log::warn!("could not ask for a capture: {e}");
            }
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_hidden_window_sleeps_once_unused_for_idle_and_never_a_shown_one() {
        let now = Instant::now();
        let long_ago = now.checked_sub(IDLE + Duration::from_secs(1));
        let just_now = now.checked_sub(Duration::from_secs(5));
        assert!(wants_sleep(false, false, long_ago, now));
        assert!(wants_sleep(false, false, None, now));
        assert!(!wants_sleep(false, false, just_now, now));
        assert!(!wants_sleep(true, false, long_ago, now));
        assert!(!wants_sleep(false, true, long_ago, now), "asleep already");
        // ten minutes: a window unused for three still sits awake
        assert_eq!(IDLE, Duration::from_secs(600));
        assert!(!wants_sleep(false, false, now.checked_sub(Duration::from_secs(180)), now));
    }

    #[test]
    fn a_rect_is_one_inside_the_window_and_not_huge() {
        let window = (1600.0, 900.0);
        let r = Rect { x: 10.0, y: 108.2, width: 634.66, height: 269.0, dpr: 1.25 };
        assert_eq!(rect_problem(&r, window), None);
        for bad in [
            Rect { x: -1.0, ..r },
            Rect { width: 0.5, ..r },
            Rect { height: f64::NAN, ..r },
            Rect { x: 19_900.0, ..r },
            Rect { y: 900.0, ..r },
            Rect { width: 20_000.0, x: 0.0, ..r },
            Rect { dpr: 0.0, ..r },
            // inside the window, but more device px than a capture takes
            Rect { x: 0.0, y: 0.0, width: 1600.0, height: 900.0, dpr: 8.0 },
        ] {
            assert!(rect_problem(&bad, window).is_some(), "{bad:?}");
        }
        assert_eq!(rect_problem(&Rect { x: 0.0, y: 0.0, width: 1600.0, height: 900.0, dpr: 2.0 }, window), None);
        assert!(rect_problem(&r, (f64::NAN, 900.0)).is_some());
    }

    #[test]
    fn only_the_qa_page_is_the_qa_pages_url_and_its_query_is_its_own_params() {
        let url = |s: &str| Url::parse(s).unwrap();
        assert!(is_qa_url(&url("http://127.0.0.1:3922/?qa")));
        assert!(is_qa_url(&url("http://127.0.0.1:3922/?qa&w=Clock&role=window")));
        for other in
            ["http://127.0.0.1:3922/", "http://127.0.0.1:3922/?qax", "http://127.0.0.1:3922/studio?qa", "http://127.0.0.1:3922/kiosk/?qa"]
        {
            assert!(!is_qa_url(&url(other)), "{other}");
        }
        assert!(query_ok("") && query_ok("&w=Clock&panel=1920x550/12x12,2"));
        assert!(!query_ok("x"), "?qax is another page");
        assert!(!query_ok("&a=<b>") && !query_ok("&a=b c") && !query_ok("#x"));
    }
}

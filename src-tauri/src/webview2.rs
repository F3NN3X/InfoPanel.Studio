// WebView2 calls Tauri has no API for: suspending a window's webview while it is hidden or minimized
// (the studio's, and Widget QA's window once it is idle: qa_window.rs; each window's state is its own),
// a low memory target while it is unfocused, reloading after a renderer crash (and
// rebuilding the window when the browser process exits), the
// runtime-updated notice, and the WebView2 task manager. A hidden window keeps rendering (animations and
// transitions run at full rate in a host nobody sees), and `visibilitychange` does not fire on
// minimize, so the shell tells WebView2 itself. Windows only; elsewhere these do nothing.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::WebviewWindow;

/// One window's suspend state. Its flags change only inside the main-thread closure of `apply` (and
/// the completion handler, which runs there too), so suspends and resumes serialize in the order they
/// were asked for.
#[derive(Default)]
struct Slot {
    /// Counts resume requests when they are made (not when the main thread gets to them), so a
    /// suspend asked for before a show never lands after it.
    #[cfg_attr(not(windows), allow(dead_code))]
    shows: AtomicU64,
    /// The webview is suspended (or on its way to it).
    suspended: AtomicBool,
    /// Counts resumes, so a suspend that finishes late can tell the window was shown meanwhile.
    #[cfg_attr(not(windows), allow(dead_code))]
    resumes: AtomicU64,
    /// The memory target is Low (suspending did not work, or the window is unfocused); resume and
    /// focus put it back.
    #[cfg_attr(not(windows), allow(dead_code))]
    memory_lowered: AtomicBool,
}

/// Each window's state, by its label: the studio and Widget QA's window suspend apart.
static SLOTS: Mutex<BTreeMap<String, Arc<Slot>>> = Mutex::new(BTreeMap::new());

fn slot(label: &str) -> Arc<Slot> {
    Arc::clone(crate::state::lock(&SLOTS).entry(label.to_owned()).or_default())
}

/// The window's webview was destroyed: the next one is fresh, neither suspended nor at a lowered memory target.
pub fn forget(label: &str) {
    let slot = slot(label);
    slot.suspended.store(false, Ordering::SeqCst);
    slot.memory_lowered.store(false, Ordering::SeqCst);
}

/// What a failed WebView2 process calls for.
#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Debug, PartialEq, Eq)]
pub enum Recovery {
    /// The renderer crashed or hung: reload the page.
    Reload,
    /// The browser process exited: the webview is dead (it draws black and refuses every call), so
    /// the window is rebuilt.
    Rebuild,
    /// Only logged: another kind, or a recovery less than a minute ago (a page that keeps crashing
    /// doesn't loop).
    Log,
}

#[cfg_attr(not(windows), allow(dead_code))]
pub fn recovery(renderer: bool, browser_exited: bool, since_last: Option<std::time::Duration>) -> Recovery {
    let allowed = since_last.is_none_or(|d| d >= std::time::Duration::from_secs(60));
    match (allowed, renderer, browser_exited) {
        (true, true, _) => Recovery::Reload,
        (true, _, true) => Recovery::Rebuild,
        _ => Recovery::Log,
    }
}

/// A window nobody can see: minimized or hidden. A visible, unminimized window (the studio, or
/// Kiosk view in the same window) is never suspended.
pub fn wants_suspend(minimized: bool, visible: bool) -> bool {
    minimized || !visible
}

/// Whether the window's webview is suspended (or on its way to it).
pub fn is_suspended(label: &str) -> bool {
    slot(label).suspended.load(Ordering::SeqCst)
}

/// Sets `flag` to `to`; true when that changed it.
#[cfg_attr(not(windows), allow(dead_code))]
fn flip(flag: &AtomicBool, to: bool) -> bool {
    flag.swap(to, Ordering::SeqCst) != to
}

/// Suspends the webview of the (just hidden or minimized) window, unless it is visible again by the
/// time the main thread gets to it.
pub fn suspend(window: &WebviewWindow) {
    suspend_asked(window, shows(window.label()));
}

/// The window's resume requests so far: read it before deciding to suspend, and pass it to `suspend_asked`.
pub fn shows(label: &str) -> u64 {
    slot(label).shows.load(Ordering::SeqCst)
}

/// A command is about to reach the window: any suspend decided before now (`shows` read before it) is stale, resumed or not.
pub fn cancel_suspends(label: &str) {
    slot(label).shows.fetch_add(1, Ordering::SeqCst);
}

/// `suspend`, for a decision made when `asked` resumes had been requested: stale if one came since.
pub fn suspend_asked(window: &WebviewWindow, asked: u64) {
    apply(window, true, asked);
}

/// Resumes the webview; call before the window is shown. Also cancels a suspend still on its way.
pub fn resume(window: &WebviewWindow) {
    let shows = slot(window.label()).shows.fetch_add(1, Ordering::SeqCst) + 1;
    apply(window, false, shows);
}

/// A suspend asked for when `asked` resumes had been requested is stale once another came since.
#[cfg_attr(not(windows), allow(dead_code))]
fn stale(slot: &Slot, asked: u64) -> bool {
    slot.shows.load(Ordering::SeqCst) != asked
}

/// Event sent to the main window when WebView2 has a newer runtime installed; the payload is
/// `{ "version": "<new version or empty>" }`.
pub const RUNTIME_UPDATED_EVENT: &str = "webview-runtime-updated";

#[cfg(not(windows))]
fn apply(_window: &WebviewWindow, _suspend: bool, _shows: u64) {}

#[cfg(not(windows))]
pub fn set_unfocused(_window: &WebviewWindow, _unfocused: bool) {}

#[cfg(not(windows))]
pub fn watch(_window: &WebviewWindow) {}

#[cfg(not(windows))]
pub fn open_task_manager(_window: &WebviewWindow) -> Result<(), String> {
    Err("The WebView2 task manager is only in the Windows app.".into())
}

#[cfg(windows)]
use windows_impl::apply;

#[cfg(windows)]
pub use windows_impl::{open_task_manager, set_unfocused, watch};

#[cfg(windows)]
mod windows_impl {
    use super::{flip, slot, stale, wants_suspend, Recovery, Slot, RUNTIME_UPDATED_EVENT};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2, ICoreWebView2Controller, ICoreWebView2_19, ICoreWebView2_2, ICoreWebView2_3, ICoreWebView2_6,
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
        COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED, COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE,
    };
    use webview2_com::{take_pwstr, NewBrowserVersionAvailableEventHandler, ProcessFailedEventHandler, TrySuspendCompletedHandler};
    use windows_core::Interface;

    fn set_memory_level(webview: &ICoreWebView2, level: COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL) -> windows_core::Result<()> {
        unsafe { webview.cast::<ICoreWebView2_19>()?.SetMemoryUsageTargetLevel(level) }
    }

    /// Hides the webview, then suspends it; WebView2 lowers its memory target with it. When it
    /// refuses, the memory target is lowered on its own.
    fn suspend(controller: &ICoreWebView2Controller, slot: Arc<Slot>) -> windows_core::Result<()> {
        unsafe {
            controller.SetIsVisible(false)?;
            let webview = controller.CoreWebView2()?;
            let fallback = webview.clone();
            let resumes = slot.resumes.load(Ordering::SeqCst);
            let later = Arc::clone(&slot);
            let done = TrySuspendCompletedHandler::create(Box::new(move |result, suspended| {
                log::debug!("webview suspend: {result:?}, suspended={}", suspended);
                // A resume since then cancelled this suspend: the window is shown, leave its memory target be.
                let current = later.suspended.load(Ordering::SeqCst) && later.resumes.load(Ordering::SeqCst) == resumes;
                if current && (result.is_err() || !suspended) {
                    match set_memory_level(&fallback, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW) {
                        Ok(()) => later.memory_lowered.store(true, Ordering::SeqCst),
                        Err(e) => log::warn!("could not lower the webview's memory use: {e}"),
                    }
                }
                Ok(())
            }));
            if let Err(e) = webview.cast::<ICoreWebView2_3>()?.TrySuspend(&done) {
                log::debug!("webview suspend not started: {e}");
                set_memory_level(&webview, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW)?;
                slot.memory_lowered.store(true, Ordering::SeqCst);
            }
        }
        Ok(())
    }

    /// Shows the webview again whatever the earlier steps did: a hidden controller is a black window.
    fn resume(controller: &ICoreWebView2Controller, slot: &Slot) -> windows_core::Result<()> {
        slot.resumes.fetch_add(1, Ordering::SeqCst);
        unsafe {
            match controller.CoreWebView2() {
                Ok(webview) => {
                    // Not suspended (the fallback ran, or suspending never took): nothing to resume.
                    if let Ok(w) = webview.cast::<ICoreWebView2_3>() {
                        if let Err(e) = w.Resume() {
                            log::debug!("webview resume: {e}");
                        }
                    }
                    if slot.memory_lowered.swap(false, Ordering::SeqCst) {
                        if let Err(e) = set_memory_level(&webview, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL) {
                            log::warn!("could not restore the webview's memory use: {e}");
                        }
                    }
                }
                Err(e) => log::warn!("webview resume: {e}"),
            }
            controller.SetIsVisible(true)
        }
    }

    /// Runs on the UI thread, where WebView2 wants its calls, and where the state is read and changed.
    pub fn apply(window: &WebviewWindow, suspending: bool, shows: u64) {
        let label = window.label().to_owned();
        let slot = slot(&label);
        let target = window.clone();
        let sent = window.with_webview(move |webview| {
            // Shown again (or about to be) since the suspend was asked for: leave it running.
            if suspending
                && (stale(&slot, shows) || !wants_suspend(target.is_minimized().unwrap_or(false), target.is_visible().unwrap_or(true)))
            {
                return;
            }
            if !flip(&slot.suspended, suspending) {
                return;
            }
            log::debug!("{} the {label} webview", if suspending { "suspending" } else { "resuming" });
            let controller = webview.controller();
            let result = if suspending { suspend(&controller, Arc::clone(&slot)) } else { resume(&controller, &slot) };
            if let Err(e) = result {
                log::warn!("could not {} the {label} webview: {e}", if suspending { "suspend" } else { "resume" });
            }
        });
        if let Err(e) = sent {
            log::warn!("could not reach the webview: {e}");
        }
    }

    /// The runtime-updated handler is registered once per run, whichever window asks first.
    static RUNTIME_WATCHED: AtomicBool = AtomicBool::new(false);

    /// Lowers the memory target while the window is unfocused and restores it on focus. A suspended
    /// webview is left alone: suspending (or its fallback) owns the target then.
    pub fn set_unfocused(window: &WebviewWindow, unfocused: bool) {
        let slot = slot(window.label());
        let sent = window.with_webview(move |webview| {
            if slot.suspended.load(Ordering::SeqCst) {
                return;
            }
            let level = if unfocused {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
            } else if slot.memory_lowered.load(Ordering::SeqCst) {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
            } else {
                return;
            };
            let set = unsafe { webview.controller().CoreWebView2() }.and_then(|w| set_memory_level(&w, level));
            match set {
                Ok(()) => slot.memory_lowered.store(unfocused, Ordering::SeqCst),
                Err(e) => log::warn!("could not change the webview's memory use: {e}"),
            }
        });
        if let Err(e) = sent {
            log::warn!("could not reach the webview: {e}");
        }
    }

    /// The last recovery after a failure, so a page that keeps crashing doesn't reload or rebuild in a loop.
    static LAST_RECOVERY: std::sync::Mutex<Option<std::time::Instant>> = std::sync::Mutex::new(None);

    /// Reloads a page whose renderer crashed or hung, and rebuilds the window when the browser
    /// process exited (at most once a minute); other process failures are only logged.
    fn recover(webview: &ICoreWebView2, kind: COREWEBVIEW2_PROCESS_FAILED_KIND, app: &AppHandle) {
        let renderer = kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED
            || kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE;
        let browser_exited = kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED;
        let action = {
            let mut last = crate::state::lock(&LAST_RECOVERY);
            let action = super::recovery(renderer, browser_exited, last.map(|t| t.elapsed()));
            if action != Recovery::Log {
                *last = Some(std::time::Instant::now());
            }
            action
        };
        match action {
            Recovery::Reload => {
                log::warn!("webview renderer failed (kind {}); reloading", kind.0);
                if let Err(e) = unsafe { webview.Reload() } {
                    log::warn!("could not reload the webview: {e}");
                }
            }
            Recovery::Rebuild => {
                log::warn!("webview browser process exited (kind {}); rebuilding the studio window", kind.0);
                // Off this callback: destroying the window from inside its own webview's event is not safe.
                let app = app.clone();
                std::thread::spawn(move || crate::windows::rebuild_main(&app));
            }
            Recovery::Log => log::warn!("webview process failed (kind {})", kind.0),
        }
    }

    fn watch_failures(webview: &ICoreWebView2, app: AppHandle) -> windows_core::Result<()> {
        let handler = ProcessFailedEventHandler::create(Box::new(move |sender, args| {
            if let (Some(sender), Some(args)) = (sender, args) {
                let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
                unsafe { args.ProcessFailedKind(&mut kind)? };
                recover(&sender, kind, &app);
            }
            Ok(())
        }));
        let mut token = 0;
        unsafe { webview.add_ProcessFailed(&handler, &mut token) }
    }

    fn watch_runtime(webview: &ICoreWebView2, window: WebviewWindow) -> windows_core::Result<()> {
        let environment = unsafe { webview.cast::<ICoreWebView2_2>()?.Environment()? };
        let handler = NewBrowserVersionAvailableEventHandler::create(Box::new(move |env, _| {
            let mut raw = windows_core::PWSTR::null();
            let version = match env {
                Some(env) if unsafe { env.BrowserVersionString(&mut raw) }.is_ok() => take_pwstr(raw),
                _ => String::new(),
            };
            log::info!("a newer WebView2 runtime is installed ({version:?})");
            let payload = serde_json::json!({ "version": version });
            let _ = window.emit_to(window.label(), RUNTIME_UPDATED_EVENT, payload);
            Ok(())
        }));
        let mut token = 0;
        unsafe { environment.add_NewBrowserVersionAvailable(&handler, &mut token) }
    }

    /// Registers the renderer-crash reload on this window's webview, and (once per run) the notice
    /// that a newer WebView2 runtime is installed.
    pub fn watch(window: &WebviewWindow) {
        let target = window.clone();
        let sent = window.with_webview(move |webview| {
            let Ok(core) = (unsafe { webview.controller().CoreWebView2() }) else {
                return;
            };
            if let Err(e) = watch_failures(&core, target.app_handle().clone()) {
                log::warn!("could not watch the webview for crashes: {e}");
            }
            if !RUNTIME_WATCHED.swap(true, Ordering::SeqCst) {
                if let Err(e) = watch_runtime(&core, target) {
                    RUNTIME_WATCHED.store(false, Ordering::SeqCst);
                    log::warn!("could not watch for a WebView2 runtime update: {e}");
                }
            }
        });
        if let Err(e) = sent {
            log::warn!("could not reach the webview: {e}");
        }
    }

    pub fn open_task_manager(window: &WebviewWindow) -> Result<(), String> {
        window
            .with_webview(|webview| {
                let opened = unsafe {
                    webview.controller().CoreWebView2().and_then(|w| w.cast::<ICoreWebView2_6>()).and_then(|w| w.OpenTaskManagerWindow())
                };
                if let Err(e) = opened {
                    log::warn!("could not open the WebView2 task manager: {e}");
                }
            })
            .map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_window_nobody_sees_is_suspended() {
        assert!(!wants_suspend(false, true));
        assert!(wants_suspend(true, true));
        assert!(wants_suspend(false, false));
        assert!(wants_suspend(true, false));
    }

    #[test]
    fn a_suspend_asked_before_a_show_is_stale() {
        let slot = slot("test-stale");
        let asked = slot.shows.load(Ordering::SeqCst);
        assert!(!stale(&slot, asked));
        slot.shows.fetch_add(1, Ordering::SeqCst);
        assert!(stale(&slot, asked));
    }

    #[test]
    fn each_window_suspends_apart() {
        flip(&slot("test-studio").suspended, true);
        assert!(is_suspended("test-studio"));
        assert!(!is_suspended("test-qa"));
        flip(&slot("test-qa").suspended, true);
        forget("test-studio");
        assert!(!is_suspended("test-studio"));
        assert!(is_suspended("test-qa"));
    }

    #[test]
    fn a_failed_process_reloads_or_rebuilds_at_most_once_a_minute() {
        let sec = std::time::Duration::from_secs(1);
        assert_eq!(recovery(true, false, None), Recovery::Reload);
        assert_eq!(recovery(false, true, None), Recovery::Rebuild);
        assert_eq!(recovery(false, false, None), Recovery::Log);
        assert_eq!(recovery(false, true, Some(59 * sec)), Recovery::Log);
        assert_eq!(recovery(true, false, Some(59 * sec)), Recovery::Log);
        assert_eq!(recovery(false, true, Some(60 * sec)), Recovery::Rebuild);
    }

    #[test]
    fn a_state_change_is_reported_once() {
        let flag = AtomicBool::new(false);
        assert!(!flip(&flag, false));
        assert!(flip(&flag, true));
        assert!(!flip(&flag, true));
        assert!(flip(&flag, false));
    }
}

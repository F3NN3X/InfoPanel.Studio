// Starting, watching and stopping the server: the startup probe, the health wait, crash
// restarts, and what the window and tray show for each outcome.

use crate::probe::{self, Probe};
use crate::server_log::{self, allow_restart};
use crate::settings::{self, Settings, MIN_PORT};
use crate::state::{self, lock, now_ms, AppState, ErrorCode, Phase, RunningConfig, Status};
use crate::{agents, native, qa_window, tray, windows};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

const HEALTH_POLL: Duration = Duration::from_millis(250);
const HEALTH_DEADLINE: Duration = Duration::from_secs(10);
pub const STATUS_EVENT: &str = "server-status";

/// The permissions the studio page gets on its origin: what the studio itself calls.
const STUDIO_PERMISSIONS: &[&str] = &[
    "allow-open-help",
    "allow-kiosk-window",
    "allow-save-text-file",
    "allow-save-binary-file",
    "allow-open-text-file",
    // The Marketplace's Test a local package: a folder's path, which the server loads in place (packages.rs).
    "allow-pick-package-folder",
    "allow-log-frontend",
    "allow-report-metrics",
    "allow-get-debug",
    "allow-flush-done",
    // The status bar's reads: Server, Update and "Restart server to apply".
    "allow-get-settings",
    "allow-server-status",
    "allow-update-state",
    // The rail's Settings, Ctrl+, and the links to a Settings page.
    "allow-open-settings",
    // The first-run setup's reads: InfoPanel's and Rust Panel's checks, the port's owner and the kiosk's network address. Ending its
    // session only takes rights away.
    "allow-infopanel-local",
    "allow-rust-panel-local",
    "allow-port-owner",
    "allow-list-local-addresses",
    "allow-setup-end",
    // The kiosk's page area, so the agent prompt window sits centred on it (agent_prompt.rs); never an answer.
    "allow-agent-prompt-room",
    // Screens' display cards show each touch panel's state: reads only. Setting up, pairing and the driver stay in Settings.
    "allow-touch-view",
    "allow-touch-screens",
    "core:event:allow-listen",
    "core:event:allow-unlisten",
    // The studio's top bar is the window's title bar (the window has no native frame).
    "core:window:allow-minimize",
    "core:window:allow-toggle-maximize",
    "core:window:allow-internal-toggle-maximize",
    "core:window:allow-close",
    "core:window:allow-start-dragging",
    "core:window:allow-is-maximized",
];

/// What the studio gets on top only once the shell opens a setup session (`AppState::setup`): starting and restarting
/// InfoPanel and the setup's Finish switches. Tauri can't take a capability back, so each command also refuses
/// outside a session (`commands::setup_gate`).
const SETUP_PERMISSIONS: &[&str] = &["allow-infopanel-start", "allow-infopanel-restart", "allow-setup-options"];

/// The permissions the Settings window gets on the studio's origin (PLAN decision 21): exactly what its
/// pages call (src/settings/ipc.ts), the Back up first save, the jump back to the studio, and its title bar.
/// Widget QA's window (qa_window.rs): it captures its own frames, and nothing else.
const QA_PERMISSIONS: &[&str] = &["allow-qa-capture"];

const SETTINGS_PERMISSIONS: &[&str] = &[
    "allow-get-settings",
    "allow-settings-recovery",
    "allow-reset-settings",
    "allow-set-setting",
    "allow-set-zoom",
    "allow-server-status",
    "allow-start-server",
    "allow-stop-server",
    "allow-restart-server",
    "allow-server-stats",
    "allow-foreign-server-info",
    "allow-use-foreign-server",
    "allow-list-local-addresses",
    "allow-set-agents",
    "allow-agents-status",
    "allow-repair-agents",
    "allow-open-agent-backups",
    "allow-update-state",
    "allow-check-for-update",
    "allow-download-update",
    "allow-cancel-update",
    "allow-install-update",
    "allow-get-diagnostics",
    "allow-open-logs-folder",
    "allow-open-devtools",
    "allow-open-webview-task-manager",
    "allow-read-log",
    "allow-reveal-path",
    "allow-app-info",
    "allow-changelog",
    "allow-open-external",
    "allow-default-browser-kind",
    "allow-open-help",
    // ipc.ts is shared with Help, which opens Settings at a page; here it can only reopen this window.
    "allow-open-settings",
    "allow-save-text-file",
    "allow-show-studio",
    // General › Run setup opens a setup session in the studio.
    "allow-run-setup",
    "allow-setup-state",
    // Touch (experimental).
    "allow-touch-view",
    "allow-touch-set",
    "allow-touch-screens",
    "allow-touch-uninstall-driver",
    "allow-touch-setup",
    "allow-touch-pair",
    "allow-touch-calibrate",
    "allow-touch-identify",
    "allow-touch-cancel",
    // Widget publishers: the only place a publisher key is trusted or removed (never the studio, an import or an install prompt).
    "allow-widget-keys",
    "allow-trust-widget-key",
    "allow-remove-widget-key",
    "allow-restore-widget-key",
    "allow-set-widget-key-pack-scripts",
    // Coding agents › Answers from the panel: the log only; answers are given in the prompt window alone.
    "allow-agent-answers-log",
    "core:event:allow-listen",
    "core:event:allow-unlisten",
    "core:window:allow-minimize",
    "core:window:allow-toggle-maximize",
    "core:window:allow-internal-toggle-maximize",
    "core:window:allow-close",
    "core:window:allow-start-dragging",
    "core:window:allow-is-maximized",
];

/// The address a status shows: the running server's, or the saved settings' until one runs.
pub fn status_address(running: Option<&RunningConfig>, s: &Settings) -> (&'static str, u16) {
    match running {
        Some(rc) => (rc.listen.host(), rc.port),
        None => (s.host(), s.port),
    }
}

/// Clears what only a running or failed server has.
fn clear_run(status: &mut Status) {
    status.owned = false;
    status.pid = None;
    status.started_at = None;
    status.running_config = None;
    status.message = None;
    status.foreign_version = None;
    status.error_code = None;
    status.failed_at = None;
    status.suggested_port = None;
}

/// Updates the status and tells the pages and tray.
fn set_status(app: &AppHandle, generation: u64, f: impl FnOnce(&mut Status)) -> bool {
    let st = app.state::<AppState>();
    let s = st.settings();
    let status = {
        let mut server = lock(&st.server);
        if server.generation != generation {
            return false;
        }
        let status = &mut server.status;
        status.debug = st.debug();
        f(status);
        let (host, port) = status_address(status.running_config.as_ref(), &s);
        let origin = settings::origin(host, port);
        status.host = host.into();
        status.port = port;
        status.studio_url = state::studio_url(&origin);
        status.kiosk_url = state::kiosk_url(&origin);
        status.origin = origin;
        status.clone()
    };
    log::debug!("status: {:?} {:?}", status.state, status.message);
    let _ = app.emit(STATUS_EVENT, &status);
    tray::update(app, &status);
    if shows_start_page(status.state) {
        windows::load_start_page(app);
    }
    if !matches!(status.state, Phase::Starting | Phase::Running | Phase::Stopped | Phase::Restarting)
        && st.show_on_problem.swap(false, Ordering::SeqCst)
    {
        windows::show_main(app);
    }
    true
}

/// The states that take the main window to start.html (running loads the studio again, in
/// `on_running`). Starting does not: after a crash the studio stays loaded, keeps its unsaved
/// edits and reconnects when the server is back.
pub fn shows_start_page(state: Phase) -> bool {
    matches!(state, Phase::Stopped | Phase::Failed | Phase::PortInUse | Phase::ForeignDashboard | Phase::Restarting)
}

fn current_generation(app: &AppHandle) -> u64 {
    lock(&app.state::<AppState>().server).generation
}

fn next_generation(app: &AppHandle) -> u64 {
    let st = app.state::<AppState>();
    let mut server = lock(&st.server);
    server.generation += 1;
    server.generation
}

/// Stops the server if the app started it.
pub fn stop_owned(app: &AppHandle) {
    let st = app.state::<AppState>();
    let native = {
        let mut server = lock(&st.server);
        server.generation += 1;
        server.status.owned = false;
        server.status.pid = None;
        server.native.take()
    };
    if let Some(server) = native {
        log::info!("stopping the in-app server");
        let _ = server.stop();
    }
}

/// The process that holds the server's memory: the app's own for the in-app server.
pub fn server_pid(status: &Status) -> Option<u32> {
    if status.owned {
        Some(std::process::id())
    } else {
        status.pid
    }
}

/// Whether `pid` (the port's listener) is the app's own server, which runs inside the app.
fn is_own_server(pid: u32) -> bool {
    pid == std::process::id()
}

/// Shows "stopped" without spawning anything: a launch with `startServer` off, or after a stop.
pub fn show_stopped(app: &AppHandle) {
    set_status(app, current_generation(app), |status| {
        clear_run(status);
        status.state = Phase::Stopped;
    });
}

/// Probes the port and starts the server, on a background thread.
pub fn start(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || run_start(&app));
}

/// Starts the server unless one is up (the app's or another) or on its way; returns the state the start
/// settles in. Blocks for up to the health deadline.
pub fn start_blocking(app: &AppHandle) -> Status {
    let st = app.state::<AppState>();
    let status = st.status();
    // Running includes a server the app did not start: starting would take its port over.
    let busy = matches!(status.state, Phase::Starting | Phase::Restarting | Phase::Running);
    if busy {
        return status;
    }
    stop_owned(app);
    lock(&st.server).restarts.clear();
    run_start(app);
    st.status()
}

/// Stops the app's own server (a server the app did not start is left running) and shows
/// "stopped".
pub fn stop(app: &AppHandle) -> Result<Status, String> {
    let status = app.state::<AppState>().status();
    if status.state == Phase::Running && !status.owned {
        return Err(FOREIGN_STOP.into());
    }
    windows::flush_studio(app);
    stop_owned(app);
    show_stopped(app);
    Ok(app.state::<AppState>().status())
}

pub const FOREIGN_STOP: &str = "This server was not started by Sidegrid, so the app can't stop it. Close the program that runs it.";

/// Shows "restarting", stops the server, then starts it with the saved settings. Blocks.
pub fn restart_blocking(app: &AppHandle) -> Status {
    let st = app.state::<AppState>();
    windows::flush_studio(app);
    set_status(app, current_generation(app), |status| {
        clear_run(status);
        status.state = Phase::Restarting;
    });
    stop_owned(app);
    lock(&st.server).restarts.clear();
    run_start(app);
    st.status()
}

pub fn restart(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        restart_blocking(&app);
    });
}

/// The first port from `from` (at least 1024) up to 65535 that `free` accepts.
pub fn first_free(from: u16, free: impl Fn(u16) -> bool) -> Option<u16> {
    (from.max(MIN_PORT)..=u16::MAX).find(|p| free(*p))
}

/// The first port from `from` that is free on `host`.
pub fn find_free_port(host: &str, from: u16) -> Option<u16> {
    first_free(from, |p| probe::is_port_free(host, p))
}

/// The port the error callout offers instead of the one in use.
fn suggest_port(s: &Settings) -> Option<u16> {
    s.port.checked_add(1).and_then(|p| find_free_port(s.host(), p))
}

/// The error code and message for a server that exited before it answered; `code` is the bind
/// failure its output reported.
pub fn start_failure(code: Option<ErrorCode>, port: u16, exit: &str) -> (ErrorCode, String) {
    match code {
        Some(ErrorCode::AddrInUse) => (ErrorCode::AddrInUse, format!("Port {port} is already in use by another app.")),
        Some(ErrorCode::Access) => (ErrorCode::Access, format!("Windows blocked port {port} ({exit}).")),
        _ => (ErrorCode::Other, format!("The server stopped while starting ({exit}).")),
    }
}

fn run_start(app: &AppHandle) {
    let st = app.state::<AppState>();
    let s = st.settings();
    let generation = next_generation(app);
    set_status(app, generation, |status| {
        clear_run(status);
        status.state = Phase::Starting;
    });
    let host = settings::connect_host(s.host());
    let found = probe::probe(&host, s.port, probe::PROBE_TIMEOUT);
    log::debug!("probe {host}:{} -> {found:?}", s.port);
    match found {
        Probe::Free => spawn_and_wait(app, generation),
        Probe::Dashboard { version } => {
            set_status(app, generation, |status| {
                status.state = Phase::ForeignDashboard;
                status.foreign_version = version;
                status.message = Some(format!("Another Sidegrid server is running on port {}.", s.port));
            });
        }
        Probe::Other { detail } => {
            let suggested = suggest_port(&s);
            set_status(app, generation, |status| {
                status.state = Phase::PortInUse;
                status.message = Some(format!("Port {} is used by another program ({detail}).", s.port));
                status.error_code = Some(ErrorCode::AddrInUse);
                status.failed_at = Some(now_ms());
                status.suggested_port = suggested;
            });
        }
    }
}

fn fail(app: &AppHandle, generation: u64, code: ErrorCode, message: String) {
    log::warn!("server: {message}");
    let suggested = if code == ErrorCode::AddrInUse { suggest_port(&app.state::<AppState>().settings()) } else { None };
    set_status(app, generation, |status| {
        clear_run(status);
        status.state = Phase::Failed;
        status.message = Some(message);
        status.error_code = Some(code);
        status.failed_at = Some(now_ms());
        status.suggested_port = suggested;
    });
}

/// Starts sidegrid-server in the app; false when the bind failed (the status says why, with its error codes) or the
/// start was superseded. Its start and bind failure go to server.log.
fn start_native(app: &AppHandle, generation: u64, s: &Settings, debug: bool) -> bool {
    let st = app.state::<AppState>();
    let cfg = native::server_config(s, &st.paths, debug, &st.version);
    let write = |line: &str| {
        if let Ok(mut l) = st.server_log.lock() {
            let _ = l.write_line(line);
        }
    };
    write(&format!("[{}] --- starting the in-app server on {}:{} ---", server_log::timestamp(), s.host(), s.port));
    let qa_host = qa_window::supported().then(|| Arc::new(qa_window::Host(app.clone())) as Arc<dyn sidegrid_server::qa_channel::QaHost>);
    let server = match native::start(cfg.clone(), None, qa_host) {
        Err(e) => {
            write(&e.to_string());
            let (code, message) = start_failure(native::error_code(&e), s.port, &e.to_string());
            fail(app, generation, code, message);
            return false;
        }
        Ok(server) => server,
    };
    write(&native::start_line(&cfg, server.port));
    let mut guard = lock(&st.server);
    if guard.generation != generation {
        drop(guard);
        let _ = server.stop();
        return false;
    }
    crate::agent_prompt::watch(app, &server.approvals);
    guard.native = Some(server);
    log::info!("in-app server started on {}:{}", s.host(), s.port);
    true
}

fn spawn_and_wait(app: &AppHandle, generation: u64) {
    let st = app.state::<AppState>();
    let s = st.settings();
    let debug = st.debug();
    if !start_native(app, generation, &s, debug) {
        return;
    }
    let monitor = app.clone();
    std::thread::spawn(move || watch(&monitor, generation));

    let host = settings::connect_host(s.host());
    let deadline = Instant::now() + HEALTH_DEADLINE;
    while Instant::now() < deadline {
        {
            let server = lock(&st.server);
            if server.generation != generation || server.status.state != Phase::Starting {
                return;
            }
        }
        if let Probe::Dashboard { .. } = probe::probe(&host, s.port, probe::PROBE_TIMEOUT) {
            if set_status(app, generation, |status| {
                status.state = Phase::Running;
                status.owned = true;
                status.message = None;
                status.started_at = Some(now_ms());
                status.running_config = Some(RunningConfig {
                    listen: s.listen,
                    port: s.port,
                    debug,
                    allowed_hosts: s.allowed_hosts.clone(),
                    allow_remote_edit: s.allow_remote_edit,
                    action_runner: s.action_runner,
                    obs_stream_control: s.obs_stream_control,
                    agent_approvals: s.agent_approvals.clone(),
                });
            }) {
                on_running(app);
            }
            return;
        }
        std::thread::sleep(HEALTH_POLL);
    }
    let native = {
        let mut server = lock(&st.server);
        if server.generation != generation {
            return;
        }
        server.native.take()
    };
    if let Some(server) = native {
        let _ = server.stop();
    }
    fail(app, generation, ErrorCode::Other, format!("The server did not answer within {} seconds.", HEALTH_DEADLINE.as_secs()));
}

/// What happens after the running server exits on its own.
#[derive(Debug, PartialEq, Eq)]
pub enum AfterCrash {
    Restart,
    /// Restarting after a crash is off.
    Off,
    /// The budget of 3 a minute is used up.
    Exhausted,
}

pub fn after_crash(auto_restart: bool, budget_left: bool) -> AfterCrash {
    match (auto_restart, budget_left) {
        (false, _) => AfterCrash::Off,
        (true, true) => AfterCrash::Restart,
        (true, false) => AfterCrash::Exhausted,
    }
}

/// Watches the in-app server of `generation`; restarts it after a crash while
/// the budget lasts.
fn watch(app: &AppHandle, generation: u64) {
    let st = app.state::<AppState>();
    loop {
        std::thread::sleep(HEALTH_POLL);
        let (exit, was_running) = {
            let mut server = lock(&st.server);
            if server.generation != generation {
                return;
            }
            let Some(native) = server.native.as_ref() else {
                return;
            };
            if !native.ended() {
                continue;
            }
            server.native = None;
            ("the in-app server ended".to_string(), server.status.state == Phase::Running)
        };
        if st.is_quitting() {
            return;
        }
        let s = st.settings();
        if !was_running {
            let (code, message) = start_failure(None, s.port, &exit);
            return fail(app, generation, code, message);
        }
        let budget_left = s.auto_restart && allow_restart(&mut lock(&st.server).restarts, Instant::now());
        match after_crash(s.auto_restart, budget_left) {
            AfterCrash::Restart => {
                if lock(&st.server).generation != generation {
                    return;
                }
                log::warn!("server crashed ({exit}); restarting");
                run_start(app);
            }
            AfterCrash::Off => {
                fail(app, generation, ErrorCode::Other, format!("The server crashed ({exit}); restarting after a crash is off."))
            }
            AfterCrash::Exhausted => fail(
                app,
                generation,
                ErrorCode::Other,
                format!("The server crashed {} times within a minute ({exit}).", server_log::MAX_RESTARTS + 1),
            ),
        }
        return;
    }
}

/// Uses a dashboard server the app did not start, until the next restart. Re-checks the listener
/// first: only a sidegrid-server owned by the current user is adopted.
pub fn use_foreign(app: &AppHandle) -> Result<(), String> {
    let st = app.state::<AppState>();
    let port = st.settings().port;
    let pid = probe::listener_pid(port).ok_or_else(|| format!("Could not find the process that holds port {port}."))?;
    let info = probe::process_info(pid).ok_or_else(|| format!("Process {pid} has gone."))?;
    if is_own_server(pid) {
        return Err("That is the app's own server.".into());
    }
    if !probe::may_adopt(&info) {
        let why = if probe::is_sidegrid_server(&info) { "running as another user" } else { "which is not a sidegrid-server" };
        return Err(format!("Port {port} is held by {} (PID {pid}), {why}; it was not used.", info.name));
    }
    let generation = lock(&st.server).generation;
    let s = st.settings();
    let debug = st.debug();
    if set_status(app, generation, |status| {
        clear_run(status);
        status.state = Phase::Running;
        status.message = Some("Using a server the app did not start.".into());
        status.started_at = Some(now_ms());
        status.running_config = Some(RunningConfig {
            listen: s.listen,
            port: s.port,
            debug,
            allowed_hosts: s.allowed_hosts.clone(),
            allow_remote_edit: s.allow_remote_edit,
            action_runner: s.action_runner,
            obs_stream_control: s.obs_stream_control,
            agent_approvals: s.agent_approvals.clone(),
        });
    }) {
        on_running(app);
    }
    Ok(())
}

/// The server answers: allow the studio's and the settings window's IPC on its origin, load the studio
/// (and an open settings window), refresh the agent hooks.
fn on_running(app: &AppHandle) {
    let st = app.state::<AppState>();
    let s = st.settings();
    // The status' origin follows the running config, not settings saved since the start.
    let origin = st.status().origin;
    if let Ok(mut o) = st.origin.write() {
        o.clone_from(&origin);
    }
    add_studio_capability(app, &origin);
    add_setup_capability(app, &origin);
    windows::load_studio(app, &state::studio_url(&origin));
    windows::settings_follow_server(app, &origin);
    if agents::needs_reinstall(&s, &st.version, &agents::agent_path(&st.paths)) {
        let app = app.clone();
        std::thread::spawn(move || refresh_agents(&app));
    }
}

/// Opens a setup session: the studio may start and restart InfoPanel and set the setup's switches until it ends.
pub fn open_setup(app: &AppHandle) {
    let st = app.state::<AppState>();
    st.setup.store(true, Ordering::SeqCst);
    let origin = st.status().origin;
    add_setup_capability(app, &origin);
}

/// The setup permissions for the studio on `origin`, while a session is open (once per origin).
fn add_setup_capability(app: &AppHandle, origin: &str) {
    let st = app.state::<AppState>();
    if !st.setup.load(Ordering::SeqCst) {
        return;
    }
    let id = format!("setup-{}", origin.replace(|c: char| !c.is_ascii_alphanumeric(), "-"));
    if !lock(&st.capabilities).insert(id.clone()) {
        return;
    }
    let mut cap = tauri::ipc::CapabilityBuilder::new(id).remote(format!("{origin}/*")).window(windows::MAIN);
    for p in SETUP_PERMISSIONS {
        cap = cap.permission(*p);
    }
    if let Err(e) = app.add_capability(cap) {
        log::error!("could not add the setup capability for {origin}: {e}");
    }
}

/// Grants the studio window, the settings window and Widget QA's window their permissions on the server's origin, once
/// per origin. Tauri can't remove a runtime capability, so after a port change the old origin keeps
/// its grant; no window can use it, since the navigation guard only lets them load the current origin.
fn add_studio_capability(app: &AppHandle, origin: &str) {
    let st = app.state::<AppState>();
    let slug = origin.replace(|c: char| !c.is_ascii_alphanumeric(), "-");
    for (prefix, window, permissions) in [
        ("studio", windows::MAIN, STUDIO_PERMISSIONS),
        ("settings", windows::SETTINGS, SETTINGS_PERMISSIONS),
        ("qa", qa_window::QA, QA_PERMISSIONS),
    ] {
        let id = format!("{prefix}-{slug}");
        if !lock(&st.capabilities).insert(id.clone()) {
            continue;
        }
        let mut cap = tauri::ipc::CapabilityBuilder::new(id).remote(format!("{origin}/*")).window(window);
        for p in permissions {
            cap = cap.permission(*p);
        }
        if let Err(e) = app.add_capability(cap) {
            log::error!("could not add the {prefix} capability for {origin}: {e}");
        }
    }
}

/// Rewrites the agent hooks for the current port, sidegrid-agent path and app version.
pub fn refresh_agents(app: &AppHandle) {
    let st = app.state::<AppState>();
    let s = st.settings();
    if !s.agents.enabled {
        return;
    }
    let result = match app.path().home_dir() {
        Ok(home) => agents::apply(&st.paths, &s, &home, true),
        Err(e) => agents::failed(true, e.to_string()),
    };
    if result.ok {
        let mut current = lock(&st.settings);
        current.agents.installed = Some(agents::install_record(&s, &st.version, &agents::agent_path(&st.paths)));
        let _ = st.save_settings(&current);
    } else {
        log::warn!("agents: refresh failed: {:?}", result.steps);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::Listen;

    fn assert_unique(permissions: &[&str]) {
        let mut seen = std::collections::HashSet::new();
        for p in permissions {
            assert!(seen.insert(*p), "{p} is listed twice");
        }
    }

    /// The commands src/settings/ipc.ts calls, as permissions.
    fn settings_page_commands() -> Vec<String> {
        let ipc = include_str!("../../src/settings/ipc.ts");
        ipc.split("invoke<")
            .skip(1)
            .filter_map(|call| call.split('"').nth(1))
            .map(|command| format!("allow-{}", command.replace('_', "-")))
            .collect()
    }

    #[test]
    fn the_studio_keeps_only_what_it_calls() {
        assert_unique(STUDIO_PERMISSIONS);
        // The studio opens the Settings window and reads the status bar's state; it changes nothing in the shell.
        for command in [
            "allow-open-settings",
            "allow-get-settings",
            "allow-server-status",
            "allow-update-state",
            "allow-flush-done",
            "allow-infopanel-local",
        ] {
            assert!(STUDIO_PERMISSIONS.contains(&command), "{command} is missing");
        }
        for command in [
            "allow-set-setting",
            "allow-stop-server",
            "allow-install-update",
            "allow-set-agents",
            "allow-read-log",
            "allow-reveal-path",
            "allow-show-studio",
        ] {
            assert!(!STUDIO_PERMISSIONS.contains(&command), "{command} is granted to the studio");
        }
        // A widget publisher key is trusted or removed in the Settings window only (Phase 6a), never from the studio.
        for command in [
            "allow-widget-keys",
            "allow-trust-widget-key",
            "allow-remove-widget-key",
            "allow-restore-widget-key",
            "allow-set-widget-key-pack-scripts",
        ] {
            assert!(!STUDIO_PERMISSIONS.contains(&command) && !SETUP_PERMISSIONS.contains(&command), "{command} is granted to the studio");
            assert!(SETTINGS_PERMISSIONS.contains(&command), "{command} is missing from the settings window");
        }
        // The studio reads touch state (Screens' display cards: without these every card read "Touch Off"); setting up,
        // pairing, calibrating and the driver stay in the Settings window.
        for command in ["allow-touch-view", "allow-touch-screens"] {
            assert!(STUDIO_PERMISSIONS.contains(&command), "{command} is missing from the studio");
        }
        for command in [
            "allow-touch-set",
            "allow-touch-uninstall-driver",
            "allow-touch-setup",
            "allow-touch-pair",
            "allow-touch-calibrate",
            "allow-touch-identify",
            "allow-touch-cancel",
        ] {
            assert!(!STUDIO_PERMISSIONS.contains(&command) && !SETUP_PERMISSIONS.contains(&command), "{command} is granted to the studio");
            assert!(SETTINGS_PERMISSIONS.contains(&command), "{command} is missing from the settings window");
        }
        // An agent's request is read and answered in the prompt window only (capabilities/agent-prompt.json), never on
        // the server's origin, where any page or code widget runs.
        for command in ["allow-agent-requests", "allow-agent-answer"] {
            for set in [STUDIO_PERMISSIONS, SETTINGS_PERMISSIONS, SETUP_PERMISSIONS] {
                assert!(!set.contains(&command), "{command} is granted on the server's origin");
            }
        }
        // Starting or restarting InfoPanel and writing settings come only with a setup session the shell opens.
        assert_unique(SETUP_PERMISSIONS);
        for command in ["allow-infopanel-start", "allow-infopanel-restart", "allow-setup-options", "allow-run-setup", "allow-setup-state"] {
            assert!(!STUDIO_PERMISSIONS.contains(&command), "{command} is granted to the studio for the whole session");
        }
    }

    #[test]
    fn the_settings_window_gets_what_its_pages_call() {
        assert_unique(SETTINGS_PERMISSIONS);
        let commands = settings_page_commands();
        assert!(commands.len() > 20, "ipc.ts was not read: {commands:?}");
        for command in &commands {
            assert!(SETTINGS_PERMISSIONS.contains(&command.as_str()), "{command} is missing");
        }
        for command in ["allow-save-text-file", "allow-show-studio", "core:window:allow-close"] {
            assert!(SETTINGS_PERMISSIONS.contains(&command), "{command} is missing");
        }
        // Nothing the studio window alone does: Kiosk view, its files, its health samples.
        for command in [
            "allow-kiosk-window",
            "allow-open-text-file",
            "allow-pick-package-folder",
            "allow-save-binary-file",
            "allow-report-metrics",
            "allow-flush-done",
        ] {
            assert!(!SETTINGS_PERMISSIONS.contains(&command), "{command} is granted to the settings window");
        }
    }

    #[test]
    fn port_search_starts_at_from_and_skips_taken_ports() {
        let taken = [3923, 3924];
        assert_eq!(first_free(3923, |p| !taken.contains(&p)), Some(3925));
        assert_eq!(first_free(3922, |p| !taken.contains(&p)), Some(3922));
        assert_eq!(first_free(80, |_| true), Some(MIN_PORT));
        assert_eq!(first_free(65535, |_| false), None);
        assert_eq!(first_free(65535, |_| true), Some(65535));
    }

    #[test]
    fn a_real_free_port_is_found() {
        // Hold a port so the search has to step past it.
        let held = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = held.local_addr().unwrap().port();
        let found = find_free_port("127.0.0.1", port).unwrap();
        assert!(found > port);
    }

    #[test]
    fn bind_failures_map_to_codes() {
        let (code, message) = start_failure(Some(ErrorCode::AddrInUse), 3922, "exit code: 1");
        assert_eq!(code, ErrorCode::AddrInUse);
        assert!(message.contains("3922"));
        assert_eq!(start_failure(Some(ErrorCode::Access), 80, "exit code: 1").0, ErrorCode::Access);
        let (code, message) = start_failure(None, 3922, "exit code: 7");
        assert_eq!(code, ErrorCode::Other);
        assert!(message.contains("exit code: 7"));
    }

    #[test]
    fn crash_restarts_follow_the_setting_and_budget() {
        assert_eq!(after_crash(true, true), AfterCrash::Restart);
        assert_eq!(after_crash(true, false), AfterCrash::Exhausted);
        assert_eq!(after_crash(false, true), AfterCrash::Off);
        assert_eq!(after_crash(false, false), AfterCrash::Off);
    }

    #[test]
    fn only_running_keeps_the_studio_page() {
        assert!(!shows_start_page(Phase::Running));
        // A crash restart goes through starting: the studio stays.
        assert!(!shows_start_page(Phase::Starting));
        for state in [Phase::Stopped, Phase::Restarting, Phase::Failed, Phase::PortInUse, Phase::ForeignDashboard] {
            assert!(shows_start_page(state), "{state:?}");
        }
    }

    #[test]
    fn the_address_is_the_running_one_until_it_stops() {
        let saved = Settings { port: 3950, listen: Listen::Lan, ..Settings::default() };
        assert_eq!(status_address(None, &saved), ("0.0.0.0", 3950));
        let running = RunningConfig {
            listen: Listen::Local,
            port: 3922,
            debug: false,
            allowed_hosts: Vec::new(),
            allow_remote_edit: false,
            action_runner: false,
            obs_stream_control: false,
            agent_approvals: Vec::new(),
        };
        assert_eq!(status_address(Some(&running), &saved), ("127.0.0.1", 3922));
    }
}

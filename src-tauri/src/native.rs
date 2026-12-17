// sidegrid-server inside the app: its config from the settings and paths, served on Tauri's runtime until a graceful stop.

use crate::paths::{self, Paths};
use crate::settings::Settings;
use crate::state::ErrorCode;
use sidegrid_server::qa_channel::QaHost;
use sidegrid_server::{env, request_guard, ServerConfig, StartError, Stopping};
use std::path::PathBuf;
use std::sync::mpsc::{self, RecvTimeoutError, TryRecvError};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::oneshot;

/// How long a stop waits for open requests before the server is dropped.
pub const STOP_TIMEOUT: Duration = Duration::from_secs(5);

/// The server's data folder: SIDEGRID_DATA_DIR as the app passes it, else sidegrid-server's default.
pub fn server_data_dir(paths: &Paths) -> PathBuf {
    paths.data_dir.as_ref().map_or_else(env::default_data_dir, |dir| env::resolve(&paths::display(dir)))
}

/// The settings as sidegrid-server's config, with the app's version for GET /api/health.
pub fn server_config(s: &Settings, paths: &Paths, debug: bool, version: &str) -> ServerConfig {
    ServerConfig {
        host: s.host().into(),
        port: s.port,
        allowed_hosts: request_guard::parse_allowed_hosts(Some(&s.allowed_hosts.join(","))),
        // Uploads, Library and canvas saves have their own gate; "editing" means all of them.
        allow_remote_edit: s.allow_remote_edit,
        allow_remote_upload: s.allow_remote_edit,
        action_runner: s.action_runner,
        obs_stream: s.obs_stream_control,
        agent_approvals: s.agent_approvals.clone(),
        agent_key_file: None,
        dist: env::resolve(&paths::display(&paths.dist_dir())),
        data_dir: server_data_dir(paths),
        infopanel_dir: env::infopanel_dir(),
        debug,
        version: version.into(),
    }
}

/// The `ErrorCode` of a bind failure; None for anything that is not the port.
pub fn error_code(e: &StartError) -> Option<ErrorCode> {
    match e {
        StartError::AddrInUse(_) => Some(ErrorCode::AddrInUse),
        StartError::Access(_) => Some(ErrorCode::Access),
        StartError::Other(_) => None,
    }
}

/// The line the server logs once it listens, for server.log.
pub fn start_line(cfg: &ServerConfig, port: u16) -> String {
    format!("Sidegrid on http://{}:{port} (config: {})", cfg.host, cfg.config_file().display())
}

/// A running sidegrid-server. Dropping it stops the server too, without waiting.
pub struct Native {
    pub port: u16,
    /// The agents' permission requests, read and answered by the prompt window (agent_prompt.rs).
    pub approvals: sidegrid_server::approvals::Approvals,
    stop: Option<oneshot::Sender<()>>,
    /// How far a stop has come, for the log when it passes its limit.
    stopping: Stopping,
    /// Sent when `serve` returns, with what it could not save; dropped unsent when the task panicked.
    done: mpsc::Receiver<Result<(), String>>,
    task: tauri::async_runtime::JoinHandle<()>,
}

/// Binds on Tauri's runtime and serves until `Native::stop`. Blocks until the port is taken or the bind failed, so
/// call it off the runtime's threads. `home` is where the agents' files are read (None: the user's home); `qa_host`, Widget QA's
/// window, which the server opens and wakes for Claude's calls (qa_window.rs; None: a call with no page open fails).
pub fn start(cfg: ServerConfig, home: Option<PathBuf>, qa_host: Option<Arc<dyn QaHost>>) -> Result<Native, StartError> {
    let (bound_tx, bound_rx) = mpsc::channel();
    let (done_tx, done) = mpsc::channel();
    let (stop, stopped) = oneshot::channel::<()>();
    let task = tauri::async_runtime::spawn(async move {
        let bound = match home {
            Some(home) => sidegrid_server::bind_with_home(cfg, home).await,
            None => sidegrid_server::bind(cfg).await,
        };
        let bound = match bound {
            Ok(bound) => bound,
            Err(e) => {
                let _ = bound_tx.send(Err(e));
                return;
            }
        };
        if let Some(host) = qa_host {
            bound.qa_channel().set_host(host);
        }
        let _ = bound_tx.send(Ok((bound.port(), bound.approvals(), bound.stopping())));
        let saved = bound
            .serve_until_stopped(async move {
                let _ = stopped.await;
            })
            .await;
        let _ = done_tx.send(saved);
    });
    let (port, approvals, stopping) = bound_rx.recv().map_err(|_| StartError::Other("the server task ended while starting".into()))??;
    Ok(Native { port, approvals, stop: Some(stop), stopping, done, task })
}

impl Native {
    /// The server ended without being asked to (it failed or panicked).
    pub fn ended(&self) -> bool {
        !matches!(self.done.try_recv(), Err(TryRecvError::Empty))
    }

    /// Stops gracefully: the event streams end, open requests finish and the alert history is written, for up to
    /// `STOP_TIMEOUT`; after that the server is dropped. Either way the port is free when this returns. Blocks. An error
    /// says what was not saved, or where a dropped server was (it is logged too).
    pub fn stop(self) -> Result<(), String> {
        self.stop_within(STOP_TIMEOUT)
    }

    fn stop_within(mut self, limit: Duration) -> Result<(), String> {
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
        let outcome = match self.done.recv_timeout(limit) {
            Ok(saved) => saved,
            Err(RecvTimeoutError::Timeout) => {
                let stages = self.stopping.to_string();
                self.task.abort();
                Err(format!("the server did not stop within {} s; dropping it ({stages})", limit.as_secs_f32()))
            }
            Err(RecvTimeoutError::Disconnected) => Err("the server task ended without stopping cleanly".into()),
        };
        if let Err(e) = &outcome {
            log::warn!("server stop: {e}");
        }
        outcome
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::Listen;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("sidegrid-native-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn paths(root: &std::path::Path) -> Paths {
        Paths {
            config_dir: root.join("config"),
            log_dir: root.join("logs"),
            resource_dir: root.join("resources"),
            data_dir: Some(root.join("data")),
        }
    }

    #[test]
    fn config_carries_the_settings() {
        let root = scratch("config");
        let s = Settings {
            listen: Listen::Lan,
            port: 3942,
            allowed_hosts: vec!["Panel.lan".into(), "kiosk".into()],
            allow_remote_edit: true,
            action_runner: true,
            agent_approvals: vec!["claude".into()],
            ..Settings::default()
        };
        let cfg = server_config(&s, &paths(&root), true, "9.9.9");
        assert_eq!(cfg.host, "0.0.0.0");
        assert_eq!(cfg.port, 3942);
        assert_eq!(cfg.allowed_hosts, request_guard::parse_allowed_hosts(Some("Panel.lan,kiosk")));
        assert!(cfg.allow_remote_edit && cfg.allow_remote_upload && cfg.debug);
        assert!(cfg.action_runner && !cfg.obs_stream);
        assert_eq!(cfg.agent_approvals, vec!["claude"]);
        assert_eq!(cfg.dist, root.join("resources").join("app").join("dist"));
        assert_eq!(cfg.data_dir, root.join("data"));
        assert_eq!(cfg.version, "9.9.9");
        let off = server_config(&Settings::default(), &paths(&root), false, "9.9.9");
        assert!(!off.allow_remote_edit && !off.allow_remote_upload && !off.debug);
        assert!(!off.action_runner && !off.obs_stream && off.agent_approvals.is_empty());
        assert_eq!(off.host, "127.0.0.1");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn bind_failures_map_to_codes() {
        assert_eq!(error_code(&StartError::AddrInUse("127.0.0.1:3922".into())), Some(ErrorCode::AddrInUse));
        assert_eq!(error_code(&StartError::Access("0.0.0.0:80".into())), Some(ErrorCode::Access));
        assert_eq!(error_code(&StartError::Other("x".into())), None);
    }

    fn health(port: u16) -> serde_json::Value {
        let r = crate::http::get("127.0.0.1", port, "/api/health", Duration::from_secs(2)).expect("health answers");
        assert_eq!(r.status, 200);
        serde_json::from_str(&r.body).unwrap()
    }

    /// The app's start, port-in-use, restart on a new port and stop, against a scratch data folder.
    #[test]
    fn starts_restarts_and_stops_in_process() {
        let root = scratch("run");
        let home = root.join("home");
        let held = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let taken = held.local_addr().unwrap().port();
        let s = Settings { port: taken, ..Settings::default() };
        let cfg = server_config(&s, &paths(&root), false, "9.9.9");
        let Err(e) = start(cfg, Some(home.clone()), None) else {
            panic!("bound a port in use");
        };
        assert_eq!(error_code(&e), Some(ErrorCode::AddrInUse));
        assert!(e.to_string().contains("listen EADDRINUSE"), "{e}");
        drop(held);

        let first = crate::control::find_free_port("127.0.0.1", 20000).unwrap();
        let cfg = server_config(&Settings { port: first, ..s.clone() }, &paths(&root), false, "9.9.9");
        assert_eq!(
            start_line(&cfg, first),
            format!("Sidegrid on http://127.0.0.1:{first} (config: {})", root.join("data").join("config.json").display())
        );
        let server = start(cfg, Some(home.clone()), None).expect("starts");
        assert_eq!(server.port, first);
        let body = health(first);
        assert_eq!(body["app"], crate::probe::DASHBOARD_APP);
        assert_eq!(body["version"], "9.9.9");
        assert!(!server.ended());

        // A restart with a new port, as a saved port change does.
        server.stop().expect("stops with everything saved");
        assert!(crate::probe::is_port_free("127.0.0.1", first), "port {first} still held");
        let second = crate::control::find_free_port("127.0.0.1", first + 1).unwrap();
        let cfg = server_config(&Settings { port: second, ..s }, &paths(&root), false, "9.9.9");
        let server = start(cfg, Some(home), None).expect("restarts");
        assert_eq!(health(second)["app"], crate::probe::DASHBOARD_APP);
        server.stop().expect("stops with everything saved");
        assert!(crate::probe::is_port_free("127.0.0.1", second));
        let _ = std::fs::remove_dir_all(&root);
    }

    /// A request whose body never comes holds the stop until its limit: the server is dropped, the error says it was the requests, the
    /// port is free, and the next server starts on it with what was saved.
    #[test]
    fn a_server_dropped_at_the_limit_says_where_it_was_and_frees_its_port() {
        use std::io::{Read, Write};
        let root = scratch("dropped");
        let port = crate::control::find_free_port("127.0.0.1", 21000).unwrap();
        let cfg = server_config(&Settings { port, ..Settings::default() }, &paths(&root), false, "9.9.9");
        let server = start(cfg.clone(), Some(root.join("home")), None).expect("starts");
        let head = |length: usize| {
            format!("POST /api/config HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nX-Dashboard-Config: 1\r\nConnection: close\r\nContent-Length: {length}\r\n\r\n")
        };
        let saved = r#"{"version":1,"profiles":[]}"#;
        let mut client = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
        client.write_all(format!("{}{saved}", head(saved.len())).as_bytes()).unwrap();
        let mut answer = String::new();
        client.read_to_string(&mut answer).unwrap();
        assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");

        let mut hung = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
        hung.write_all(head(100).as_bytes()).unwrap();
        // The server has the request once it answers one sent after it.
        health(port);
        let error = server.stop_within(Duration::from_millis(400)).unwrap_err();
        assert!(error.contains("open requests still running (began at 0 ms)"), "{error}");
        assert!(crate::probe::is_port_free("127.0.0.1", port), "port {port} still held");
        let server = start(cfg, Some(root.join("home")), None).expect("starts again while the old client still waits");
        assert_eq!(health(port)["app"], crate::probe::DASHBOARD_APP);
        assert_eq!(crate::http::get("127.0.0.1", port, "/api/config", Duration::from_secs(2)).unwrap().body, saved);
        server.stop().expect("stops with everything saved");
        drop(hung);
        let _ = std::fs::remove_dir_all(&root);
    }
}

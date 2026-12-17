// App settings (settings.json): defaults that match the plain server, validation, and loading
// that survives older or hand-edited files.

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;
use std::net::IpAddr;
use std::path::{Path, PathBuf};

/// Current settings file layout; bump with a migration in `load_from_str`.
pub const SETTINGS_VERSION: u32 = 4;

pub const DEFAULT_HOST: &str = "127.0.0.1";
pub const LAN_HOST: &str = "0.0.0.0";
pub const DEFAULT_PORT: u16 = 3922;
pub const MIN_PORT: u16 = 1024;
/// The app zoom steps, in percent.
pub const ZOOMS: &[u16] = &[80, 90, 100, 110, 125, 150, 175, 200];
pub const DEFAULT_ZOOM: u16 = 100;

/// Who can reach the server: this computer only (127.0.0.1) or the local network (0.0.0.0).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Listen {
    #[default]
    Local,
    Lan,
}

impl Listen {
    /// The address the server binds.
    pub fn host(self) -> &'static str {
        match self {
            Listen::Local => DEFAULT_HOST,
            Listen::Lan => LAN_HOST,
        }
    }

    /// The v1 `host` this replaces: loopback stays local, any other address is the network. A
    /// host that is no address at all (v1 reset those to 127.0.0.1) stays local.
    pub fn from_host(host: &str) -> Self {
        match host.parse::<IpAddr>() {
            Ok(ip) if !ip.is_loopback() => Listen::Lan,
            _ => Listen::Local,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Channel {
    #[default]
    Stable,
    Beta,
}

/// When the Studio page reloads itself to give back memory a long session holds.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StudioRefresh {
    /// After 30 minutes without focus.
    #[default]
    Idle,
    /// Once a day, from 04:00, while the window isn't focused.
    Daily,
    Off,
}

/// How long the hidden Studio window may sit in the tray before its page is closed.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReleaseHiddenStudio {
    After1m,
    #[default]
    After10m,
    After60m,
    Never,
}

/// Where the studio opens (`studio_target.rs`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OpenStudioIn {
    #[default]
    AppWindow,
    /// Microsoft Edge with `--app=<url>`: a window without browser chrome, on Chromium like the app.
    EdgeApp,
    DefaultBrowser,
}

/// The coding agents `agent_approvals` may name.
pub const AGENT_IDS: [&str; 2] = ["claude", "codex"];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub version: u32,
    pub listen: Listen,
    pub port: u16,
    #[serde(deserialize_with = "list_or_csv")]
    pub allowed_hosts: Vec<String>,
    /// Let other devices on the network change the studio's data; off keeps writes to this computer.
    pub allow_remote_edit: bool,
    /// Touch actions may run the commands approved in Settings > Actions (sidegrid-server's actions.rs); off by default.
    pub action_runner: bool,
    /// OBS's go live and stop as a touch action (owner Q3); off by default.
    pub obs_stream_control: bool,
    /// The coding agents whose permission requests the local kiosk may answer (sidegrid-server's approvals.rs); none by default.
    pub agent_approvals: Vec<String>,
    /// Restart the server after a crash (3 tries a minute).
    pub auto_restart: bool,
    pub start_at_login: bool,
    pub open_studio_on_launch: bool,
    /// Start the server when the app starts; off launches with it stopped.
    pub start_server: bool,
    pub close_to_tray: bool,
    /// Restore and save the studio window's size and position.
    pub remember_bounds: bool,
    /// App zoom in percent, one of `ZOOMS`.
    pub zoom: u16,
    /// Reload the Studio page now and then while the window isn't focused.
    pub studio_refresh: StudioRefresh,
    /// Close the hidden Studio's page after a while in the tray, to give back its memory.
    pub release_hidden_studio: ReleaseHiddenStudio,
    /// Slow the studio's canvas and pause its ambient effects a minute after the window loses focus.
    pub reduce_unfocused_animation: bool,
    /// Open the studio in the app's window, Edge in app mode or the default browser.
    pub open_studio_in: OpenStudioIn,
    /// Look for a new version shortly after the app starts.
    pub check_for_updates: bool,
    pub update_channel: Channel,
    /// Download an update as soon as a check finds it.
    pub auto_download: bool,
    pub agents: AgentSettings,
    /// Experimental touch: read the touch panels in touch.json over raw USB and send their touches to the kiosk.
    pub experimental_touch: bool,
    pub debug: bool,
    /// The one-time "closing stops the kiosk" warning was shown (close to tray off).
    pub close_warning_shown: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AgentSettings {
    pub enabled: bool,
    /// What the hooks were last written for; a mismatch triggers a re-install.
    pub installed: Option<AgentInstall>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AgentInstall {
    pub version: String,
    pub url: String,
    /// The sidegrid-agent the hooks run.
    pub agent: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            version: SETTINGS_VERSION,
            listen: Listen::Local,
            port: DEFAULT_PORT,
            allowed_hosts: Vec::new(),
            allow_remote_edit: false,
            action_runner: false,
            obs_stream_control: false,
            agent_approvals: Vec::new(),
            auto_restart: true,
            start_at_login: true,
            open_studio_on_launch: true,
            start_server: true,
            close_to_tray: true,
            remember_bounds: true,
            zoom: DEFAULT_ZOOM,
            studio_refresh: StudioRefresh::Idle,
            release_hidden_studio: ReleaseHiddenStudio::After10m,
            reduce_unfocused_animation: true,
            open_studio_in: OpenStudioIn::AppWindow,
            check_for_updates: true,
            update_channel: Channel::Stable,
            auto_download: false,
            agents: AgentSettings::default(),
            experimental_touch: false,
            debug: false,
            close_warning_shown: false,
        }
    }
}

impl Settings {
    /// The address the server binds for `listen`.
    pub fn host(&self) -> &'static str {
        self.listen.host()
    }
}

/// `allowedHosts` as a list, or as the comma-separated string `ALLOWED_HOSTS` uses.
fn list_or_csv<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<String>, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Raw {
        List(Vec<String>),
        Csv(String),
    }
    let raw = Option::<Raw>::deserialize(d)?;
    let items = match raw {
        Some(Raw::List(list)) => list,
        Some(Raw::Csv(s)) => s.split(',').map(str::to_owned).collect(),
        None => Vec::new(),
    };
    Ok(items.into_iter().map(|h| h.trim().to_owned()).filter(|h| !h.is_empty()).collect())
}

pub fn validate_port(port: u16) -> Result<(), String> {
    if port < MIN_PORT {
        return Err(format!("Use a number from {MIN_PORT} to 65535."));
    }
    Ok(())
}

pub fn validate_zoom(zoom: u16) -> Result<(), String> {
    if ZOOMS.contains(&zoom) {
        Ok(())
    } else {
        Err(format!("Zoom is one of {ZOOMS:?} percent."))
    }
}

/// A host name or address request-guard can match: letters, digits, `.`, `-`, `:`, `[`, `]`.
pub fn validate_allowed_host(name: &str) -> Result<(), String> {
    let ok = !name.is_empty()
        && name.len() <= 253
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '[' | ']'));
    if ok {
        Ok(())
    } else {
        Err(format!("\"{name}\" is not a host name."))
    }
}

/// `s` with `key` (a `Settings` field other than agents, version and closeWarningShown) set
/// to `value`, validated; the error is the text to show.
pub fn with_setting(s: &Settings, key: &str, value: Value) -> Result<Settings, String> {
    fn parse<T: serde::de::DeserializeOwned>(key: &str, value: Value) -> Result<T, String> {
        serde_json::from_value(value).map_err(|_| format!("\"{key}\" has the wrong type."))
    }
    let mut next = s.clone();
    match key {
        "listen" => next.listen = parse(key, value)?,
        "port" => {
            let port: u64 = parse(key, value)?;
            next.port = u16::try_from(port)
                .ok()
                .filter(|p| validate_port(*p).is_ok())
                .ok_or_else(|| format!("Use a number from {MIN_PORT} to 65535."))?;
        }
        "allowedHosts" => {
            let raw: Vec<String> = parse(key, value)?;
            let hosts: Vec<String> = raw.iter().map(|h| h.trim().to_owned()).filter(|h| !h.is_empty()).collect();
            if let Some(message) = hosts.iter().find_map(|h| validate_allowed_host(h).err()) {
                return Err(message);
            }
            next.allowed_hosts = hosts;
        }
        "allowRemoteEdit" => next.allow_remote_edit = parse(key, value)?,
        "actionRunner" => next.action_runner = parse(key, value)?,
        "obsStreamControl" => next.obs_stream_control = parse(key, value)?,
        "agentApprovals" => {
            let raw: Vec<String> = parse(key, value)?;
            let mut agents: Vec<String> = Vec::new();
            for a in raw {
                if !AGENT_IDS.contains(&a.as_str()) {
                    return Err(format!("\"{a}\" is not a coding agent."));
                }
                if !agents.contains(&a) {
                    agents.push(a);
                }
            }
            next.agent_approvals = agents;
        }
        "autoRestart" => next.auto_restart = parse(key, value)?,
        "startAtLogin" => next.start_at_login = parse(key, value)?,
        "openStudioOnLaunch" => next.open_studio_on_launch = parse(key, value)?,
        "startServer" => next.start_server = parse(key, value)?,
        "closeToTray" => next.close_to_tray = parse(key, value)?,
        "rememberBounds" => next.remember_bounds = parse(key, value)?,
        "zoom" => {
            let zoom: u64 = parse(key, value)?;
            next.zoom = u16::try_from(zoom).unwrap_or(0);
            validate_zoom(next.zoom)?;
        }
        "studioRefresh" => next.studio_refresh = parse(key, value)?,
        "releaseHiddenStudio" => next.release_hidden_studio = parse(key, value)?,
        "reduceUnfocusedAnimation" => next.reduce_unfocused_animation = parse(key, value)?,
        "openStudioIn" => next.open_studio_in = parse(key, value)?,
        "checkForUpdates" => next.check_for_updates = parse(key, value)?,
        "updateChannel" => next.update_channel = parse(key, value)?,
        "autoDownload" => next.auto_download = parse(key, value)?,
        "experimentalTouch" => next.experimental_touch = parse(key, value)?,
        "debug" => next.debug = parse(key, value)?,
        _ => return Err(format!("\"{key}\" is not a setting.")),
    }
    Ok(next)
}

/// The address the app itself uses to reach the server: 127.0.0.1 for loopback and the
/// wildcard, the chosen IP otherwise.
pub fn connect_host(host: &str) -> String {
    match host.parse::<IpAddr>() {
        Ok(ip) if ip.is_loopback() || ip.is_unspecified() => DEFAULT_HOST.into(),
        Ok(IpAddr::V6(ip)) => format!("[{ip}]"),
        Ok(ip) => ip.to_string(),
        Err(_) => DEFAULT_HOST.into(),
    }
}

/// `http://<connect host>:<port>`, the origin the window loads the studio from.
pub fn origin(host: &str, port: u16) -> String {
    format!("http://{}:{}", connect_host(host), port)
}

pub fn server_origin(s: &Settings) -> String {
    origin(s.host(), s.port)
}

/// Version 1 kept the bind address as `host`; it becomes `listen`. Versions before 4 could save `server`, which chose
/// between the bundled Node and the app's own server; Node is gone, so the key is dropped.
fn migrate(raw: &mut Value) {
    let Some(map) = raw.as_object_mut() else {
        return;
    };
    let version = map.get("version").and_then(Value::as_u64).unwrap_or(0);
    if version < 2 {
        if let Some(host) = map.remove("host") {
            if !map.contains_key("listen") {
                let listen = Listen::from_host(host.as_str().unwrap_or_default().trim());
                map.insert("listen".into(), serde_json::to_value(listen).unwrap_or_default());
            }
        }
    }
    if version < 4 {
        if let Some(server) = map.remove("server") {
            if server.as_str() == Some("node") {
                log::info!("settings: the Node server is gone; the app runs its own server");
            }
        }
    }
}

/// A key that does not parse as its type takes the default instead of failing the whole file.
fn drop_bad_keys(raw: &mut Value) {
    let Some(map) = raw.as_object_mut() else {
        return;
    };
    let keys: Vec<String> = map.keys().cloned().collect();
    for key in keys {
        let probe = Value::Object([(key.clone(), map[&key].clone())].into_iter().collect());
        if serde_json::from_value::<Settings>(probe).is_err() {
            map.remove(&key);
        }
    }
}

/// Settings from file text: older layouts migrated, unknown keys dropped, missing ones defaulted,
/// invalid values reset.
pub fn load_from_str(text: &str) -> Result<Settings, serde_json::Error> {
    let mut raw: Value = serde_json::from_str(text)?;
    migrate(&mut raw);
    drop_bad_keys(&mut raw);
    let mut s: Settings = serde_json::from_value(raw)?;
    s.version = SETTINGS_VERSION;
    if validate_port(s.port).is_err() {
        s.port = DEFAULT_PORT;
    }
    if validate_zoom(s.zoom).is_err() {
        s.zoom = DEFAULT_ZOOM;
    }
    s.allowed_hosts.retain(|h| validate_allowed_host(h).is_ok());
    Ok(s)
}

pub fn settings_file(config_dir: &Path) -> PathBuf {
    config_dir.join("settings.json")
}

/// What reading settings.json found.
#[derive(Debug)]
pub enum Read {
    /// No file: a first run.
    Missing,
    Valid(Settings),
    /// The bytes are there but are not UTF-8 JSON settings (the reason).
    Invalid {
        bytes: Vec<u8>,
        reason: String,
    },
    /// The file exists but could not be read (access denied, a folder, locked).
    Unreadable(std::io::Error),
}

/// How long a launch keeps trying a settings.json another program holds open (a sharing or lock violation), as
/// antivirus or a sync client may for a moment at boot, before it gives up and enters recovery.
pub const LOCKED_RETRY: std::time::Duration = std::time::Duration::from_secs(2);
const LOCKED_STEP: std::time::Duration = std::time::Duration::from_millis(100);

/// Windows' sharing (32) and lock (33) violations: another program has the file open.
fn is_locked(e: &std::io::Error) -> bool {
    cfg!(windows) && matches!(e.raw_os_error(), Some(32 | 33))
}

/// settings.json as it is now, with no retry.
pub fn read(config_dir: &Path) -> Read {
    read_within(config_dir, std::time::Duration::ZERO)
}

/// `read`, trying a file held open by another program again for up to `retry`.
pub fn read_within(config_dir: &Path, retry: std::time::Duration) -> Read {
    let started = std::time::Instant::now();
    let bytes = loop {
        match std::fs::read(settings_file(config_dir)) {
            Ok(bytes) => break bytes,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Read::Missing,
            Err(e) if is_locked(&e) && started.elapsed() + LOCKED_STEP <= retry => std::thread::sleep(LOCKED_STEP),
            Err(e) => return Read::Unreadable(e),
        }
    };
    let parsed = match std::str::from_utf8(&bytes) {
        // Notepad may save a UTF-8 BOM, which JSON does not allow.
        Ok(text) => load_from_str(text.strip_prefix('\u{feff}').unwrap_or(text)).map_err(|e| e.to_string()),
        Err(_) => Err("it is not UTF-8 text".to_string()),
    };
    match parsed {
        Ok(s) => Read::Valid(s),
        Err(reason) => Read::Invalid { bytes, reason },
    }
}

/// A settings.json the app could not use. The app runs on defaults held in memory and writes nothing until it is
/// reset (after a verified backup) or fixed by hand and the app restarted.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recovery {
    /// `invalid` (unparsable bytes) or `unreadable` (the file could not be read).
    pub kind: &'static str,
    pub detail: String,
    pub file: PathBuf,
    /// A byte-for-byte copy of the file, checked after writing; None when none could be made.
    pub backup: Option<PathBuf>,
}

/// Where damaged settings files are copied.
pub fn recovery_dir(config_dir: &Path) -> PathBuf {
    config_dir.join("settings-recovery")
}

/// Copies `bytes` to a new file in `settings-recovery`, never replacing one, and reads it back to check it. A copy
/// already there with the same bytes (from an earlier launch) is used instead of another.
pub fn backup(config_dir: &Path, bytes: &[u8]) -> std::io::Result<PathBuf> {
    use std::io::Write;
    let dir = recovery_dir(config_dir);
    std::fs::create_dir_all(&dir)?;
    let same = std::fs::read_dir(&dir)?.flatten().map(|e| e.path()).find(|p| p.is_file() && std::fs::read(p).is_ok_and(|b| b == bytes));
    if let Some(path) = same {
        return Ok(path);
    }
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis());
    for n in 0..100u32 {
        let name = if n == 0 { format!("settings-{stamp}.json") } else { format!("settings-{stamp}-{n}.json") };
        let path = dir.join(name);
        let mut file = match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        };
        let written = file.write_all(bytes).and_then(|()| file.sync_all());
        drop(file);
        let checked = written.and_then(|()| std::fs::read(&path)).and_then(|copy| {
            if copy == bytes {
                Ok(())
            } else {
                Err(std::io::Error::other("the backup does not match the original"))
            }
        });
        if let Err(e) = checked {
            // A copy cut short never stands in for the backup.
            let _ = std::fs::remove_file(&path);
            return Err(e);
        }
        return Ok(path);
    }
    Err(std::io::Error::other("no free backup name"))
}

/// Reads settings.json, creating it with defaults on a first run (and rewriting a valid one in the current layout).
/// A file that is there but can't be used is never written: the defaults are returned with a `Recovery` saying why,
/// and an invalid file's bytes are first copied to `settings-recovery`. A file another program holds is tried again for
/// `LOCKED_RETRY`.
pub fn load(config_dir: &Path) -> (Settings, Option<Recovery>) {
    load_within(config_dir, LOCKED_RETRY)
}

/// `load` with its retry for a held file given.
pub fn load_within(config_dir: &Path, retry: std::time::Duration) -> (Settings, Option<Recovery>) {
    let file = settings_file(config_dir);
    let (s, recovery) = match read_within(config_dir, retry) {
        Read::Missing => (Settings::default(), None),
        Read::Valid(s) => (s, None),
        Read::Invalid { bytes, reason } => {
            let backup = match backup(config_dir, &bytes) {
                Ok(path) => Some(path),
                Err(e) => {
                    log::error!("could not back up the unusable settings.json: {e}");
                    None
                }
            };
            log::error!("settings.json can't be used ({reason}); running on defaults and leaving it as it is (backup: {backup:?})");
            (Settings::default(), Some(Recovery { kind: "invalid", detail: reason, file, backup }))
        }
        Read::Unreadable(e) => {
            log::error!("settings.json can't be read ({e}); running on defaults and leaving it as it is");
            (Settings::default(), Some(Recovery { kind: "unreadable", detail: e.to_string(), file, backup: None }))
        }
    };
    if recovery.is_none() {
        if let Err(err) = save(config_dir, &s) {
            log::warn!("could not write settings.json: {err}");
        }
    }
    (s, recovery)
}

/// Replaces an unusable settings.json with the defaults, only while its verified backup still matches it byte for byte.
/// `start_at_login` is what the login item is now: the reset records it rather than change it.
pub fn reset(config_dir: &Path, recovery: &Recovery, start_at_login: bool) -> Result<Settings, String> {
    let Some(backup) = &recovery.backup else {
        return Err("There is no backup of settings.json, so it is not replaced.".into());
    };
    let current = std::fs::read(settings_file(config_dir)).map_err(|e| format!("settings.json can't be read: {e}"))?;
    let saved = std::fs::read(backup).map_err(|e| format!("The backup can't be read: {e}"))?;
    if saved != current {
        return Err("settings.json changed since it was backed up. Restart Sidegrid to load it.".into());
    }
    let s = Settings { start_at_login, ..Settings::default() };
    save(config_dir, &s).map_err(|e| format!("Could not save the settings: {e}"))?;
    Ok(s)
}

/// What a launch does on its own, from the settings it loaded.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StartupPlan {
    /// Set the login item to this; None leaves it as it is.
    pub sync_autostart: Option<bool>,
    pub start_server: bool,
    pub open_studio: bool,
    /// Open Settings to the recovery bar.
    pub open_settings: bool,
}

/// A launch with unusable settings changes nothing on this PC: no login item, no server (its port and address would be
/// the defaults'), and Settings opens to say why, on a hidden (login) launch too: a kiosk PC must not sit with its
/// server stopped and no sign of it.
pub fn startup_plan(s: &Settings, recovering: bool, hidden: bool) -> StartupPlan {
    if recovering {
        return StartupPlan { sync_autostart: None, start_server: false, open_studio: false, open_settings: true };
    }
    StartupPlan {
        sync_autostart: Some(s.start_at_login),
        start_server: s.start_server,
        open_studio: !hidden && s.open_studio_on_launch,
        open_settings: false,
    }
}

pub fn save(config_dir: &Path, s: &Settings) -> std::io::Result<()> {
    std::fs::create_dir_all(config_dir)?;
    let text = serde_json::to_string_pretty(s).map_err(std::io::Error::other)?;
    let file = settings_file(config_dir);
    let tmp = file.with_extension("json.tmp");
    std::fs::write(&tmp, text)?;
    std::fs::rename(tmp, file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn defaults_match_the_plain_server() {
        let s = Settings::default();
        assert_eq!(s.listen, Listen::Local);
        assert_eq!(s.host(), "127.0.0.1");
        assert_eq!(s.port, 3922);
        assert!(s.allowed_hosts.is_empty());
        assert!(!s.allow_remote_edit);
        assert!(!s.action_runner && !s.obs_stream_control);
        assert!(s.agent_approvals.is_empty());
        assert!(s.auto_restart);
        assert!(s.start_at_login);
        assert!(s.open_studio_on_launch);
        assert!(s.start_server);
        assert!(s.close_to_tray);
        assert!(s.remember_bounds);
        assert_eq!(s.zoom, 100);
        assert!(s.check_for_updates);
        assert_eq!(s.update_channel, Channel::Stable);
        assert!(!s.auto_download);
        assert!(!s.agents.enabled);
        assert!(!s.debug);
    }

    #[test]
    fn serializes_camel_case() {
        let v = serde_json::to_value(Settings::default()).unwrap();
        assert_eq!(v["startAtLogin"], true);
        assert_eq!(v["listen"], "local");
        assert_eq!(v["updateChannel"], "stable");
        assert_eq!(v["rememberBounds"], true);
        assert_eq!(v["allowedHosts"], json!([]));
        assert_eq!(v["allowRemoteEdit"], false);
        assert_eq!(v["agents"]["enabled"], false);
        assert_eq!(v["version"], SETTINGS_VERSION);
        assert!(v.get("host").is_none());
    }

    #[test]
    fn missing_keys_take_defaults() {
        let s = load_from_str(r#"{ "port": 3942 }"#).unwrap();
        assert_eq!(s.port, 3942);
        assert_eq!(s.listen, Listen::Local);
        assert!(s.start_at_login);
        assert!(s.start_server);
        assert_eq!(s.version, SETTINGS_VERSION);
    }

    #[test]
    fn update_check_defaults_on_for_older_files() {
        let older = load_from_str(r#"{ "port": 3942 }"#).unwrap();
        assert!(older.check_for_updates);
        let off = load_from_str(r#"{ "checkForUpdates": false }"#).unwrap();
        assert!(!off.check_for_updates);
    }

    #[test]
    fn studio_refresh_defaults_to_idle_for_older_files() {
        assert_eq!(load_from_str(r#"{ "port": 3942 }"#).unwrap().studio_refresh, StudioRefresh::Idle);
        assert_eq!(load_from_str(r#"{ "studioRefresh": "daily" }"#).unwrap().studio_refresh, StudioRefresh::Daily);
        assert_eq!(load_from_str(r#"{ "studioRefresh": "hourly" }"#).unwrap().studio_refresh, StudioRefresh::Idle);
    }

    #[test]
    fn studio_refresh_takes_its_three_values_only() {
        let s = Settings::default();
        assert_eq!(with_setting(&s, "studioRefresh", json!("off")).unwrap().studio_refresh, StudioRefresh::Off);
        assert_eq!(with_setting(&s, "studioRefresh", json!("daily")).unwrap().studio_refresh, StudioRefresh::Daily);
        assert!(with_setting(&s, "studioRefresh", json!("hourly")).is_err());
        assert!(with_setting(&s, "studioRefresh", json!(true)).is_err());
    }

    #[test]
    fn release_hidden_studio_defaults_to_ten_minutes_for_older_files() {
        assert_eq!(load_from_str(r#"{ "port": 3942 }"#).unwrap().release_hidden_studio, ReleaseHiddenStudio::After10m);
        assert_eq!(load_from_str(r#"{ "releaseHiddenStudio": "never" }"#).unwrap().release_hidden_studio, ReleaseHiddenStudio::Never);
        assert_eq!(load_from_str(r#"{ "releaseHiddenStudio": "after1m" }"#).unwrap().release_hidden_studio, ReleaseHiddenStudio::After1m);
        assert_eq!(load_from_str(r#"{ "releaseHiddenStudio": "soon" }"#).unwrap().release_hidden_studio, ReleaseHiddenStudio::After10m);
    }

    #[test]
    fn release_hidden_studio_takes_its_four_values_only() {
        let s = Settings::default();
        let set = |v| with_setting(&s, "releaseHiddenStudio", v).map(|n| n.release_hidden_studio);
        assert_eq!(set(json!("after1m")), Ok(ReleaseHiddenStudio::After1m));
        assert_eq!(set(json!("after10m")), Ok(ReleaseHiddenStudio::After10m));
        assert_eq!(set(json!("after60m")), Ok(ReleaseHiddenStudio::After60m));
        assert_eq!(set(json!("never")), Ok(ReleaseHiddenStudio::Never));
        assert!(set(json!("soon")).is_err());
        assert!(set(json!(true)).is_err());
    }

    #[test]
    fn reduce_unfocused_animation_defaults_on_and_takes_a_boolean() {
        assert!(load_from_str(r#"{ "port": 3942 }"#).unwrap().reduce_unfocused_animation);
        assert!(!load_from_str(r#"{ "reduceUnfocusedAnimation": false }"#).unwrap().reduce_unfocused_animation);
        let s = Settings::default();
        assert_eq!(with_setting(&s, "reduceUnfocusedAnimation", json!(false)).map(|n| n.reduce_unfocused_animation), Ok(false));
        assert!(with_setting(&s, "reduceUnfocusedAnimation", json!("off")).is_err());
    }

    #[test]
    fn open_studio_in_defaults_to_the_app_window_and_takes_its_three_values_only() {
        assert_eq!(load_from_str(r#"{ "port": 3942 }"#).unwrap().open_studio_in, OpenStudioIn::AppWindow);
        assert_eq!(load_from_str(r#"{ "openStudioIn": "edgeApp" }"#).unwrap().open_studio_in, OpenStudioIn::EdgeApp);
        assert_eq!(load_from_str(r#"{ "openStudioIn": "netscape" }"#).unwrap().open_studio_in, OpenStudioIn::AppWindow);
        let s = Settings::default();
        let set = |v| with_setting(&s, "openStudioIn", v).map(|n| n.open_studio_in);
        assert_eq!(set(json!("appWindow")), Ok(OpenStudioIn::AppWindow));
        assert_eq!(set(json!("edgeApp")), Ok(OpenStudioIn::EdgeApp));
        assert_eq!(set(json!("defaultBrowser")), Ok(OpenStudioIn::DefaultBrowser));
        assert!(set(json!("netscape")).is_err());
    }

    #[test]
    fn server_is_no_longer_a_setting() {
        assert!(serde_json::to_value(Settings::default()).unwrap().get("server").is_none());
        assert!(with_setting(&Settings::default(), "server", json!("native")).is_err());
    }

    #[test]
    fn unknown_keys_are_ignored() {
        let s = load_from_str(r#"{ "port": 3942, "theme": "dark" }"#).unwrap();
        assert_eq!(s.port, 3942);
    }

    #[test]
    fn allowed_hosts_accepts_a_comma_string() {
        let s = load_from_str(r#"{ "allowedHosts": "panel.lan, kiosk ,," }"#).unwrap();
        assert_eq!(s.allowed_hosts, vec!["panel.lan", "kiosk"]);
    }

    #[test]
    fn invalid_values_reset_on_load() {
        let s = load_from_str(r#"{ "listen": "everywhere", "port": 80, "zoom": 333, "allowedHosts": ["ok.lan", "bad host"] }"#).unwrap();
        assert_eq!(s.listen, Listen::Local);
        assert_eq!(s.port, DEFAULT_PORT);
        assert_eq!(s.zoom, DEFAULT_ZOOM);
        assert_eq!(s.allowed_hosts, vec!["ok.lan"]);
    }

    #[test]
    fn a_wrongly_typed_key_keeps_the_rest() {
        let s = load_from_str(r#"{ "port": "x", "closeToTray": false }"#).unwrap();
        assert_eq!(s.port, DEFAULT_PORT);
        assert!(!s.close_to_tray);
    }

    #[test]
    fn broken_json_is_an_error() {
        assert!(load_from_str("{ port: ").is_err());
    }

    #[test]
    fn the_server_key_is_dropped_below_version_4() {
        for version in [0, 1, 2, 3] {
            for server in ["node", "native"] {
                let text = format!(r#"{{ "version": {version}, "server": "{server}", "port": 3942 }}"#);
                let s = load_from_str(&text).unwrap();
                assert_eq!((s.port, s.version), (3942, SETTINGS_VERSION), "v{version} {server}");
                let mut raw: Value = serde_json::from_str(&text).unwrap();
                migrate(&mut raw);
                assert!(raw.get("server").is_none(), "v{version} {server}");
            }
        }
    }

    #[test]
    fn v1_host_migrates_to_listen() {
        for (host, listen) in [
            ("127.0.0.1", Listen::Local),
            ("::1", Listen::Local),
            ("localhost", Listen::Local),
            ("0.0.0.0", Listen::Lan),
            ("192.168.1.20", Listen::Lan),
            ("nope", Listen::Local),
        ] {
            let text = format!(r#"{{ "version": 1, "host": "{host}", "port": 3942 }}"#);
            let s = load_from_str(&text).unwrap();
            assert_eq!(s.listen, listen, "{host}");
            assert_eq!(s.port, 3942);
            assert_eq!(s.version, SETTINGS_VERSION);
        }
        // Version 0 had no version key at all.
        assert_eq!(load_from_str(r#"{ "host": "0.0.0.0" }"#).unwrap().listen, Listen::Lan);
        let saved = serde_json::to_value(load_from_str(r#"{ "host": "0.0.0.0" }"#).unwrap()).unwrap();
        assert!(saved.get("host").is_none());
        assert_eq!(saved["listen"], "lan");
    }

    #[test]
    fn v2_ignores_a_stray_host() {
        let s = load_from_str(r#"{ "version": 2, "host": "0.0.0.0", "listen": "local" }"#).unwrap();
        assert_eq!(s.listen, Listen::Local);
    }

    #[test]
    fn listen_binds_loopback_or_everything() {
        assert_eq!(Listen::Local.host(), "127.0.0.1");
        assert_eq!(Listen::Lan.host(), "0.0.0.0");
    }

    #[test]
    fn port_validation() {
        assert!(validate_port(1023).is_err());
        assert!(validate_port(1024).is_ok());
        assert!(validate_port(65535).is_ok());
    }

    #[test]
    fn with_setting_sets_and_validates_each_key() {
        let s = Settings::default();
        assert_eq!(with_setting(&s, "listen", json!("lan")).unwrap().listen, Listen::Lan);
        assert_eq!(with_setting(&s, "port", json!(3943)).unwrap().port, 3943);
        assert_eq!(with_setting(&s, "zoom", json!(125)).unwrap().zoom, 125);
        assert_eq!(with_setting(&s, "updateChannel", json!("beta")).unwrap().update_channel, Channel::Beta);
        assert_eq!(with_setting(&s, "allowedHosts", json!([" panel.lan ", ""])).unwrap().allowed_hosts, vec!["panel.lan"]);
        for key in [
            "allowRemoteEdit",
            "actionRunner",
            "obsStreamControl",
            "autoRestart",
            "startAtLogin",
            "openStudioOnLaunch",
            "startServer",
            "closeToTray",
            "rememberBounds",
            "checkForUpdates",
            "autoDownload",
            "experimentalTouch",
            "debug",
        ] {
            let flipped = !serde_json::to_value(&s).unwrap()[key].as_bool().unwrap();
            let next = with_setting(&s, key, json!(flipped)).unwrap();
            assert_eq!(serde_json::to_value(&next).unwrap()[key], flipped, "{key}");
        }
        for (key, value) in [
            ("port", json!(80)),
            ("port", json!(70000)),
            ("port", json!("3922")),
            ("zoom", json!(95)),
            ("listen", json!("wan")),
            ("allowedHosts", json!(["bad host"])),
            ("allowRemoteEdit", json!("yes")),
            ("actionRunner", json!("on")),
            ("agentApprovals", json!(["gemini"])),
            ("agentApprovals", json!("claude")),
            ("debug", json!("yes")),
            ("agents", json!({})),
            ("version", json!(3)),
            ("closeWarningShown", json!(true)),
        ] {
            assert!(with_setting(&s, key, value.clone()).is_err(), "{key} = {value}");
        }
    }

    /// The keys `set_setting` changes; the rest is the app's bookkeeping.
    const SETTABLE_KEYS: &[&str] = &[
        "listen",
        "port",
        "allowedHosts",
        "allowRemoteEdit",
        "actionRunner",
        "obsStreamControl",
        "agentApprovals",
        "autoRestart",
        "startAtLogin",
        "openStudioOnLaunch",
        "startServer",
        "closeToTray",
        "rememberBounds",
        "zoom",
        "studioRefresh",
        "releaseHiddenStudio",
        "reduceUnfocusedAnimation",
        "openStudioIn",
        "checkForUpdates",
        "updateChannel",
        "autoDownload",
        "experimentalTouch",
        "debug",
    ];

    #[test]
    fn every_settable_key_is_accepted() {
        let s = Settings::default();
        let v = serde_json::to_value(&s).unwrap();
        for key in SETTABLE_KEYS {
            assert!(with_setting(&s, key, v[key].clone()).is_ok(), "{key}");
        }
    }

    #[test]
    fn connect_host_maps_wildcard_and_loopback() {
        assert_eq!(connect_host("127.0.0.1"), "127.0.0.1");
        assert_eq!(connect_host("0.0.0.0"), "127.0.0.1");
        assert_eq!(connect_host("::"), "127.0.0.1");
        assert_eq!(connect_host("192.168.1.20"), "192.168.1.20");
        assert_eq!(connect_host("fe80::1"), "[fe80::1]");
    }

    #[test]
    fn save_and_load_round_trip() {
        let dir = std::env::temp_dir().join(format!("sidegrid-settings-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let s = Settings { port: 3942, listen: Listen::Lan, start_at_login: false, zoom: 125, ..Settings::default() };
        save(&dir, &s).unwrap();
        assert_eq!(load(&dir), (s, None));
        // F-012 (audit 2026-12-14): an unusable file is no longer renamed and replaced by defaults; it stays as it
        // is, backed up, and the app runs on defaults in memory until a reset.
        std::fs::write(settings_file(&dir), "not json").unwrap();
        let (loaded, recovery) = load(&dir);
        assert_eq!(loaded, Settings::default());
        assert_eq!(recovery.map(|r| r.kind), Some("invalid"));
        assert_eq!(std::fs::read(settings_file(&dir)).unwrap(), b"not json");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_missing_file_gets_the_defaults_written() {
        let dir = scratch("missing");
        assert_eq!(load(&dir), (Settings::default(), None));
        assert!(matches!(read(&dir), Read::Valid(s) if s == Settings::default()));
        let plan = startup_plan(&Settings::default(), false, false);
        assert_eq!(plan, StartupPlan { sync_autostart: Some(true), start_server: true, open_studio: true, open_settings: false });
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_utf8_bom_parses() {
        let dir = scratch("bom");
        std::fs::write(settings_file(&dir), "\u{feff}{\"port\": 3942}").unwrap();
        assert!(matches!(read(&dir), Read::Valid(s) if s.port == 3942));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The checks every failed read must pass: the original bytes untouched, defaults only in memory and a launch that
    /// changes nothing.
    fn assert_recovering(dir: &Path, original: Option<&[u8]>, kind: &str) -> Recovery {
        let (loaded, recovery) = load_within(dir, std::time::Duration::from_millis(200));
        let recovery = recovery.expect("a recovery");
        assert_eq!(recovery.kind, kind);
        assert_eq!(loaded, Settings::default());
        if let Some(original) = original {
            assert_eq!(std::fs::read(settings_file(dir)).unwrap(), original, "settings.json changed");
        }
        assert!(!dir.join("settings.json.tmp").exists(), "a replacement was written");
        let plan = startup_plan(&loaded, true, false);
        assert_eq!(plan.sync_autostart, None, "the login item would change");
        assert!(!plan.start_server && !plan.open_studio && plan.open_settings);
        assert!(startup_plan(&loaded, true, true).open_settings, "a hidden (login) launch must show why too");
        recovery
    }

    #[test]
    fn truncated_json_and_utf16_are_backed_up_and_kept() {
        for (name, original) in [("trunc", br#"{"port": 39"#.to_vec()), ("u16", utf16(r#"{"port": 3942}"#))] {
            let dir = scratch(name);
            std::fs::write(settings_file(&dir), &original).unwrap();
            let recovery = assert_recovering(&dir, Some(&original), "invalid");
            let backup = recovery.backup.clone().expect("a backup");
            assert!(backup.starts_with(recovery_dir(&dir)));
            assert_eq!(std::fs::read(&backup).unwrap(), original);
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn a_folder_in_the_files_place_is_unreadable_and_cannot_be_reset() {
        let dir = scratch("folder");
        std::fs::create_dir_all(settings_file(&dir)).unwrap();
        let recovery = assert_recovering(&dir, None, "unreadable");
        assert_eq!(recovery.backup, None);
        assert!(reset(&dir, &recovery, false).is_err());
        assert!(settings_file(&dir).is_dir());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Read denial: another process holds the file with no sharing, as an editor or a sync client may.
    #[cfg(windows)]
    #[test]
    fn a_locked_file_is_unreadable_and_kept() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = scratch("locked");
        let original = br#"{"port": 3942, "startAtLogin": false}"#.to_vec();
        std::fs::write(settings_file(&dir), &original).unwrap();
        let held = std::fs::OpenOptions::new().read(true).share_mode(0).open(settings_file(&dir)).unwrap();
        let recovery = assert_recovering(&dir, None, "unreadable");
        assert!(reset(&dir, &recovery, false).is_err());
        drop(held);
        assert_eq!(std::fs::read(settings_file(&dir)).unwrap(), original);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_denied_backup_leaves_reset_off() {
        let dir = scratch("nobackup");
        let original = br#"{"port": 39"#.to_vec();
        std::fs::write(settings_file(&dir), &original).unwrap();
        // A file where the backup folder goes: the copy can't be made.
        std::fs::write(recovery_dir(&dir), b"in the way").unwrap();
        let recovery = assert_recovering(&dir, Some(&original), "invalid");
        assert_eq!(recovery.backup, None);
        assert!(reset(&dir, &recovery, false).is_err());
        assert_eq!(std::fs::read(settings_file(&dir)).unwrap(), original);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reset_needs_the_backup_to_still_match() {
        let dir = scratch("reset");
        let original = br#"{"port": 39"#.to_vec();
        std::fs::write(settings_file(&dir), &original).unwrap();
        let recovery = assert_recovering(&dir, Some(&original), "invalid");
        std::fs::write(settings_file(&dir), br#"{"port": 4000}"#).unwrap();
        assert!(reset(&dir, &recovery, false).unwrap_err().contains("changed"));
        assert_eq!(std::fs::read(settings_file(&dir)).unwrap(), br#"{"port": 4000}"#);
        std::fs::write(settings_file(&dir), &original).unwrap();
        // The reset records the login item as it is (here off) instead of turning it on with the defaults.
        let reset_to = reset(&dir, &recovery, false).unwrap();
        assert_eq!(reset_to, Settings { start_at_login: false, ..Settings::default() });
        assert!(matches!(read(&dir), Read::Valid(s) if !s.start_at_login));
        assert_eq!(std::fs::read(recovery.backup.unwrap()).unwrap(), original, "the backup is kept");
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("sidegrid-settings-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// Every file under `dir` whose bytes are `bytes`.
    fn copies_of(dir: &Path, bytes: &[u8]) -> Vec<PathBuf> {
        let mut found = Vec::new();
        for entry in std::fs::read_dir(dir).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() {
                found.extend(copies_of(&path, bytes));
            } else if std::fs::read(&path).is_ok_and(|b| b == bytes) {
                found.push(path);
            }
        }
        found
    }

    /// UTF-16 with its BOM, as Notepad's "Unicode" saves it.
    fn utf16(text: &str) -> Vec<u8> {
        let mut bytes = vec![0xFF, 0xFE];
        bytes.extend(text.encode_utf16().flat_map(u16::to_le_bytes));
        bytes
    }

    #[test]
    fn a_utf16_file_is_kept_byte_for_byte() {
        let dir = scratch("utf16");
        let original = utf16(r#"{"port": 3942, "startAtLogin": false}"#);
        std::fs::write(settings_file(&dir), &original).unwrap();
        let _ = load(&dir);
        assert_eq!(std::fs::read(settings_file(&dir)).unwrap(), original, "settings.json was rewritten");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn truncated_json_stays_in_place() {
        let dir = scratch("truncated");
        let original = br#"{"port": 39"#.to_vec();
        std::fs::write(settings_file(&dir), &original).unwrap();
        let _ = load(&dir);
        assert_eq!(std::fs::read(settings_file(&dir)).ok(), Some(original), "settings.json was moved or rewritten");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_unreadable_file_is_not_written_over() {
        let dir = scratch("unreadable");
        // A folder where the file should be: reading it fails on every platform.
        std::fs::create_dir_all(settings_file(&dir)).unwrap();
        let _ = load(&dir);
        assert!(settings_file(&dir).is_dir());
        assert!(!dir.join("settings.json.tmp").exists(), "a replacement was written");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_second_corruption_keeps_the_first_copy() {
        let dir = scratch("twice");
        let first = br#"{"port": 4000,"#.to_vec();
        std::fs::write(settings_file(&dir), &first).unwrap();
        let _ = load(&dir);
        std::fs::write(settings_file(&dir), br#"{"port": 5000,"#).unwrap();
        let _ = load(&dir);
        assert!(!copies_of(&dir, &first).is_empty(), "the first damaged file's bytes are gone");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Review R1: a file another program holds for a moment at boot (antivirus, a sync client) is read once it lets go,
    /// instead of starting a whole session in recovery.
    #[cfg(windows)]
    #[test]
    fn a_briefly_locked_file_is_read_once_the_lock_goes() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = scratch("brieflock");
        std::fs::write(settings_file(&dir), br#"{"port": 3942}"#).unwrap();
        let held = std::fs::OpenOptions::new().read(true).share_mode(0).open(settings_file(&dir)).unwrap();
        let release = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(300));
            drop(held);
        });
        let (loaded, recovery) = load(&dir);
        release.join().unwrap();
        assert_eq!(recovery, None);
        assert_eq!(loaded.port, 3942);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Review N1: launching again and again on the same damaged file keeps one copy of it, not one per launch.
    #[test]
    fn the_same_damage_is_backed_up_once() {
        let dir = scratch("onecopy");
        std::fs::write(settings_file(&dir), br#"{"port": 39"#).unwrap();
        let first = load(&dir).1.unwrap().backup.unwrap();
        let second = load(&dir).1.unwrap().backup.unwrap();
        assert_eq!(first, second);
        assert_eq!(std::fs::read_dir(recovery_dir(&dir)).unwrap().count(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }
}

// Rust Panel on this PC, for the first-run setup's checks when it is the data source: its config.toml's `[api]` table
// (enabled, address, port) and whether rust-panel.exe runs. Read-only: Studio never starts or changes Rust Panel.
//
// The config is `%LOCALAPPDATA%\RustPanel\config.toml` (RUST_PANEL_CONFIG points it elsewhere, for tests). Only the
// `[api]` table's three keys are read, by a small line reader rather than a TOML parser: a file a parser would refuse
// still gives its switch, and nothing else in it is Studio's business. RUST_PANEL_EXE names another exe to look for.

use serde::Serialize;
use std::path::PathBuf;

const EXE_NAME: &str = "rust-panel.exe";

/// The `[api]` table; a key that isn't there is None (the checks take Rust Panel's defaults).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Api {
    pub enabled: Option<bool>,
    pub address: Option<String>,
    pub port: Option<u16>,
}

/// Everything the checks read of Rust Panel on this PC.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Local {
    pub config_path: String,
    /// config.toml is there.
    pub config: bool,
    /// Its `[api]` table; None when the file has none (or isn't there).
    pub api: Option<Api>,
    pub process: Option<crate::infopanel_local::Running>,
}

fn non_empty(var: &str) -> Option<std::ffi::OsString> {
    std::env::var_os(var).filter(|v| !v.is_empty())
}

/// RUST_PANEL_CONFIG, else `%LOCALAPPDATA%\RustPanel\config.toml`.
pub fn config_path() -> PathBuf {
    non_empty("RUST_PANEL_CONFIG")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(non_empty("LOCALAPPDATA").unwrap_or_default()).join("RustPanel").join("config.toml"))
}

fn exe_name() -> String {
    non_empty("RUST_PANEL_EXE")
        .and_then(|p| PathBuf::from(p).file_name().map(|n| n.to_string_lossy().into_owned()))
        .unwrap_or_else(|| EXE_NAME.into())
}

/// A value without its trailing `# comment` (outside quotes).
fn strip_comment(value: &str) -> &str {
    let mut quote: Option<char> = None;
    for (i, c) in value.char_indices() {
        match (quote, c) {
            (None, '"' | '\'') => quote = Some(c),
            (Some(q), _) if c == q => quote = None,
            (None, '#') => return value[..i].trim_end(),
            _ => {}
        }
    }
    value.trim_end()
}

fn unquote(value: &str) -> &str {
    let v = value.trim();
    for q in ['"', '\''] {
        if v.len() >= 2 && v.starts_with(q) && v.ends_with(q) {
            return &v[1..v.len() - 1];
        }
    }
    v
}

/// The `[api]` table's enabled, address and port; None when there is no `[api]` table.
pub fn parse_config(text: &str) -> Option<Api> {
    let mut api: Option<Api> = None;
    let mut in_api = false;
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if line.starts_with('[') {
            in_api = strip_comment(line).trim() == "[api]";
            if in_api {
                api.get_or_insert_with(Api::default);
            }
            continue;
        }
        if !in_api {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else { continue };
        let value = strip_comment(value);
        let api = api.get_or_insert_with(Api::default);
        match key.trim() {
            "enabled" => api.enabled = value.trim().parse().ok(),
            "address" => api.address = Some(unquote(value).to_string()).filter(|a| !a.is_empty()),
            "port" => api.port = value.trim().parse().ok(),
            _ => {}
        }
    }
    api
}

/// The checks' reading of Rust Panel on this PC.
pub fn local() -> Local {
    let path = config_path();
    let text = std::fs::read(&path).ok().map(|b| String::from_utf8_lossy(&b).into_owned());
    Local {
        config_path: path.to_string_lossy().into_owned(),
        config: text.is_some(),
        api: text.as_deref().and_then(parse_config),
        process: crate::infopanel_local::running(&exe_name()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_api_table() {
        let text = "title = \"x\"\n[window]\nport = 1\n\n[api]\nenabled = true # on\naddress = \"0.0.0.0\"\nport = 39211\n\n[other]\nenabled = false\n";
        assert_eq!(parse_config(text), Some(Api { enabled: Some(true), address: Some("0.0.0.0".into()), port: Some(39211) }));
    }

    #[test]
    fn a_switch_that_is_off_and_missing_keys() {
        assert_eq!(parse_config("[api]\nenabled = false\n"), Some(Api { enabled: Some(false), address: None, port: None }));
        assert_eq!(
            parse_config("[api] # the Data API\naddress = '127.0.0.1'\n"),
            Some(Api { enabled: None, address: Some("127.0.0.1".into()), port: None })
        );
    }

    #[test]
    fn no_api_table_is_none_and_bad_values_are_unset() {
        assert_eq!(parse_config("[window]\nenabled = true\n"), None);
        assert_eq!(parse_config(""), None);
        assert_eq!(parse_config("[api]\nenabled = yes\nport = 99999\naddress = \"\"\n"), Some(Api::default()));
        // A `#` inside quotes is part of the value.
        assert_eq!(parse_config("[api]\naddress = \"a#b\" # c\n").and_then(|a| a.address), Some("a#b".into()));
    }
}

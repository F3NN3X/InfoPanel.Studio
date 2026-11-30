// Manifests (docs/package-format.md): `widget.json` and `theme.json`, the only validator of either. A manifest is read as JSON
// and walked field by field: every object refuses fields it doesn't know, so a typo can't silently change what a package may
// do, and every problem found is reported, each with the path of its field, so an author fixes them in one pass.
//
// The result is a `Manifest`: the fields the app and Themely act on, typed, beside the JSON as written.

use serde_json::{Map, Value};

use crate::archive::Files;

/// What a package is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Widget,
    Theme,
}

impl Kind {
    pub fn word(self) -> &'static str {
        match self {
            Kind::Widget => "widget",
            Kind::Theme => "theme",
        }
    }

    pub fn from_word(word: &str) -> Option<Kind> {
        match word {
            "widget" => Some(Kind::Widget),
            "theme" => Some(Kind::Theme),
            _ => None,
        }
    }

    /// The manifest file of this kind.
    pub fn file(self) -> &'static str {
        match self {
            Kind::Widget => "widget.json",
            Kind::Theme => "theme.json",
        }
    }

    /// The id prefix third-party packages of this kind use.
    fn prefix(self) -> &'static str {
        match self {
            Kind::Widget => "plugin.",
            Kind::Theme => "theme.",
        }
    }
}

/// Publishers no one else may use (widget_keys.rs reserves the same names for the app's owner and Themely).
pub const RESERVED_PUBLISHERS: [&str; 3] = ["infopanel", "infopanel-studio", "themely"];

pub const WIDGET_PERMISSIONS: [&str; 13] =
    ["storage", "images", "keyboard", "island", "alerts", "media-keys", "weather", "ping", "devices", "audio", "stream", "media", "snmp"];
pub const THEME_PERMISSIONS: [&str; 3] = ["fonts", "script", "stage"];
pub const CATEGORIES: [&str; 8] = ["System", "Storage", "Network", "Info", "Media", "Gaming", "Streaming", "Generic"];

/// How a package is checked.
#[derive(Clone, Copy, Debug, Default)]
pub struct Options {
    /// The app's own bundled packages: bare ids and in-app components allowed.
    pub bundled: bool,
}

/// How a connection's credential travels, as its grant names it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Auth {
    None,
    Bearer,
    Basic,
    Header(String),
    Query(String),
    Login(String),
    /// Several headers from the key and username, by name.
    Headers(Vec<String>),
    /// A JSON file of the user's (another app's sign-in), sent to one origin only: its path and that origin.
    File {
        path: String,
        origin: String,
    },
    /// An SNMP v2c community (`sources.protocol: "snmp"` only).
    SnmpCommunity,
    /// An SNMPv3 user (USM): username, security level, protocols and passphrases (`sources.protocol: "snmp"` only).
    SnmpUsm,
}

impl Auth {
    pub fn grant(&self) -> String {
        match self {
            Auth::None => "none".into(),
            Auth::Bearer => "bearer".into(),
            Auth::Basic => "basic".into(),
            Auth::Header(h) => format!("header:{h}"),
            Auth::Query(q) => format!("query:{q}"),
            Auth::Login(p) => format!("login:{p}"),
            Auth::Headers(h) => format!("headers:{}", h.join(",")),
            Auth::File { path, origin } => format!("file:{path}@{origin}"),
            Auth::SnmpCommunity => "snmp-community".into(),
            Auth::SnmpUsm => "snmp-usm".into(),
        }
    }

    /// Whether it is one of the SNMP auths, which go with `sources.protocol: "snmp"` and nothing else.
    pub fn is_snmp(&self) -> bool {
        matches!(self, Auth::SnmpCommunity | Auth::SnmpUsm)
    }
}

/// How a widget draws.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum View {
    /// A declarative recipe (src/widgets/recipe/recipe.schema.json).
    Recipe(String),
    /// A scripted widget: the guest's script and its scoped CSS.
    Script { script: String, css: Option<String> },
    /// A bundled widget's in-app component.
    Component(String),
}

/// The widget fields the app acts on.
#[derive(Clone, Debug, Default)]
pub struct Widget {
    pub view: Option<View>,
    pub reads: Vec<String>,
    pub fast: bool,
    pub auths: Vec<Auth>,
    pub actions: Vec<(String, String)>,
    pub connector: bool,
    pub hosts: Vec<String>,
    pub images: Vec<String>,
    /// Live streams on the connection the app relays to a `video` node (`stream:<id>`): id, route, transport.
    pub streams: Vec<(String, String, String)>,
    /// Route patterns of files on the connection a `video` node may play (`media:<path>`).
    pub media: Vec<String>,
    /// `sources.protocol: "snmp"`: its connections are SNMP agents, read by the connector's `connector.snmp`.
    pub snmp: bool,
    /// The OID subtrees (`snmp.oids`) the connector may read, as written: each one its own grant.
    pub snmp_oids: Vec<String>,
}

/// The theme fields the app acts on.
#[derive(Clone, Debug, Default)]
pub struct Theme {
    pub look: String,
    pub pack: Option<String>,
}

/// A checked manifest.
#[derive(Clone, Debug)]
pub struct Manifest {
    pub kind: Kind,
    pub id: String,
    pub title: String,
    pub version: String,
    pub min_app_version: Option<String>,
    pub permissions: Vec<String>,
    pub widget: Option<Widget>,
    pub theme: Option<Theme>,
    /// The manifest as written.
    pub json: Value,
}

/// The problems found so far, each prefixed with its field's path.
struct Problems(Vec<String>);

impl Problems {
    fn add(&mut self, path: &str, why: impl AsRef<str>) {
        self.0.push(if path.is_empty() { why.as_ref().to_string() } else { format!("{path}: {}", why.as_ref()) });
    }
}

fn join(path: &str, field: &str) -> String {
    if path.is_empty() {
        field.to_string()
    } else {
        format!("{path}.{field}")
    }
}

/// `value` as an object whose fields are all in `allowed` and include every one of `required`.
fn object<'a>(p: &mut Problems, path: &str, value: &'a Value, allowed: &[&str], required: &[&str]) -> Option<&'a Map<String, Value>> {
    let Some(map) = value.as_object() else {
        p.add(path, "must be an object");
        return None;
    };
    for key in map.keys() {
        if !allowed.contains(&key.as_str()) {
            p.add(&join(path, key), "is not a field this format knows");
        }
    }
    for key in required {
        if !map.contains_key(*key) {
            p.add(&join(path, key), "is required");
        }
    }
    Some(map)
}

/// Plain text: no control characters and no `<` or `>`, `min`–`max` characters.
fn text(p: &mut Problems, path: &str, value: Option<&Value>, min: usize, max: usize) -> Option<String> {
    let value = value?;
    let Some(s) = value.as_str() else {
        p.add(path, "must be text");
        return None;
    };
    let len = s.chars().count();
    if len < min || len > max {
        p.add(path, format!("must be {min}–{max} characters"));
    } else if s.chars().any(|c| c.is_control() || c == '<' || c == '>') {
        p.add(path, "must be plain text, without control characters, '<' or '>'");
    } else {
        return Some(s.to_string());
    }
    None
}

/// A string matching `ok`, with `rule` naming it when it doesn't.
fn pattern(p: &mut Problems, path: &str, value: Option<&Value>, ok: impl Fn(&str) -> bool, rule: &str) -> Option<String> {
    let value = value?;
    match value.as_str() {
        Some(s) if ok(s) => Some(s.to_string()),
        _ => {
            p.add(path, format!("must be {rule}"));
            None
        }
    }
}

fn array<'a>(p: &mut Problems, path: &str, value: Option<&'a Value>, max: usize) -> &'a [Value] {
    match value {
        None => &[],
        Some(Value::Array(items)) if items.len() <= max => items,
        Some(Value::Array(_)) => {
            p.add(path, format!("may hold at most {max} entries"));
            &[]
        }
        Some(_) => {
            p.add(path, "must be a list");
            &[]
        }
    }
}

fn int(p: &mut Problems, path: &str, value: Option<&Value>, min: u64, max: u64) -> Option<u64> {
    let value = value?;
    match value.as_u64() {
        Some(n) if (min..=max).contains(&n) => Some(n),
        _ => {
            p.add(path, format!("must be a whole number from {min} to {max}"));
            None
        }
    }
}

fn boolean(p: &mut Problems, path: &str, value: Option<&Value>) -> bool {
    match value {
        None => false,
        Some(Value::Bool(b)) => *b,
        Some(_) => {
            p.add(path, "must be true or false");
            false
        }
    }
}

fn is_slug(s: &str, max: usize) -> bool {
    let b = s.as_bytes();
    !b.is_empty()
        && b.len() <= max
        && (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
}

/// `major.minor.patch`, each part up to 6 digits without a leading zero, with an optional `-pre` of up to 20 of `[0-9A-Za-z.-]`.
pub fn is_version(s: &str) -> bool {
    let (core, pre) = match s.split_once('-') {
        Some((c, pre)) => (c, Some(pre)),
        None => (s, None),
    };
    let parts: Vec<&str> = core.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|n| !n.is_empty() && n.len() <= 6 && n.bytes().all(|b| b.is_ascii_digit()) && (n.len() == 1 || !n.starts_with('0')))
        && pre.is_none_or(|p| !p.is_empty() && p.len() <= 20 && p.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-'))
}

/// Whether an app at `app` may run a package that needs `min` (both in the manifest's version form).
pub fn app_runs(app: &str, min: &str) -> bool {
    match (semver::Version::parse(app), semver::Version::parse(min)) {
        (Ok(app), Ok(min)) => app >= min,
        _ => false,
    }
}

/// The publisher an id names, for a third-party id of `kind`.
pub fn publisher_of(kind: Kind, id: &str) -> Option<&str> {
    id.strip_prefix(kind.prefix())?.split_once('.').map(|(publisher, _)| publisher)
}

fn is_package_id(kind: Kind, id: &str) -> bool {
    id.strip_prefix(kind.prefix())
        .and_then(|rest| rest.split_once('.'))
        .is_some_and(|(publisher, name)| is_slug(publisher, 32) && is_slug(name, 48))
}

/// A bundled package's id: what the app's built-ins use today (`Clock`, `SensorValue`; `classic`).
fn is_bundled_id(kind: Kind, id: &str) -> bool {
    match kind {
        Kind::Widget => {
            let b = id.as_bytes();
            !b.is_empty() && b.len() <= 48 && b[0].is_ascii_uppercase() && b.iter().all(u8::is_ascii_alphanumeric)
        }
        Kind::Theme => is_slug(id, 48),
    }
}

/// A file the manifest names: a package path of one of `exts`, which must be in the package.
fn file_ref(p: &mut Problems, path: &str, value: Option<&Value>, exts: &[&str], files: &Files) -> Option<String> {
    let s = pattern(
        p,
        path,
        value,
        |s| crate::archive::check_path(s).is_ok() && s.rsplit_once('.').is_some_and(|(_, e)| exts.contains(&e)),
        &format!("a path in the package to a .{} file", exts.join(", .")),
    )?;
    if !files.iter().any(|(f, _)| *f == s) {
        p.add(path, format!("names {s}, which is not in the package"));
        return None;
    }
    Some(s)
}

const HEADER: [&str; 11] =
    ["apiVersion", "id", "title", "description", "version", "minAppVersion", "author", "homepage", "license", "icon", "tags"];

/// Check `widget.json` or `theme.json` among `files`.
pub fn check(kind: Kind, files: &Files, options: &Options) -> Result<Manifest, Vec<String>> {
    let mut p = Problems(Vec::new());
    let bytes = files.iter().find(|(f, _)| f == kind.file()).map(|(_, b)| b).ok_or_else(|| vec![format!("there is no {}", kind.file())])?;
    let json: Value = serde_json::from_slice(bytes).map_err(|e| vec![format!("{} is not JSON: {e}", kind.file())])?;
    let own: &[&str] = match kind {
        Kind::Widget => &[
            "permissions",
            "category",
            "view",
            "size",
            "views",
            "reads",
            "fast",
            "settings",
            "sources",
            "data",
            "actions",
            "connector",
            "images",
            "streams",
            "media",
            "snmp",
            "displayName",
        ],
        Kind::Theme => &["permissions", "look", "pack"],
    };
    let allowed: Vec<&str> = HEADER.iter().chain(own).copied().collect();
    let required: &[&str] = match kind {
        Kind::Widget => &["apiVersion", "id", "title", "version", "view", "size"],
        Kind::Theme => &["apiVersion", "id", "title", "version", "look"],
    };
    let Some(m) = object(&mut p, "", &json, &allowed, required) else {
        return Err(p.0);
    };

    if m.get("apiVersion").is_some_and(|v| v.as_u64() != Some(1)) {
        p.add("apiVersion", "must be 1");
    }
    let id = m.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
    if m.contains_key("id") {
        let third_party = is_package_id(kind, &id);
        if !(third_party || options.bundled && is_bundled_id(kind, &id)) {
            p.add("id", format!("must be {}<publisher>.<name>, each part lowercase letters, digits and '-'", kind.prefix()));
        }
        if let Some(publisher) = publisher_of(kind, &id).filter(|_| third_party) {
            if RESERVED_PUBLISHERS.contains(&publisher) && !options.bundled {
                p.add("id", format!("the publisher {publisher} is reserved"));
            }
        }
    }
    let title = text(&mut p, "title", m.get("title"), 1, 60).unwrap_or_default();
    text(&mut p, "description", m.get("description"), 0, 300);
    text(&mut p, "author", m.get("author"), 1, 80);
    let version = pattern(&mut p, "version", m.get("version"), is_version, "a version such as 1.0.0").unwrap_or_default();
    let min_app_version = pattern(&mut p, "minAppVersion", m.get("minAppVersion"), is_version, "a version such as 1.5.0");
    pattern(
        &mut p,
        "homepage",
        m.get("homepage"),
        |s| s.starts_with("https://") && s.len() <= 200 && !s.chars().any(char::is_whitespace),
        "an https:// URL",
    );
    pattern(
        &mut p,
        "license",
        m.get("license"),
        |s| !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b" .-+()".contains(&b)),
        "an SPDX expression such as MIT",
    );
    if let Some(icon) = file_ref(&mut p, "icon", m.get("icon"), &["svg", "png", "webp"], files) {
        if files.iter().any(|(f, b)| *f == icon && b.len() > 256 * 1024) {
            p.add("icon", "must be at most 256 KiB");
        }
    }
    for (i, tag) in array(&mut p, "tags", m.get("tags"), 8).iter().enumerate() {
        pattern(&mut p, &format!("tags[{i}]"), Some(tag), |s| is_slug(s, 24), "1–24 lowercase letters, digits or '-'");
    }
    let known: &[&str] = match kind {
        Kind::Widget => &WIDGET_PERMISSIONS,
        Kind::Theme => &THEME_PERMISSIONS,
    };
    let mut permissions = Vec::new();
    for (i, perm) in array(&mut p, "permissions", m.get("permissions"), 16).iter().enumerate() {
        if let Some(name) =
            pattern(&mut p, &format!("permissions[{i}]"), Some(perm), |s| known.contains(&s), &format!("one of {}", known.join(", ")))
        {
            if permissions.contains(&name) {
                p.add(&format!("permissions[{i}]"), "is listed twice");
            } else {
                permissions.push(name);
            }
        }
    }

    let (widget, theme) = match kind {
        Kind::Widget => (Some(check_widget(&mut p, m, files, &permissions, options)), None),
        Kind::Theme => (None, Some(check_theme(&mut p, m, files, &permissions))),
    };
    if !p.0.is_empty() {
        return Err(p.0);
    }
    Ok(Manifest { kind, id, title, version, min_app_version, permissions, widget, theme, json })
}

fn check_widget(p: &mut Problems, m: &Map<String, Value>, files: &Files, permissions: &[String], options: &Options) -> Widget {
    let mut w = Widget::default();
    let has = |perm: &str| permissions.iter().any(|x| x == perm);
    if let Some(category) = m.get("category") {
        // One of `CATEGORIES` sits beside the built-ins; any other name makes its own group.
        text(p, "category", Some(category), 1, 24);
    }
    if let Some(view) = m.get("view").and_then(|v| object(p, "view", v, &["recipe", "script", "css", "component"], &[])) {
        let modes = ["recipe", "script", "component"].iter().filter(|k| view.contains_key(**k)).count();
        if modes != 1 {
            p.add("view", "must name exactly one of recipe, script or component");
        } else if view.contains_key("recipe") {
            if view.contains_key("css") {
                p.add("view.css", "goes with a script, not a recipe");
            }
            w.view = file_ref(p, "view.recipe", view.get("recipe"), &["json"], files).map(View::Recipe);
        } else if view.contains_key("script") {
            let script = file_ref(p, "view.script", view.get("script"), &["js"], files);
            let css = file_ref(p, "view.css", view.get("css"), &["css"], files);
            w.view = script.map(|script| View::Script { script, css });
        } else if !options.bundled {
            p.add("view.component", "is for the app's own widgets; use recipe or script");
        } else {
            w.view = pattern(p, "view.component", view.get("component"), |s| !s.is_empty() && s.len() <= 128, "a component path")
                .map(View::Component);
        }
    }
    if let Some(size) = m.get("size").and_then(|v| object(p, "size", v, &["default", "min", "max"], &["default", "min"])) {
        let cell = |p: &mut Problems, key: &str| -> Option<(u64, u64)> {
            let v = size.get(key)?;
            match v.as_array().map(|a| a.iter().map(Value::as_u64).collect::<Vec<_>>()) {
                Some(a) if a.len() == 2 && a.iter().all(|n| n.is_some_and(|n| (1..=12).contains(&n))) => Some((a[0]?, a[1]?)),
                _ => {
                    p.add(&format!("size.{key}"), "must be [cols, rows], each 1–12");
                    None
                }
            }
        };
        let (default, min, max) = (cell(p, "default"), cell(p, "min"), cell(p, "max"));
        if let (Some(d), Some(mn)) = (default, min) {
            if mn.0 > d.0 || mn.1 > d.1 {
                p.add("size.min", "must not be larger than size.default");
            }
        }
        if let (Some(d), Some(mx)) = (default, max) {
            if mx.0 < d.0 || mx.1 < d.1 {
                p.add("size.max", "must not be smaller than size.default");
            }
        }
    }
    let mut view_ids = Vec::new();
    for (i, v) in array(p, "views", m.get("views"), 8).iter().enumerate() {
        let path = format!("views[{i}]");
        if let Some(o) = object(p, &path, v, &["id", "label"], &["id", "label"]) {
            if let Some(id) = pattern(p, &join(&path, "id"), o.get("id"), |s| is_slug(s, 24), "1–24 lowercase letters, digits or '-'") {
                if view_ids.contains(&id) {
                    p.add(&join(&path, "id"), "is used twice");
                }
                view_ids.push(id);
            }
            text(p, &join(&path, "label"), o.get("label"), 1, 40);
        }
    }
    for (i, r) in array(p, "reads", m.get("reads"), 16).iter().enumerate() {
        let ok = |s: &str| {
            (2..=64).contains(&s.len()) && s.ends_with('.') && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        };
        if let Some(prefix) = pattern(p, &format!("reads[{i}]"), Some(r), ok, "a sensor key prefix ending in '.', such as libre.gpu.") {
            if !w.reads.contains(&prefix) {
                w.reads.push(prefix);
            }
        }
    }
    w.fast = boolean(p, "fast", m.get("fast"));
    check_settings(p, m.get("settings"), &w.reads, &has);
    if let Some(sources) = m.get("sources") {
        w.snmp = check_sources(p, sources, &mut w.auths);
    }
    let routes = |p: &mut Problems, w: &Widget, field: &str| {
        if w.auths.is_empty() && m.contains_key(field) {
            p.add(field, "needs sources: routes are relative to a connection");
        }
    };
    let mut ids = Vec::new();
    for (i, d) in array(p, "data", m.get("data"), 16).iter().enumerate() {
        let path = format!("data[{i}]");
        if let Some(o) = object(p, &path, d, &["id", "path", "every"], &["id", "path", "every"]) {
            route_id(p, &join(&path, "id"), o.get("id"), &mut ids);
            route(p, &join(&path, "path"), o.get("path"));
            int(p, &join(&path, "every"), o.get("every"), 2, 3600);
        }
    }
    routes(p, &w, "data");
    let mut action_ids = Vec::new();
    for (i, a) in array(p, "actions", m.get("actions"), 16).iter().enumerate() {
        let path = format!("actions[{i}]");
        if let Some(o) = object(p, &path, a, &["id", "method", "path", "body"], &["id", "method", "path"]) {
            route_id(p, &join(&path, "id"), o.get("id"), &mut action_ids);
            let method =
                pattern(p, &join(&path, "method"), o.get("method"), |s| ["POST", "PUT", "DELETE"].contains(&s), "POST, PUT or DELETE");
            let route = route(p, &join(&path, "path"), o.get("path"));
            if let (Some(method), Some(route)) = (method, route) {
                w.actions.push((method, route));
            }
        }
    }
    routes(p, &w, "actions");
    if let Some(c) = m.get("connector").and_then(|v| object(p, "connector", v, &["entry", "hosts", "storage", "commands"], &["entry"])) {
        w.connector = true;
        file_ref(p, "connector.entry", c.get("entry"), &["js"], files);
        for (i, h) in array(p, "connector.hosts", c.get("hosts"), 8).iter().enumerate() {
            if let Some(origin) =
                pattern(p, &format!("connector.hosts[{i}]"), Some(h), is_origin, "a bare origin such as https://api.example.com")
            {
                if !w.hosts.contains(&origin) {
                    w.hosts.push(origin);
                }
            }
        }
        int(p, "connector.storage", c.get("storage"), 0, 1024 * 1024);
        for (i, cmd) in array(p, "connector.commands", c.get("commands"), 16).iter().enumerate() {
            let ok = |s: &str| {
                let b = s.as_bytes();
                !b.is_empty()
                    && b.len() <= 32
                    && b[0].is_ascii_lowercase()
                    && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
            };
            pattern(p, &format!("connector.commands[{i}]"), Some(cmd), ok, "a command name of lowercase letters, digits and '-'");
        }
        if m.contains_key("data") {
            p.add("data", "is not polled when there is a connector: fetch it in the connector");
        }
    }
    for (i, pat) in array(p, "images", m.get("images"), 16).iter().enumerate() {
        let ok = |s: &str| {
            !s.is_empty()
                && s.len() <= 200
                && !s.contains("..")
                && !s.chars().any(|c| c.is_whitespace() || c == '\\')
                && (!s.contains("://") || s.starts_with("https://"))
        };
        if let Some(image) = pattern(p, &format!("images[{i}]"), Some(pat), ok, "a route pattern such as api/covers/*.jpg") {
            w.images.push(image);
        }
    }
    if !w.images.is_empty() && !has("images") {
        p.add("images", "needs the images permission");
    }
    // a picture by URL comes from one of the connector's hosts, never anywhere else
    for (i, image) in w.images.clone().iter().enumerate() {
        if let Some(rest) = image.strip_prefix("https://") {
            let origin = format!("https://{}", rest.split('/').next().unwrap_or(""));
            if !w.hosts.contains(&origin) {
                p.add(&format!("images[{i}]"), format!("{origin} isn't one of connector.hosts"));
            }
        }
    }
    for (i, s) in array(p, "streams", m.get("streams"), 8).iter().enumerate() {
        let path = format!("streams[{i}]");
        let Some(o) = object(p, &path, s, &["id", "path", "transport"], &["id", "path"]) else { continue };
        let id_ok = |s: &str| {
            let b = s.as_bytes();
            !b.is_empty() && b.len() <= 32 && b[0].is_ascii_lowercase() && b.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'-')
        };
        let id = pattern(p, &join(&path, "id"), o.get("id"), id_ok, "an id of lowercase letters, digits and '-'");
        let route = route(p, &join(&path, "path"), o.get("path"));
        let transport = match o.get("transport") {
            None => Some("http".to_string()),
            v => pattern(p, &join(&path, "transport"), v, |s| s == "http" || s == "websocket", "http or websocket"),
        };
        if let (Some(id), Some(route), Some(transport)) = (id, route, transport) {
            if w.streams.iter().any(|(x, _, _)| *x == id) {
                p.add(&join(&path, "id"), "is used twice");
            }
            w.streams.push((id, route, transport));
        }
    }
    for (i, pat) in array(p, "media", m.get("media"), 16).iter().enumerate() {
        let ok = |s: &str| {
            let rest = s.strip_prefix("https://").map_or(s, |r| r.split_once('/').map_or("", |(_, path)| path));
            !rest.is_empty()
                && s.len() <= 200
                && !s.contains("..")
                && (s.starts_with("https://") || !s.contains("://"))
                && !rest.starts_with('/')
                && !s.chars().any(|c| c.is_whitespace() || c == '\\')
        };
        let rule = "a route pattern such as api/clips/*.mp4, or an https:// one on a connector host";
        if let Some(media) = pattern(p, &format!("media[{i}]"), Some(pat), ok, rule) {
            if let Some(rest) = media.strip_prefix("https://") {
                let origin = format!("https://{}", rest.split('/').next().unwrap_or(""));
                if !w.hosts.contains(&origin) {
                    p.add(&format!("media[{i}]"), format!("{origin} isn't one of connector.hosts"));
                }
            }
            w.media.push(media);
        }
    }
    // a file on a connector host needs no connection; streams and the rest of media do
    let on_connection =
        m.get("media").and_then(Value::as_array).is_some_and(|l| l.iter().any(|x| !x.as_str().is_some_and(|x| x.starts_with("https://"))));
    if (m.contains_key("streams") || on_connection) && !m.contains_key("sources") {
        p.add("streams", "streams and media come from the connection: the widget needs sources");
    }
    if !w.streams.is_empty() && !has("stream") {
        p.add("streams", "needs the stream permission");
    }
    if !w.media.is_empty() && !has("media") {
        p.add("media", "needs the media permission");
    }
    if w.view.is_some() && matches!(w.view, Some(View::Recipe(_))) && w.connector {
        // A recipe reads sensors and data routes; a connector's emits go to a script.
        p.add("connector", "goes with a script view; a recipe reads sensors and data routes");
    }
    check_snmp(p, m, &mut w, &has);
    if let Some(d) = m.get("displayName").and_then(|v| object(p, "displayName", v, &["serverField"], &["serverField"])) {
        let ok = |s: &str| {
            let parts: Vec<&str> = s.split('.').collect();
            parts.len() <= 6
                && parts
                    .iter()
                    .all(|x| (1..=64).contains(&x.len()) && x.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'))
        };
        pattern(p, "displayName.serverField", d.get("serverField"), ok, "a dot path of up to 6 names, such as system.name");
        if !m.contains_key("sources") {
            p.add("displayName", "names a connection's own name: the widget needs sources");
        }
    }
    w
}

/// `snmp` and an SNMP widget's rules: its connections are agents read by `connector.snmp` (never HTTP), within `snmp.oids`.
fn check_snmp(p: &mut Problems, m: &Map<String, Value>, w: &mut Widget, has: &dyn Fn(&str) -> bool) {
    if let Some(o) = m.get("snmp").and_then(|v| object(p, "snmp", v, &["oids"], &["oids"])) {
        let list = o.get("oids").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
        if !(1..=crate::snmp::MAX_SUBTREES).contains(&list.len()) {
            p.add("snmp.oids", format!("must list 1–{} OID subtrees", crate::snmp::MAX_SUBTREES));
        }
        for (i, oid) in list.iter().take(crate::snmp::MAX_SUBTREES).enumerate() {
            let ok = |s: &str| crate::snmp::parse(s).is_some_and(|a| a.len() >= crate::snmp::MIN_ARCS) && !s.starts_with('.');
            let rule = "a dotted OID subtree of at least 6 arcs, such as 1.3.6.1.2.1.1";
            if let Some(text) = pattern(p, &format!("snmp.oids[{i}]"), Some(oid), ok, rule) {
                if w.snmp_oids.contains(&text) {
                    p.add(&format!("snmp.oids[{i}]"), "is listed twice");
                } else {
                    w.snmp_oids.push(text);
                }
            }
        }
        if !has("snmp") {
            p.add("snmp", "needs the snmp permission");
        }
        if !w.snmp {
            p.add("snmp", "goes with sources.protocol \"snmp\"");
        }
    } else if has("snmp") {
        p.add("permissions", "snmp needs snmp.oids: the OID subtrees the widget reads");
    }
    if !w.snmp {
        return;
    }
    if !m.contains_key("snmp") {
        p.add("snmp", "is required for an SNMP widget: the OID subtrees its connector reads");
    }
    if !w.connector {
        p.add("connector", "is required for an SNMP widget: its connector reads the device with connector.snmp");
    }
    // these are HTTP on the connection; an SNMP agent answers none of them
    for field in ["data", "actions", "streams"] {
        if m.contains_key(field) {
            p.add(field, "is HTTP on the connection, and an SNMP widget's connection is an agent: read it in the connector");
        }
    }
    if w.images.iter().any(|i| !i.starts_with("https://")) {
        p.add("images", "a route on the connection is HTTP; an SNMP widget's pictures come from connector.hosts only");
    }
    if w.media.iter().any(|i| !i.starts_with("https://")) {
        p.add("media", "a route on the connection is HTTP; an SNMP widget's files come from connector.hosts only");
    }
}

fn is_origin(s: &str) -> bool {
    let Some(rest) = s.strip_prefix("https://").or_else(|| s.strip_prefix("http://")) else {
        return false;
    };
    let (host, port) = match rest.rsplit_once(':') {
        Some((h, port)) => (h, Some(port)),
        None => (rest, None),
    };
    !host.is_empty()
        && host.len() <= 253
        && host.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
        && port.is_none_or(|p| !p.is_empty() && p.len() <= 5 && p.bytes().all(|b| b.is_ascii_digit()))
}

fn route_id(p: &mut Problems, path: &str, value: Option<&Value>, seen: &mut Vec<String>) {
    let ok = |s: &str| {
        let b = s.as_bytes();
        !b.is_empty()
            && b.len() <= 32
            && b[0].is_ascii_alphabetic()
            && b.iter().all(|c| c.is_ascii_alphanumeric() || *c == b'-' || *c == b'_')
    };
    if let Some(id) = pattern(p, path, value, ok, "an id of letters, digits, '-' and '_'") {
        if seen.contains(&id) {
            p.add(path, "is used twice");
        }
        seen.push(id);
    }
}

/// A route relative to the connection's address: no leading `/`, no `..`, no scheme, placeholders `{name}` well formed.
fn route(p: &mut Problems, path: &str, value: Option<&Value>) -> Option<String> {
    let ok = |s: &str| {
        !s.is_empty()
            && s.len() <= 400
            && !s.starts_with('/')
            && !s.contains("..")
            && !s.contains("://")
            && !s.chars().any(|c| c.is_whitespace() || c.is_control() || c == '\\' || c == '#')
            && placeholders_ok(s)
    };
    pattern(p, path, value, ok, "a route relative to the connection, such as api/v1/status (no leading /)")
}

fn placeholders_ok(s: &str) -> bool {
    let mut rest = s;
    while let Some(open) = rest.find('{') {
        let Some(close) = rest[open..].find('}') else {
            return false;
        };
        let name = &rest[open + 1..open + close];
        if name.is_empty() || name.len() > 32 || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
            return false;
        }
        rest = &rest[open + close + 1..];
    }
    !rest.contains('}')
}

fn check_settings(p: &mut Problems, value: Option<&Value>, reads: &[String], has: &dyn Fn(&str) -> bool) {
    let mut ids = Vec::new();
    for (i, s) in array(p, "settings", value, 24).iter().enumerate() {
        let path = format!("settings[{i}]");
        let Some(kind) = s.get("type").and_then(Value::as_str) else {
            p.add(&join(&path, "type"), "is required: text, number, toggle, choice, multi, color or sensor");
            continue;
        };
        let extra: &[&str] = match kind {
            "text" => &["maxLength", "placeholder"],
            "number" => &["min", "max", "step"],
            "toggle" | "color" => &[],
            "choice" | "multi" => &["options", "dynamic"],
            "sensor" => &["prefix"],
            _ => {
                p.add(&join(&path, "type"), "must be text, number, toggle, choice, multi, color or sensor");
                continue;
            }
        };
        let allowed: Vec<&str> = ["id", "label", "type", "default", "help", "role"].iter().chain(extra).copied().collect();
        let Some(o) = object(p, &path, s, &allowed, &["id", "label", "type"]) else {
            continue;
        };
        let id_ok = |s: &str| {
            let b = s.as_bytes();
            !b.is_empty() && b.len() <= 32 && b[0].is_ascii_lowercase() && b.iter().all(u8::is_ascii_alphanumeric)
        };
        if let Some(id) = pattern(p, &join(&path, "id"), o.get("id"), id_ok, "a camelCase id starting with a lowercase letter") {
            if ids.contains(&id) {
                p.add(&join(&path, "id"), "is used twice");
            }
            ids.push(id);
        }
        text(p, &join(&path, "label"), o.get("label"), 1, 40);
        text(p, &join(&path, "help"), o.get("help"), 0, 240);
        match o.get("role").and_then(Value::as_str) {
            None if o.contains_key("role") => p.add(&join(&path, "role"), "must be place or host"),
            None => {}
            Some("place") if !has("weather") => p.add(&join(&path, "role"), "place needs the weather permission"),
            Some("host") if !has("ping") => p.add(&join(&path, "role"), "host needs the ping permission"),
            Some("place" | "host") if kind != "text" => p.add(&join(&path, "role"), "goes on a text setting"),
            Some("place" | "host") => {}
            Some(_) => p.add(&join(&path, "role"), "must be place or host"),
        }
        let default = o.get("default");
        match kind {
            "text" => {
                let max = int(p, &join(&path, "maxLength"), o.get("maxLength"), 1, 1024).unwrap_or(1024) as usize;
                text(p, &join(&path, "placeholder"), o.get("placeholder"), 0, 120);
                if default.is_some_and(|d| !d.as_str().is_some_and(|s| s.chars().count() <= max)) {
                    p.add(&join(&path, "default"), format!("must be text of at most {max} characters"));
                }
            }
            "number" => {
                for key in ["min", "max", "step"] {
                    if o.get(key).is_some_and(|v| !v.is_number()) {
                        p.add(&join(&path, key), "must be a number");
                    }
                }
                if default.is_some_and(|d| !d.is_number()) {
                    p.add(&join(&path, "default"), "must be a number");
                }
            }
            "toggle" => {
                if default.is_some_and(|d| !d.is_boolean()) {
                    p.add(&join(&path, "default"), "must be true or false");
                }
            }
            "color" => {
                if default
                    .is_some_and(|d| !d.as_str().is_some_and(|s| s.starts_with('#') && (s.len() == 4 || s.len() == 7 || s.len() == 9)))
                {
                    p.add(&join(&path, "default"), "must be a hex color such as #4af or #44aaff");
                }
            }
            "choice" | "multi" => {
                // a dynamic setting's options come from the widget (widget.offer): the manifest's, if any, are what shows before
                let dynamic = match o.get("dynamic") {
                    None => false,
                    Some(Value::Bool(b)) => *b,
                    Some(_) => {
                        p.add(&join(&path, "dynamic"), "must be true or false");
                        false
                    }
                };
                let options = array(p, &join(&path, "options"), o.get("options"), 24);
                if options.len() < 2 && !dynamic {
                    p.add(&join(&path, "options"), "must hold 2–24 options");
                }
                let mut values = Vec::new();
                for (j, opt) in options.iter().enumerate() {
                    let op = format!("{path}.options[{j}]");
                    if let Some(oo) = object(p, &op, opt, &["value", "label"], &["value", "label"]) {
                        let ok = |s: &str| {
                            (1..=128).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"._:@/-".contains(&b))
                        };
                        if let Some(v) = pattern(p, &join(&op, "value"), oo.get("value"), ok, "1–128 letters, digits or . _ : @ / -") {
                            if values.contains(&v) {
                                p.add(&join(&op, "value"), "is used twice");
                            }
                            values.push(v);
                        }
                        text(p, &join(&op, "label"), oo.get("label"), 1, 60);
                    }
                }
                let known = |v: &Value| v.as_str().is_some_and(|s| values.iter().any(|x| x == s));
                let ok = match (kind, default) {
                    (_, None) => true,
                    ("choice", Some(d)) if dynamic => d.is_string(),
                    (_, Some(Value::Array(items))) if dynamic => items.iter().all(Value::is_string),
                    ("choice", Some(d)) => known(d),
                    (_, Some(Value::Array(items))) => items.iter().all(|v| known(v) || v.as_str() == Some("*")),
                    _ => false,
                };
                if !ok {
                    p.add(&join(&path, "default"), "must be one of the options' values");
                }
            }
            "sensor" => {
                if let Some(prefix) = o.get("prefix") {
                    let under = |s: &str| reads.iter().any(|r| s.starts_with(r.as_str()));
                    pattern(p, &join(&path, "prefix"), Some(prefix), under, "a prefix under one of reads");
                } else if reads.is_empty() {
                    p.add(&path, "a sensor setting needs reads");
                }
                if default.is_some_and(|d| !d.is_string()) {
                    p.add(&join(&path, "default"), "must be a sensor key");
                }
            }
            _ => {}
        }
    }
}

fn check_auth(p: &mut Problems, path: &str, value: &Value) -> Option<Auth> {
    match value {
        Value::String(s) => match s.as_str() {
            "none" => Some(Auth::None),
            "bearer" => Some(Auth::Bearer),
            "basic" => Some(Auth::Basic),
            "snmp-community" => Some(Auth::SnmpCommunity),
            "snmp-usm" => Some(Auth::SnmpUsm),
            _ => {
                p.add(path, AUTH_FORMS);
                None
            }
        },
        Value::Object(o) if o.contains_key("header") => {
            object(p, path, value, &["header", "format"], &["header"])?;
            let reserved = ["host", "cookie", "content-length", "transfer-encoding", "connection", "upgrade", "te", "proxy-authorization"];
            let ok = |s: &str| {
                (1..=64).contains(&s.len())
                    && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
                    && !reserved.contains(&s.to_ascii_lowercase().as_str())
            };
            let header = pattern(p, &join(path, "header"), o.get("header"), ok, "a header name, not one the app sets itself")?;
            if let Some(f) = o.get("format") {
                pattern(
                    p,
                    &join(path, "format"),
                    Some(f),
                    |s| s.contains("{key}") && s.len() <= 120 && !s.chars().any(char::is_control),
                    "text with {key}",
                );
            }
            Some(Auth::Header(header))
        }
        Value::Object(o) if o.contains_key("query") => {
            object(p, path, value, &["query"], &["query"])?;
            let ok = |s: &str| (1..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
            pattern(p, &join(path, "query"), o.get("query"), ok, "a query parameter name").map(Auth::Query)
        }
        Value::Object(o) if o.contains_key("login") => {
            object(p, path, value, &["login"], &["login"])?;
            let lp = join(path, "login");
            let l = object(p, &lp, &o["login"], &["path", "body", "fields", "session"], &["path", "fields", "session"])?;
            let route = route(p, &join(&lp, "path"), l.get("path"))?;
            if let Some(b) = l.get("body") {
                pattern(p, &join(&lp, "body"), Some(b), |s| s == "form" || s == "json", "form or json");
            }
            match l.get("fields").and_then(Value::as_object) {
                Some(f) if !f.is_empty() && f.len() <= 8 && f.values().all(Value::is_string) => {}
                _ => p.add(&join(&lp, "fields"), "must map 1–8 field names to text such as {user} or {key}"),
            }
            match l.get("session") {
                Some(Value::String(s)) if s == "cookie" => {}
                Some(v @ Value::Object(_)) => {
                    let sp = join(&lp, "session");
                    if let Some(s) = object(p, &sp, v, &["token", "header", "format"], &["token"]) {
                        pattern(
                            p,
                            &join(&sp, "token"),
                            s.get("token"),
                            |t| t.starts_with('/') && t.len() <= 120,
                            "a JSON pointer such as /access",
                        );
                    }
                }
                _ => p.add(&join(&lp, "session"), "must be cookie or {token}"),
            }
            Some(Auth::Login(route))
        }
        Value::Object(o) if o.contains_key("headers") => {
            object(p, path, value, &["headers"], &["headers"])?;
            let names = check_header_map(
                p,
                &join(path, "headers"),
                o.get("headers"),
                |t| t.contains("{key}") || t.contains("{user}"),
                "text with {key} or {user}",
            )?;
            Some(Auth::Headers(names))
        }
        Value::Object(o) if o.contains_key("file") => {
            object(p, path, value, &["file"], &["file"])?;
            let fp = join(path, "file");
            let f = object(p, &fp, &o["file"], &["path", "origin", "headers"], &["path", "origin", "headers"])?;
            let path_ok = |s: &str| {
                s.len() <= 200
                    && s.strip_prefix("~/").is_some_and(|rest| {
                        rest.split('/').all(|seg| {
                            !seg.is_empty()
                                && seg != "."
                                && seg != ".."
                                && seg.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                        })
                    })
            };
            let file =
                pattern(p, &join(&fp, "path"), f.get("path"), path_ok, "a file under the home folder, such as ~/.app/credentials.json");
            let origin = pattern(
                p,
                &join(&fp, "origin"),
                f.get("origin"),
                |s| is_origin(s) && s.starts_with("https://"),
                "an https origin such as https://api.example.com",
            );
            // fixed values (an API version header) go with the file's: at least one header reads the file
            let fixed_or_pointer = |t: &str| !t.contains("{key}") && !t.contains("{user}");
            check_header_map(
                p,
                &join(&fp, "headers"),
                f.get("headers"),
                fixed_or_pointer,
                "fixed text or text with a {/json/pointer} into the file",
            )?;
            let reads = f
                .get("headers")
                .and_then(Value::as_object)
                .is_some_and(|m| m.values().any(|v| v.as_str().is_some_and(|t| t.contains("{/"))));
            if !reads {
                p.add(&join(&fp, "headers"), "must read the file: one header holds a {/json/pointer}");
                return None;
            }
            Some(Auth::File { path: file?, origin: origin? })
        }
        _ => {
            p.add(path, AUTH_FORMS);
            None
        }
    }
}

const AUTH_FORMS: &str = "must be none, bearer, basic, snmp-community, snmp-usm, {header}, {headers}, {query}, {login} or {file}";

/// A map of 1–4 header names to templates: the names, when every one is fine.
fn check_header_map(
    p: &mut Problems,
    path: &str,
    value: Option<&Value>,
    template_ok: impl Fn(&str) -> bool,
    rule: &str,
) -> Option<Vec<String>> {
    let reserved = ["host", "cookie", "content-length", "transfer-encoding", "connection", "upgrade", "te", "proxy-authorization"];
    let Some(map) = value.and_then(Value::as_object).filter(|m| (1..=4).contains(&m.len())) else {
        p.add(path, "must map 1–4 header names to their text");
        return None;
    };
    let mut names = Vec::new();
    let mut fine = true;
    for (name, template) in map {
        let name_ok = (1..=64).contains(&name.len())
            && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            && !reserved.contains(&name.to_ascii_lowercase().as_str());
        if !name_ok {
            p.add(path, format!("{name}: must be a header name, not one the app sets itself"));
            fine = false;
        }
        let ok = template.as_str().is_some_and(|t| t.len() <= 200 && !t.chars().any(char::is_control) && template_ok(t));
        if !ok {
            p.add(&join(path, name), format!("must be {rule}"));
            fine = false;
        }
        names.push(name.clone());
    }
    fine.then_some(names)
}

fn check_setup(p: &mut Problems, path: &str, value: Option<&Value>) {
    let Some(v) = value else {
        return;
    };
    let Some(s) = object(p, path, v, &["intro", "steps", "link", "address", "username", "credential", "privacy", "name"], &[]) else {
        return;
    };
    text(p, &join(path, "intro"), s.get("intro"), 0, 300);
    for (i, step) in array(p, &join(path, "steps"), s.get("steps"), 6).iter().enumerate() {
        text(p, &format!("{path}.steps[{i}]"), Some(step), 1, 240);
    }
    if let Some(l) = s.get("link").and_then(|v| object(p, &join(path, "link"), v, &["label", "url"], &["label", "url"])) {
        text(p, &join(path, "link.label"), l.get("label"), 1, 60);
        pattern(p, &join(path, "link.url"), l.get("url"), |u| u.starts_with("https://") && u.len() <= 300, "an https:// URL");
    }
    for field in ["address", "username", "credential", "privacy", "name"] {
        let Some(v) = s.get(field) else {
            continue;
        };
        if field == "name" && v == &Value::Bool(false) {
            continue;
        }
        let fp = join(path, field);
        let allowed: &[&str] =
            if field == "credential" { &["label", "placeholder", "hint", "optional"] } else { &["label", "placeholder", "hint"] };
        if let Some(f) = object(p, &fp, v, allowed, &[]) {
            text(p, &join(&fp, "label"), f.get("label"), 1, 40);
            text(p, &join(&fp, "placeholder"), f.get("placeholder"), 0, 120);
            text(p, &join(&fp, "hint"), f.get("hint"), 0, 240);
            boolean(p, &join(&fp, "optional"), f.get("optional"));
        }
    }
}

/// `sources`, its auths added to `auths`: whether its protocol is SNMP.
fn check_sources(p: &mut Problems, value: &Value, auths: &mut Vec<Auth>) -> bool {
    let allowed = ["min", "max", "auth", "test", "types", "setup", "address", "protocol"];
    let Some(s) = object(p, "sources", value, &allowed, &["auth"]) else {
        return false;
    };
    let min = int(p, "sources.min", s.get("min"), 0, 4).unwrap_or(1);
    let max = int(p, "sources.max", s.get("max"), 1, 20).unwrap_or(1);
    if min > max {
        p.add("sources.min", "must not be more than sources.max");
    }
    let snmp = match s.get("protocol") {
        None => false,
        v => pattern(p, "sources.protocol", v, |x| x == "http" || x == "snmp", "http or snmp").as_deref() == Some("snmp"),
    };
    let mut add = |a: Option<Auth>| {
        if let Some(a) = &a {
            if !auths.contains(a) {
                auths.push(a.clone());
            }
        }
        a
    };
    // each auth as written, with where it is: an SNMP widget takes the SNMP auths only, and no other widget takes them
    let mut written: Vec<(String, Auth)> = Vec::new();
    let widget_auth = s.get("auth").and_then(|a| add(check_auth(p, "sources.auth", a)));
    if let Some(a) = &widget_auth {
        written.push(("sources.auth".into(), a.clone()));
    }
    for (i, t) in array(p, "sources.test", s.get("test"), 4).iter().enumerate() {
        route(p, &format!("sources.test[{i}]"), Some(t));
    }
    if let Some(a) = s.get("address") {
        pattern(p, "sources.address", Some(a), |x| x == "path" || x == "origin", "path or origin");
    }
    let mut ids = Vec::new();
    let mut usm_anywhere = widget_auth == Some(Auth::SnmpUsm);
    for (i, t) in array(p, "sources.types", s.get("types"), 8).iter().enumerate() {
        let tp = format!("sources.types[{i}]");
        let Some(o) = object(p, &tp, t, &["id", "label", "auth", "test", "setup"], &["id", "label"]) else {
            continue;
        };
        route_id(p, &join(&tp, "id"), o.get("id"), &mut ids);
        text(p, &join(&tp, "label"), o.get("label"), 1, 40);
        let own = o.get("auth").and_then(|a| add(check_auth(p, &join(&tp, "auth"), a)));
        if let Some(a) = &own {
            written.push((join(&tp, "auth"), a.clone()));
        }
        for (j, t) in array(p, &join(&tp, "test"), o.get("test"), 4).iter().enumerate() {
            route(p, &format!("{tp}.test[{j}]"), Some(t));
        }
        if snmp && o.contains_key("test") {
            p.add(&join(&tp, "test"), "an SNMP connection's Test reads the device's system group: leave test out");
        }
        check_setup(p, &join(&tp, "setup"), o.get("setup"));
        let usm = own.as_ref().or(widget_auth.as_ref()) == Some(&Auth::SnmpUsm);
        usm_anywhere |= usm;
        if !usm && o.get("setup").is_some_and(|x| x.get("privacy").is_some()) {
            p.add(&join(&tp, "setup.privacy"), "is the SNMPv3 privacy passphrase's text: only an snmp-usm connection has one");
        }
    }
    check_setup(p, "sources.setup", s.get("setup"));
    if !usm_anywhere && s.get("setup").is_some_and(|x| x.get("privacy").is_some()) {
        p.add("sources.setup.privacy", "is the SNMPv3 privacy passphrase's text: only an snmp-usm connection has one");
    }
    for (path, a) in &written {
        if snmp && !a.is_snmp() {
            p.add(path, "an SNMP connection's auth is snmp-community or snmp-usm");
        } else if !snmp && a.is_snmp() {
            p.add(path, format!("{} goes with sources.protocol \"snmp\"", a.grant()));
        }
    }
    if snmp {
        if s.contains_key("test") {
            p.add("sources.test", "an SNMP connection's Test reads the device's system group: leave test out");
        }
        if s.contains_key("address") {
            p.add("sources.address", "is how an HTTP address's path is read; an SNMP address is host[:port]");
        }
    }
    snmp
}

fn check_theme(p: &mut Problems, m: &Map<String, Value>, files: &Files, permissions: &[String]) -> Theme {
    let look = file_ref(p, "look", m.get("look"), &["json"], files).unwrap_or_default();
    let pack = file_ref(p, "pack", m.get("pack"), &["json"], files);
    if let Some(pack_path) = &pack {
        let bytes = &files.iter().find(|(f, _)| f == pack_path).expect("file_ref found it").1;
        match serde_json::from_slice::<Value>(bytes) {
            Ok(Value::Object(pack_json)) => {
                // The pack's own files sit under assets/ beside pack.json (src/looks/pack-assets.ts).
                let dir = pack_path.rsplit_once('/').map(|(d, _)| format!("{d}/")).unwrap_or_default();
                let asset = |name: &str| format!("{dir}assets/{name}");
                let needs = |p: &mut Problems, field: &str, perm: &str| {
                    if !permissions.iter().any(|x| x == perm) {
                        p.add("permissions", format!("the pack has {field}, which needs the {perm} permission"));
                    }
                };
                let fonts = pack_json.get("fonts").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
                if !fonts.is_empty() {
                    needs(p, "fonts", "fonts");
                }
                for font in fonts {
                    if let Some(file) = font.get("file").and_then(Value::as_str) {
                        if !files.iter().any(|(f, _)| *f == asset(file)) {
                            p.add("pack", format!("the font file {} is not in the package", asset(file)));
                        }
                    }
                }
                if let Some(script) = pack_json.get("script") {
                    needs(p, "script", "script");
                    if let Some(file) = script.get("file").and_then(Value::as_str) {
                        if !files.iter().any(|(f, _)| *f == asset(file)) {
                            p.add("pack", format!("the script file {} is not in the package", asset(file)));
                        }
                    }
                }
                let stage = pack_json.get("stage");
                let staged =
                    |k: &str| stage.and_then(|s| s.get(k)).is_some_and(|v| v.as_array().is_some_and(|a| !a.is_empty()) || v.is_object());
                if staged("layers") || staged("effects") {
                    needs(p, "stage layers or effects", "stage");
                }
            }
            _ => p.add("pack", "is not a JSON object"),
        }
    }
    if let Some(look_bytes) = files.iter().find(|(f, _)| *f == look).map(|(_, b)| b) {
        if !serde_json::from_slice::<Value>(look_bytes).is_ok_and(|v| v.is_object()) {
            p.add("look", "is not a JSON object");
        }
    }
    Theme { look, pack }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn widget(manifest: Value, extra: &[&str]) -> Result<Manifest, Vec<String>> {
        let mut files: Files = vec![("widget.json".into(), serde_json::to_vec(&manifest).unwrap())];
        files.extend(extra.iter().map(|p| (p.to_string(), b"x".to_vec())));
        check(Kind::Widget, &files, &Options::default())
    }

    fn base() -> Value {
        json!({ "apiVersion": 1, "id": "plugin.alice.gpu", "title": "GPU", "version": "1.0.0",
            "view": { "script": "widget.js" }, "size": { "default": [2, 2], "min": [1, 1] } })
    }

    fn with(changes: Value) -> Value {
        let mut m = base();
        for (k, v) in changes.as_object().unwrap() {
            m[k] = v.clone();
        }
        m
    }

    #[test]
    fn a_minimal_scripted_widget_passes() {
        let m = widget(base(), &["widget.js"]).unwrap();
        assert_eq!((m.kind, m.id.as_str(), m.version.as_str()), (Kind::Widget, "plugin.alice.gpu", "1.0.0"));
        assert_eq!(m.widget.unwrap().view, Some(View::Script { script: "widget.js".into(), css: None }));
    }

    #[test]
    fn unknown_fields_are_refused_with_their_path() {
        let e = widget(with(json!({ "colour": "red", "size": { "default": [2, 2], "min": [1, 1], "maximum": [3, 3] } })), &["widget.js"])
            .unwrap_err();
        assert!(e.contains(&"colour: is not a field this format knows".to_string()), "{e:?}");
        assert!(e.contains(&"size.maximum: is not a field this format knows".to_string()), "{e:?}");
    }

    #[test]
    fn ids_follow_the_namespace_rules() {
        for bad in ["Clock", "plugin.alice", "plugin.Alice.gpu", "theme.alice.gpu", "plugin.alice.gpu.x", "plugin.-a.gpu"] {
            assert!(widget(with(json!({ "id": bad })), &["widget.js"]).is_err(), "{bad}");
        }
        let reserved = widget(with(json!({ "id": "plugin.themely.gpu" })), &["widget.js"]).unwrap_err();
        assert_eq!(reserved, ["id: the publisher themely is reserved"]);
        let bundled = json!({ "apiVersion": 1, "id": "Clock", "title": "Clock", "version": "1.0.0",
            "view": { "component": "src/widgets/clock/Clock.tsx" }, "size": { "default": [2, 1], "min": [1, 1] } });
        let files: Files = vec![("widget.json".into(), serde_json::to_vec(&bundled).unwrap())];
        assert!(check(Kind::Widget, &files, &Options { bundled: true }).is_ok());
        assert!(check(Kind::Widget, &files, &Options::default()).is_err(), "a bare id and a component are the app's own");
    }

    #[test]
    fn named_files_must_exist_and_have_the_right_type() {
        let e = widget(with(json!({ "view": { "script": "main.js", "css": "style.txt" } })), &["widget.js", "style.txt"]).unwrap_err();
        assert!(e.iter().any(|x| x.starts_with("view.script: names main.js")), "{e:?}");
        assert!(e.iter().any(|x| x.starts_with("view.css: must be a path")), "{e:?}");
        let both =
            widget(with(json!({ "view": { "script": "widget.js", "recipe": "recipe.json" } })), &["widget.js", "recipe.json"]).unwrap_err();
        assert_eq!(both, ["view: must name exactly one of recipe, script or component"]);
    }

    #[test]
    fn versions_and_sizes_are_checked() {
        for bad in ["1.0", "01.0.0", "1.0.0-", "1.0.0-way-too-long-prerelease", "v1.0.0", "1234567.0.0"] {
            assert!(widget(with(json!({ "version": bad })), &["widget.js"]).is_err(), "{bad}");
        }
        assert!(widget(with(json!({ "version": "2.10.3-beta.1" })), &["widget.js"]).is_ok());
        let e = widget(with(json!({ "size": { "default": [2, 2], "min": [3, 1] } })), &["widget.js"]).unwrap_err();
        assert_eq!(e, ["size.min: must not be larger than size.default"]);
        assert!(app_runs("1.5.0", "1.5.0") && app_runs("1.6.0-beta.1", "1.5.0") && !app_runs("1.4.0-beta.3", "1.4.0"));
    }

    #[test]
    fn settings_check_their_types_defaults_and_roles() {
        let ok = with(json!({ "reads": ["libre.gpu."], "permissions": ["weather"], "settings": [
            { "id": "units", "label": "Units", "type": "choice", "default": "c", "options": [{ "value": "c", "label": "C" }, { "value": "f", "label": "F" }] },
            { "id": "sensor", "label": "Sensor", "type": "sensor", "prefix": "libre.gpu.temp." },
            { "id": "place", "label": "Place", "type": "text", "role": "place", "maxLength": 80 },
            { "id": "show", "label": "Show", "type": "multi", "default": ["*"], "options": [{ "value": "a", "label": "A" }, { "value": "b", "label": "B" }] }
        ] }));
        widget(ok, &["widget.js"]).unwrap();
        let bad = with(json!({ "settings": [
            { "id": "units", "label": "Units", "type": "choice", "default": "k", "options": [{ "value": "c", "label": "C" }, { "value": "f", "label": "F" }] },
            { "id": "units", "label": "Again", "type": "toggle", "default": "yes" },
            { "id": "host", "label": "Host", "type": "text", "role": "host" },
            { "id": "s", "label": "S", "type": "sensor" },
            { "id": "w", "label": "W", "type": "wheel" }
        ] }));
        let e = widget(bad, &["widget.js"]).unwrap_err();
        for expected in [
            "settings[0].default: must be one of the options' values",
            "settings[1].id: is used twice",
            "settings[1].default: must be true or false",
            "settings[2].role: host needs the ping permission",
            "settings[3]: a sensor setting needs reads",
            "settings[4].type: must be text, number, toggle, choice, multi, color or sensor",
        ] {
            assert!(e.contains(&expected.to_string()), "{expected} in {e:?}");
        }
    }

    #[test]
    fn sources_data_actions_and_connectors_are_checked() {
        let ok = with(json!({
            "sources": { "min": 1, "max": 2, "auth": { "header": "X-Api-Key" }, "test": ["api/v3/system/status"],
                "types": [{ "id": "nzbget", "label": "NZBGet", "auth": "basic" }],
                "setup": { "intro": "Shows the queue.", "steps": ["Copy the API key."], "credential": { "label": "API key" } } },
            "data": [{ "id": "queue", "path": "api/v3/queue?pageSize=20", "every": 5 }],
            "actions": [{ "id": "pause", "method": "POST", "path": "api/v3/queue/{id}/pause" }],
            "images": ["api/v3/mediacover/*/*.jpg"], "permissions": ["images"]
        }));
        let w = widget(ok, &["widget.js"]).unwrap().widget.unwrap();
        assert_eq!(w.auths, [Auth::Header("X-Api-Key".into()), Auth::Basic]);
        assert_eq!(w.actions, [("POST".to_string(), "api/v3/queue/{id}/pause".to_string())]);
        let bad = with(json!({
            "sources": { "auth": { "header": "Cookie" } },
            "data": [{ "id": "q", "path": "/api/queue", "every": 1 }],
            "actions": [{ "id": "go", "method": "GET", "path": "api/{bad name}" }],
            "connector": { "entry": "connector.js", "hosts": ["ftp://x", "https://api.example.com/path"] },
            "images": ["covers/*.jpg"]
        }));
        let e = widget(bad, &["widget.js", "connector.js"]).unwrap_err();
        for expected in [
            "sources.auth.header: must be a header name, not one the app sets itself",
            "data[0].path: must be a route relative to the connection, such as api/v1/status (no leading /)",
            "data[0].every: must be a whole number from 2 to 3600",
            "actions[0].method: must be POST, PUT or DELETE",
            "connector.hosts[0]: must be a bare origin such as https://api.example.com",
            "connector.hosts[1]: must be a bare origin such as https://api.example.com",
            "data: is not polled when there is a connector: fetch it in the connector",
            "images: needs the images permission",
        ] {
            assert!(e.contains(&expected.to_string()), "{expected} in {e:?}");
        }
        let unsourced = widget(with(json!({ "data": [{ "id": "q", "path": "api/q", "every": 5 }] })), &["widget.js"]).unwrap_err();
        assert_eq!(unsourced, ["data: needs sources: routes are relative to a connection"]);
    }

    #[test]
    fn streams_media_host_pictures_and_dynamic_settings() {
        let ok = with(json!({
            "sources": { "auth": "bearer" },
            "connector": { "entry": "connector.js", "hosts": ["https://img.example.com"] },
            "images": ["api/snap/*.jpg", "https://img.example.com/logos/*.png"],
            "streams": [{ "id": "front", "path": "api/live/front", "transport": "websocket" }, { "id": "back", "path": "api/live/back.mp4" }],
            "media": ["api/clips/*.mp4", "https://img.example.com/clips/*.mp4"],
            "permissions": ["images", "stream", "media"],
            "settings": [
                { "id": "team", "label": "Team", "type": "choice", "dynamic": true, "default": "nyy" },
                { "id": "cams", "label": "Cameras", "type": "multi", "dynamic": true, "default": ["front"] }
            ]
        }));
        let w = widget(ok, &["widget.js", "connector.js"]).unwrap().widget.unwrap();
        assert_eq!(w.streams[1], ("back".to_string(), "api/live/back.mp4".to_string(), "http".to_string()));
        assert_eq!(w.media, ["api/clips/*.mp4", "https://img.example.com/clips/*.mp4"]);
        let bad = with(json!({
            "connector": { "entry": "connector.js", "hosts": ["https://img.example.com"] },
            "images": ["https://elsewhere.example.com/x.png"],
            "streams": [{ "id": "Front", "path": "api/live", "transport": "rtsp" }],
            "media": ["/abs/*.mp4"],
            "permissions": ["images"],
            "settings": [{ "id": "team", "label": "Team", "type": "choice", "options": [] }]
        }));
        let e = widget(bad, &["widget.js", "connector.js"]).unwrap_err();
        for expected in [
            "images[0]: https://elsewhere.example.com isn't one of connector.hosts",
            "streams[0].id: must be an id of lowercase letters, digits and '-'",
            "streams[0].transport: must be http or websocket",
            "media[0]: must be a route pattern such as api/clips/*.mp4, or an https:// one on a connector host",
            "streams: streams and media come from the connection: the widget needs sources",
            "settings[0].options: must hold 2–24 options",
        ] {
            assert!(e.contains(&expected.to_string()), "{expected} in {e:?}");
        }
        let unpermitted =
            with(json!({ "sources": { "auth": "bearer" }, "streams": [{ "id": "a", "path": "live" }], "media": ["c/*.mp4"] }));
        let e = widget(unpermitted, &["widget.js"]).unwrap_err();
        assert!(
            e.contains(&"streams: needs the stream permission".to_string()) && e.contains(&"media: needs the media permission".to_string()),
            "{e:?}"
        );
    }

    #[test]
    fn several_headers_and_a_local_sign_in_file_are_auth_forms() {
        let ok = with(json!({ "sources": { "auth": "none", "types": [
            { "id": "alpaca", "label": "Alpaca", "auth": { "headers": { "APCA-API-KEY-ID": "{user}", "APCA-API-SECRET-KEY": "{key}" } } },
            { "id": "claude", "label": "Claude", "auth": { "file": { "path": "~/.claude/.credentials.json", "origin": "https://api.anthropic.com",
                "headers": { "Authorization": "Bearer {/claudeAiOauth/accessToken}", "anthropic-beta": "oauth-2025-04-20" } } } }
        ] } }));
        let m = widget(ok, &["widget.js"]).unwrap();
        let grants = m.widget.unwrap().auths.iter().map(Auth::grant).collect::<Vec<_>>();
        assert!(grants.contains(&"headers:APCA-API-KEY-ID,APCA-API-SECRET-KEY".to_string()), "{grants:?}");
        assert!(grants.contains(&"file:~/.claude/.credentials.json@https://api.anthropic.com".to_string()), "{grants:?}");
        let bad = with(json!({ "sources": { "auth": "none", "types": [
            { "id": "a", "label": "A", "auth": { "headers": { "Cookie": "{key}", "X-Key": "plain" } } },
            { "id": "b", "label": "B", "auth": { "file": { "path": "/etc/passwd", "origin": "http://x.example.com", "headers": { "Authorization": "{key}" } } } },
            { "id": "c", "label": "C", "auth": { "file": { "path": "~/../secret.json", "origin": "https://x.example.com", "headers": { "X": "{/a}" } } } },
            { "id": "d", "label": "D", "auth": { "file": { "path": "~/.d.json", "origin": "https://x.example.com", "headers": { "X": "fixed" } } } }
        ] } }));
        let e = widget(bad, &["widget.js"]).unwrap_err();
        for expected in [
            "sources.types[0].auth.headers: Cookie: must be a header name, not one the app sets itself",
            "sources.types[0].auth.headers.X-Key: must be text with {key} or {user}",
            "sources.types[1].auth.file.path: must be a file under the home folder, such as ~/.app/credentials.json",
            "sources.types[1].auth.file.origin: must be an https origin such as https://api.example.com",
            "sources.types[1].auth.file.headers.Authorization: must be fixed text or text with a {/json/pointer} into the file",
            "sources.types[2].auth.file.path: must be a file under the home folder, such as ~/.app/credentials.json",
            "sources.types[3].auth.file.headers: must read the file: one header holds a {/json/pointer}",
        ] {
            assert!(e.contains(&expected.to_string()), "{expected} in {e:?}");
        }
    }

    fn snmp_widget() -> Value {
        with(json!({
            "sources": { "min": 1, "max": 4, "protocol": "snmp", "auth": "snmp-community",
                "types": [{ "id": "v2c", "label": "SNMP v2c" },
                    { "id": "v3", "label": "SNMP v3", "auth": "snmp-usm", "setup": { "privacy": { "label": "Privacy passphrase" } } }] },
            "snmp": { "oids": ["1.3.6.1.2.1.1", "1.3.6.1.2.1.25", "1.3.6.1.4.1.2021"] },
            "connector": { "entry": "connector.js" },
            "displayName": { "serverField": "system.name" },
            "permissions": ["snmp"]
        }))
    }

    #[test]
    fn an_snmp_widget_reads_its_subtrees_with_the_snmp_auths() {
        let m = widget(snmp_widget(), &["widget.js", "connector.js"]).unwrap();
        let w = m.widget.as_ref().unwrap();
        assert!(w.snmp);
        assert_eq!(w.auths, [Auth::SnmpCommunity, Auth::SnmpUsm]);
        assert_eq!(w.snmp_oids, ["1.3.6.1.2.1.1", "1.3.6.1.2.1.25", "1.3.6.1.4.1.2021"]);
        let grants = crate::grants::of(&m);
        for g in ["permission:snmp", "connection:snmp-community", "connection:snmp-usm", "snmp:1.3.6.1.2.1.1", "snmp:1.3.6.1.4.1.2021"] {
            assert!(grants.contains(&g.to_string()), "{g} in {grants:?}");
        }
        // an update that reads one more subtree adds a grant, so it is held for approval
        let mut more = snmp_widget();
        more["snmp"]["oids"].as_array_mut().unwrap().push(json!("1.3.6.1.2.1.2"));
        let more = crate::grants::of(&widget(more, &["widget.js", "connector.js"]).unwrap());
        assert_eq!(crate::grants::added(&grants, &more), ["snmp:1.3.6.1.2.1.2"]);
    }

    #[test]
    fn an_snmp_widget_refuses_http_parts_and_other_auths() {
        let mut bad = snmp_widget();
        bad["sources"]["auth"] = json!("bearer");
        bad["sources"]["test"] = json!(["api/status"]);
        bad["sources"]["address"] = json!("origin");
        bad["sources"]["types"][0]["test"] = json!(["x"]);
        bad["sources"]["types"][0]["setup"] = json!({ "privacy": { "label": "P" } });
        bad["snmp"] = json!({ "oids": ["1.3.6.1.2", "1.3.6.1.2.1.1", "1.3.6.1.2.1.1", ".1.3.6.1.2.1.25", "iso.3.6.1.2.1"] });
        bad["data"] = json!([{ "id": "q", "path": "api/q", "every": 5 }]);
        bad["actions"] = json!([{ "id": "go", "method": "POST", "path": "api/go" }]);
        bad["images"] = json!(["covers/*.jpg"]);
        bad["permissions"] = json!(["snmp", "images"]);
        bad["displayName"] = json!({ "serverField": "a..b" });
        bad.as_object_mut().unwrap().remove("connector");
        let e = widget(bad, &["widget.js"]).unwrap_err();
        for expected in [
            "sources.auth: an SNMP connection's auth is snmp-community or snmp-usm",
            "sources.test: an SNMP connection's Test reads the device's system group: leave test out",
            "sources.types[0].test: an SNMP connection's Test reads the device's system group: leave test out",
            "sources.address: is how an HTTP address's path is read; an SNMP address is host[:port]",
            "sources.types[0].setup.privacy: is the SNMPv3 privacy passphrase's text: only an snmp-usm connection has one",
            "snmp.oids[0]: must be a dotted OID subtree of at least 6 arcs, such as 1.3.6.1.2.1.1",
            "snmp.oids[2]: is listed twice",
            "snmp.oids[3]: must be a dotted OID subtree of at least 6 arcs, such as 1.3.6.1.2.1.1",
            "snmp.oids[4]: must be a dotted OID subtree of at least 6 arcs, such as 1.3.6.1.2.1.1",
            "connector: is required for an SNMP widget: its connector reads the device with connector.snmp",
            "data: is HTTP on the connection, and an SNMP widget's connection is an agent: read it in the connector",
            "actions: is HTTP on the connection, and an SNMP widget's connection is an agent: read it in the connector",
            "images: a route on the connection is HTTP; an SNMP widget's pictures come from connector.hosts only",
            "displayName.serverField: must be a dot path of up to 6 names, such as system.name",
        ] {
            assert!(e.contains(&expected.to_string()), "{expected} in {e:?}");
        }
        let many = with(json!({ "sources": { "protocol": "snmp", "auth": "snmp-community" }, "connector": { "entry": "connector.js" },
            "permissions": ["snmp"], "snmp": { "oids": (0..33).map(|i| format!("1.3.6.1.4.1.{i}")).collect::<Vec<_>>() } }));
        let e = widget(many, &["widget.js", "connector.js"]).unwrap_err();
        assert_eq!(e, ["snmp.oids: must list 1–32 OID subtrees"]);
    }

    #[test]
    fn the_snmp_auths_permission_and_oids_go_together() {
        // an HTTP widget takes no SNMP auth, no snmp field and no privacy text
        let http = with(
            json!({ "sources": { "auth": "snmp-usm", "setup": { "privacy": { "label": "P" } } }, "snmp": { "oids": ["1.3.6.1.2.1.1"] },
            "permissions": ["snmp"] }),
        );
        let e = widget(http, &["widget.js"]).unwrap_err();
        for expected in ["sources.auth: snmp-usm goes with sources.protocol \"snmp\"", "snmp: goes with sources.protocol \"snmp\""] {
            assert!(e.contains(&expected.to_string()), "{expected} in {e:?}");
        }
        let community_privacy =
            with(json!({ "sources": { "protocol": "snmp", "auth": "snmp-community", "setup": { "privacy": { "label": "P" } } },
            "connector": { "entry": "connector.js" }, "permissions": ["snmp"], "snmp": { "oids": ["1.3.6.1.2.1.1"] } }));
        assert_eq!(
            widget(community_privacy, &["widget.js", "connector.js"]).unwrap_err(),
            ["sources.setup.privacy: is the SNMPv3 privacy passphrase's text: only an snmp-usm connection has one"]
        );
        let unpermitted =
            with(json!({ "sources": { "protocol": "snmp", "auth": "snmp-community" }, "connector": { "entry": "connector.js" },
            "snmp": { "oids": ["1.3.6.1.2.1.1"] } }));
        assert_eq!(widget(unpermitted, &["widget.js", "connector.js"]).unwrap_err(), ["snmp: needs the snmp permission"]);
        let no_oids = with(json!({ "sources": { "protocol": "snmp", "auth": "snmp-community" }, "connector": { "entry": "connector.js" },
            "permissions": ["snmp"] }));
        let e = widget(no_oids, &["widget.js", "connector.js"]).unwrap_err();
        assert!(e.contains(&"permissions: snmp needs snmp.oids: the OID subtrees the widget reads".to_string()), "{e:?}");
        let bad_protocol = with(json!({ "sources": { "protocol": "udp", "auth": "none" } }));
        assert_eq!(widget(bad_protocol, &["widget.js"]).unwrap_err(), ["sources.protocol: must be http or snmp"]);
        let http_named =
            with(json!({ "sources": { "protocol": "http", "auth": "none" }, "displayName": { "serverField": "data.hostname" } }));
        assert!(widget(http_named, &["widget.js"]).is_ok());
        let unsourced = with(json!({ "displayName": { "serverField": "name" } }));
        assert_eq!(
            widget(unsourced, &["widget.js"]).unwrap_err(),
            ["displayName: names a connection's own name: the widget needs sources"]
        );
    }

    fn theme(manifest: Value, pack: Option<Value>, extra: &[&str]) -> Result<Manifest, Vec<String>> {
        let mut files: Files = vec![("theme.json".into(), serde_json::to_vec(&manifest).unwrap()), ("look.json".into(), b"{}".to_vec())];
        if let Some(pack) = pack {
            files.push(("pack.json".into(), serde_json::to_vec(&pack).unwrap()));
        }
        files.extend(extra.iter().map(|p| (p.to_string(), b"x".to_vec())));
        check(Kind::Theme, &files, &Options::default())
    }

    #[test]
    fn a_theme_asks_for_what_its_pack_uses() {
        let m = json!({ "apiVersion": 1, "id": "theme.alice.night", "title": "Night", "version": "1.0.0", "look": "look.json" });
        assert!(theme(m.clone(), None, &[]).is_ok(), "a plain Look");
        let pack = json!({ "fonts": [{ "file": "inter.woff2" }], "script": { "file": "fx.js" }, "stage": { "layers": [{}] } });
        let mut with_pack = m.clone();
        with_pack["pack"] = json!("pack.json");
        let e = theme(with_pack.clone(), Some(pack.clone()), &["assets/inter.woff2"]).unwrap_err();
        assert!(e.contains(&"permissions: the pack has fonts, which needs the fonts permission".to_string()), "{e:?}");
        assert!(e.contains(&"permissions: the pack has script, which needs the script permission".to_string()), "{e:?}");
        assert!(e.contains(&"pack: the script file assets/fx.js is not in the package".to_string()), "{e:?}");
        with_pack["permissions"] = json!(["fonts", "script", "stage"]);
        assert!(theme(with_pack, Some(pack), &["assets/inter.woff2", "assets/fx.js"]).is_ok());
        assert!(theme(
            json!({ "apiVersion": 1, "id": "plugin.alice.night", "title": "N", "version": "1.0.0", "look": "look.json" }),
            None,
            &[]
        )
        .is_err());
    }
}

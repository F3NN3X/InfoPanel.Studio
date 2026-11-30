// Package connectors (plugin packages, Phase 5: docs/package-format.md, `connector`): a widget package's own JavaScript that runs in
// this server, for what declarative `data` routes can't do (several calls, paging, shaping an answer). It runs in QuickJS (rquickjs),
// with no files, processes or network of its own: what it has is what this module gives it.
//
//   connector.define({
//     every: 10000,                                   // ms between polls (at least 2000)
//     poll(ctx) { var r = ctx.fetch("api/v1/stats"); ctx.emit("stats", r.json()); },
//     commands: { restart(ctx, params) { ctx.fetch("api/v1/restart", { method: "POST" }); } }
//   });
//
// - `ctx.fetch(target, { method?, headers?, body? })`: a path on the placement's connection (signed by connections.rs: the script
//   never sees the key, and an answer that echoes it has it blanked), or a URL on one of the manifest's `hosts` (unsigned). No
//   redirects, 15 s, 1 MiB; at most 16 a run. Answers `{ status, ok, headers, text, json() }`.
// - `ctx.emit(id, value)`: what the widget gets as `ctx.sources[id]`, the same shape a data route gives.
// - `ctx.storage.get(key)` / `.set(key, value)`: JSON kept across runs and restarts, at most the manifest's `storage` bytes.
// - `ctx.now`, `ctx.params` (a command's).
//
// Each run (a poll, a command) is a fresh runtime on a blocking thread: 32 MiB of memory, a 512 KiB stack, 20 s of wall time in
// all, then it is interrupted. A poll runs when a widget asks for its sources and the last one is older than `every`; its emits are
// kept until the next.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};

use crate::App;

const MEMORY: usize = 32 * 1024 * 1024;
const STACK: usize = 512 * 1024;
const RUN_FOR: Duration = Duration::from_secs(20);
const FETCHES_MAX: usize = 16;
const EVERY_MIN: u64 = 2000;
const STORAGE_DEFAULT: usize = 64 * 1024;
const STORAGE_MAX: usize = 1024 * 1024;
const SOURCE_MAX: usize = 512 * 1024;

/// The JavaScript every run starts with: `connector.define`, and the `ctx` handed to `poll` and commands, over the host functions.
const PRELUDE: &str = r#"
(function () {
  var def = null;
  var freeze = Object.freeze;
  globalThis.connector = freeze({ define: function (d) {
    if (!d || (typeof d.poll !== "function" && !d.commands)) throw new TypeError("connector.define needs poll(ctx) or commands");
    def = d;
  } });
  function ctxOf(params) {
    return freeze({
      now: Date.now(),
      params: freeze(params || {}),
      fetch: function (target, opts) {
        var a = JSON.parse(__fetch(String(target), JSON.stringify(opts || {})));
        if (a.error) throw new Error(a.error);
        return freeze({ status: a.status, ok: a.status >= 200 && a.status < 300, headers: freeze(a.headers), text: a.text,
          json: function () { return JSON.parse(a.text); } });
      },
      emit: function (id, value) { __emit(String(id), JSON.stringify(value === undefined ? null : value)); },
      storage: freeze({
        get: function (k) { var v = __store_get(String(k)); return v === null || v === undefined ? undefined : JSON.parse(v); },
        set: function (k, v) { __store_set(String(k), JSON.stringify(v === undefined ? null : v)); }
      })
    });
  }
  globalThis.__run = function (what, name, params) {
    if (!def) throw new Error("the connector did not call connector.define");
    if (what === "every") return String(Number(def.every) || 0);
    if (what === "poll") { if (typeof def.poll === "function") def.poll(ctxOf()); return ""; }
    var fn = def.commands && def.commands[name];
    if (typeof fn !== "function") throw new Error("no command " + name);
    var p = JSON.parse(params); fn(ctxOf(p), p); return "";
  };
})();
"#;

/// What a run gave: the emitted values by id and the script's `every` (ms), or why it stopped.
type Emitted = Result<(Map<String, Value>, u64), String>;

/// A (package, connection) pair: one connector instance.
type Instance = (String, String);
/// A poll: when, its emits and the script's `every`.
type Poll = (Instant, (Value, u64));

pub struct Connectors {
    dir: PathBuf,
    /// The last poll of each (package, connection): when, its emits and the script's `every`.
    polls: Mutex<HashMap<Instance, Poll>>,
    /// One run at a time per (package, connection).
    running: Mutex<HashMap<Instance, Arc<tokio::sync::Mutex<()>>>>,
}

impl Connectors {
    pub fn new(data_dir: &std::path::Path) -> Self {
        Self { dir: data_dir.join("connector-storage"), polls: Mutex::new(HashMap::new()), running: Mutex::new(HashMap::new()) }
    }

    fn storage_file(&self, package: &str) -> PathBuf {
        self.dir.join(format!("{package}.json"))
    }

    fn lock_for(&self, key: &(String, String)) -> Arc<tokio::sync::Mutex<()>> {
        Arc::clone(self.running.lock().unwrap_or_else(|e| e.into_inner()).entry(key.clone()).or_default())
    }

    /// Forgets a connection's last poll (it was saved again, or a command changed what the server holds).
    pub fn forget(&self, package: &str, connection: &str) {
        self.polls.lock().unwrap_or_else(|e| e.into_inner()).remove(&(package.to_string(), connection.to_string()));
    }
}

/// A connector's script and limits from its package's manifest and files.
struct Spec {
    source: String,
    hosts: Vec<url::Url>,
    storage: usize,
    commands: Vec<String>,
}

fn spec_of(app: &App, package: &str, manifest: &Value) -> Result<Spec, String> {
    let c = manifest.get("connector").ok_or("this package has no connector")?;
    let entry = c.get("entry").and_then(Value::as_str).ok_or("the connector names no entry")?;
    let bytes = app.packages.runnable_file(package, entry, &crate::packages::ring_of(app)).ok_or("the connector's script can't be read")?;
    if bytes.len() > SOURCE_MAX {
        return Err("the connector's script is too large".into());
    }
    let source = String::from_utf8(bytes).map_err(|_| "the connector's script isn't UTF-8".to_string())?;
    let hosts = c
        .get("hosts")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|h| h.as_str().and_then(|s| url::Url::parse(s).ok())).collect())
        .unwrap_or_default();
    let storage = c.get("storage").and_then(Value::as_u64).map_or(STORAGE_DEFAULT, |n| (n as usize).min(STORAGE_MAX));
    let commands = c
        .get("commands")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
        .unwrap_or_default();
    Ok(Spec { source, hosts, storage, commands })
}

/// One run of a connector on a blocking thread: `poll`, or the command `name` with `params`; what it emitted.
async fn run(app: Arc<App>, package: String, connection: Option<String>, manifest: Value, command: Option<(String, Value)>) -> Emitted {
    let spec = spec_of(&app, &package, &manifest)?;
    let handle = tokio::runtime::Handle::current();
    tokio::task::spawn_blocking(move || execute(app, handle, package, connection, manifest, spec, command))
        .await
        .map_err(|e| format!("the connector stopped: {e}"))?
}

fn execute(
    app: Arc<App>,
    handle: tokio::runtime::Handle,
    package: String,
    connection: Option<String>,
    manifest: Value,
    spec: Spec,
    command: Option<(String, Value)>,
) -> Emitted {
    use rquickjs::{CatchResultExt, Context, Function, Runtime};
    let rt = Runtime::new().map_err(|e| e.to_string())?;
    rt.set_memory_limit(MEMORY);
    rt.set_max_stack_size(STACK);
    let deadline = Instant::now() + RUN_FOR;
    rt.set_interrupt_handler(Some(Box::new(move || Instant::now() > deadline)));
    let ctx = Context::full(&rt).map_err(|e| e.to_string())?;

    let emitted = Arc::new(Mutex::new(Map::new()));
    let file = app.connectors.storage_file(&package);
    let store = Arc::new(Mutex::new(crate::store::read_json(&file).and_then(|v: Value| v.as_object().cloned()).unwrap_or_default()));
    let fetches = Arc::new(Mutex::new(0usize));
    let wanted = Arc::new(Mutex::new(0u64));
    let conn = connection.as_deref().and_then(|id| app.connections.saved(id)).filter(|c| c.package_is(&package));
    let sources = manifest.get("sources").cloned().unwrap_or(Value::Null);

    let result = ctx.with(|ctx| -> Result<(), String> {
        let g = ctx.globals();
        let fail = |e: rquickjs::Error| e.to_string();
        {
            let (app, handle, conn, sources, hosts, fetches) =
                (Arc::clone(&app), handle.clone(), conn.clone(), sources.clone(), spec.hosts.clone(), Arc::clone(&fetches));
            g.set(
                "__fetch",
                Function::new(ctx.clone(), move |target: String, opts: String| -> String {
                    let mut n = fetches.lock().unwrap_or_else(|e| e.into_inner());
                    if *n >= FETCHES_MAX {
                        return json!({ "error": format!("at most {FETCHES_MAX} fetches a run") }).to_string();
                    }
                    *n += 1;
                    drop(n);
                    let opts: Value = serde_json::from_str(&opts).unwrap_or(json!({}));
                    let answer = handle.block_on(fetch(&app, conn.as_ref(), &sources, &hosts, &target, &opts));
                    answer.unwrap_or_else(|e| json!({ "error": e })).to_string()
                })
                .map_err(fail)?,
            )
            .map_err(fail)?;
        }
        {
            let emitted = Arc::clone(&emitted);
            let at = jiff::Timestamp::now().to_string();
            g.set(
                "__emit",
                Function::new(ctx.clone(), move |id: String, value: String| {
                    if id.is_empty() || id.len() > 64 || value.len() > 1024 * 1024 {
                        return;
                    }
                    let v: Value = serde_json::from_str(&value).unwrap_or(Value::Null);
                    let mut e = emitted.lock().unwrap_or_else(|e| e.into_inner());
                    if e.len() < 32 || e.contains_key(&id) {
                        e.insert(id, json!({ "ok": true, "json": v, "at": at }));
                    }
                })
                .map_err(fail)?,
            )
            .map_err(fail)?;
        }
        {
            let store = Arc::clone(&store);
            g.set(
                "__store_get",
                Function::new(ctx.clone(), move |k: String| -> Option<String> {
                    store.lock().unwrap_or_else(|e| e.into_inner()).get(&k).map(Value::to_string)
                })
                .map_err(fail)?,
            )
            .map_err(fail)?;
        }
        {
            let (store, cap) = (Arc::clone(&store), spec.storage);
            g.set(
                "__store_set",
                Function::new(ctx.clone(), move |k: String, v: String| -> rquickjs::Result<()> {
                    let mut s = store.lock().unwrap_or_else(|e| e.into_inner());
                    let value: Value = serde_json::from_str(&v).unwrap_or(Value::Null);
                    let mut next = s.clone();
                    if value.is_null() {
                        next.remove(&k);
                    } else {
                        next.insert(k, value);
                    }
                    if Value::Object(next.clone()).to_string().len() > cap {
                        return Err(rquickjs::Error::new_from_js_message("storage", "storage", format!("storage is full ({cap} bytes)")));
                    }
                    *s = next;
                    Ok(())
                })
                .map_err(fail)?,
            )
            .map_err(fail)?;
        }
        let show = |e: rquickjs::CaughtError| e.to_string().chars().take(300).collect::<String>();
        ctx.eval::<(), _>(PRELUDE).catch(&ctx).map_err(show)?;
        ctx.eval::<(), _>(spec.source.as_str()).catch(&ctx).map_err(show)?;
        let run: Function = g.get("__run").map_err(fail)?;
        let every: String = run.call(("every", "", "")).catch(&ctx).map_err(show)?;
        *wanted.lock().unwrap_or_else(|e| e.into_inner()) = every.parse::<u64>().unwrap_or(0);
        match &command {
            None => run.call::<_, String>(("poll", "", "")).catch(&ctx).map(|_| ()).map_err(show),
            Some((name, params)) => {
                if !spec.commands.contains(name) {
                    return Err(format!("{name} isn't one of the connector's commands"));
                }
                run.call::<_, String>(("command", name.as_str(), params.to_string())).catch(&ctx).map(|_| ()).map_err(show)
            }
        }
    });
    let interrupted = Instant::now() > deadline;
    let stored = store.lock().unwrap_or_else(|e| e.into_inner()).clone();
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = crate::store::write_atomic(&file, Value::Object(stored).to_string().as_bytes());
    match result {
        Err(_) if interrupted => Err(format!("the connector ran over {} s and was stopped", RUN_FOR.as_secs())),
        Err(e) => Err(e),
        Ok(()) => {
            let every = (*wanted.lock().unwrap_or_else(|e| e.into_inner())).clamp(EVERY_MIN, 3_600_000);
            Ok((emitted.lock().unwrap_or_else(|e| e.into_inner()).clone(), every))
        }
    }
}

/// One fetch for a connector: a path on its connection (signed), or a URL on one of its hosts (unsigned, public addresses only).
async fn fetch(
    app: &App,
    conn: Option<&crate::connections::Saved>,
    sources: &Value,
    hosts: &[url::Url],
    target: &str,
    opts: &Value,
) -> Result<Value, String> {
    let method = match opts.get("method").and_then(Value::as_str).unwrap_or("GET").to_ascii_uppercase().as_str() {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        "PUT" => reqwest::Method::PUT,
        "PATCH" => reqwest::Method::PATCH,
        "DELETE" => reqwest::Method::DELETE,
        m => return Err(format!("{m} isn't a method a connector sends")),
    };
    let body = opts.get("body").map(|b| if let Some(s) = b.as_str() { Value::String(s.to_string()) } else { b.clone() });
    if target.starts_with("http://") || target.starts_with("https://") {
        let url = url::Url::parse(target).map_err(|_| "not a URL".to_string())?;
        if !hosts.iter().any(|h| h.origin() == url.origin()) {
            return Err(format!("{} isn't one of the connector's hosts", url.origin().ascii_serialization()));
        }
        return app.connections.public(method, &url, opts.get("headers"), body.as_ref()).await;
    }
    let conn = conn.ok_or("this widget has no connection: pick one in its Content tab")?;
    app.connections.for_connector(conn, sources, method, target, opts.get("headers"), body.as_ref()).await
}

/// A connector's sources for a placement: the last poll's emits while younger than the script's `every`, else a poll now.
pub async fn sources(app: &App, package: &str, connection: Option<String>, manifest: &Value) -> Value {
    let Some(me) = app.me() else { return json!({ "connector": { "ok": false, "error": "the server is stopping" } }) };
    let key = (package.to_string(), connection.clone().unwrap_or_default());
    let gate = app.connectors.lock_for(&key);
    let _one = gate.lock().await;
    let held = app.connectors.polls.lock().unwrap_or_else(|e| e.into_inner()).get(&key).cloned();
    if let Some((at, (v, every))) = held {
        if at.elapsed() < Duration::from_millis(every) {
            return v;
        }
    }
    let (out, every) = match run(me, package.to_string(), connection, manifest.clone(), None).await {
        Ok((emitted, every)) => (Value::Object(emitted), every),
        Err(e) => (json!({ "connector": { "ok": false, "error": e, "at": jiff::Timestamp::now().to_string() } }), EVERY_MIN),
    };
    app.connectors.polls.lock().unwrap_or_else(|e| e.into_inner()).insert(key, (Instant::now(), (out.clone(), every)));
    out
}

/// A command the widget asked for (`widget.act`), run by the connector; the next poll runs at once after it.
pub async fn command(app: &App, package: &str, connection: Option<String>, manifest: &Value, name: &str, params: Value) -> Value {
    let Some(me) = app.me() else { return json!({ "ok": false, "error": "the server is stopping" }) };
    let key = (package.to_string(), connection.clone().unwrap_or_default());
    let gate = app.connectors.lock_for(&key);
    let _one = gate.lock().await;
    let out = run(me, package.to_string(), connection.clone(), manifest.clone(), Some((name.to_string(), params))).await;
    app.connectors.forget(package, &key.1);
    match out {
        Ok((emitted, _)) => json!({ "ok": true, "json": Value::Object(emitted) }),
        Err(e) => json!({ "ok": false, "error": e }),
    }
}

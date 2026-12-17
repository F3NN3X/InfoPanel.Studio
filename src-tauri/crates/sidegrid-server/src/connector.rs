// Package connectors (widget packages, Phase 5; docs/package-format.md, `connector`): a widget package's own JavaScript, run in this
// server, for what declarative `data` routes can't do: several calls, paging, sign-in then call, live sockets, shaping an answer.
// It runs in QuickJS (rquickjs) with no files, processes or network of its own; what it has is what this module gives it, in the
// web's own shapes so a connector reads like ordinary JavaScript:
//
//   connector.onCommand("restart", async (args) => { await fetch("api2/json/nodes/" + args.node + "/status", { method: "POST" }); return "ok"; });
//   setInterval(async () => {
//     const nodes = await (await fetch("api2/json/nodes")).json();
//     connector.emit({ nodes: nodes.data });
//   }, 10000);
//
// - `fetch(url, { method, headers, body, connection, timeout })` -> Promise<Response> (`status`, `ok`, `headers.get`, `text()`,
//   `json()`): a relative path (or a URL on the connection's origin) goes to the placement's connection `connection` (index, 0 by
//   default), signed by connections.rs so the script never holds the key; any other URL must be on one of the manifest's `hosts`,
//   public addresses only. No redirects; 8 MiB answers; 15 s, or `timeout` up to 120 s; at most 8 in flight.
// - `WebSocket(url)`: the same rule for where it may go (`ws`/`wss`), the connection's credential added; at most 8 open.
// - `setTimeout`, `setInterval` (100 ms at least, 64 at a time), `clearTimeout`, `clearInterval`, `queueMicrotask`.
// - `connector.connection` / `connector.connections` (name, address, type: never a secret), `connector.emit(data)` (what the widget
//   gets as `ctx.sources.connector.json`), `connector.onCommand(name, fn)` (the manifest's `commands`, sent by the widget's
//   `widget.command`/`widget.act`; what `fn` returns or resolves to is the answer), `connector.storage.get/set` (JSON kept across
//   restarts, at most the manifest's `storage` bytes), `console.*` (the last 50 lines, shown on the widget's Console).
// - `connector.snmp.get/next/bulk/walk(oids, options)` for a widget whose `sources.protocol` is `snmp` (snmp/mod.rs): reads on
//   its SNMP connections, within `snmp.oids`, 4 running and 64 waiting per instance.
//
// One instance runs per (package, its connections), on a thread of its own: 32 MiB, a 512 KiB stack, a 2 s watchdog on every call
// into the script. It starts when a widget first reads its sources and stops two minutes after the last read, when its package
// changes, or with the server.

use std::cell::RefCell;
use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Map, Value};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::Message;

use crate::App;

const MEMORY: usize = 32 * 1024 * 1024;
const STACK: usize = 512 * 1024;
/// The longest one call into the script may run before it is interrupted.
const WATCHDOG: Duration = Duration::from_secs(2);
const IDLE: Duration = Duration::from_secs(120);
const FETCHES_IN_FLIGHT: usize = 8;
const SOCKETS_MAX: usize = 8;
const TIMERS_MAX: usize = 64;
const TIMER_MIN: Duration = Duration::from_millis(100);
const STORAGE_DEFAULT: usize = 64 * 1024;
const STORAGE_MAX: usize = 1024 * 1024;
const SOURCE_MAX: usize = 512 * 1024;
const EMIT_MAX: usize = 1024 * 1024;
const LOG_LINES: usize = 50;
const LOG_CHARS: usize = 500;
const COMMAND_TIMEOUT: Duration = Duration::from_secs(30);
/// A connector that stopped is started again no sooner than this after it started.
const RESTART_AFTER: Duration = Duration::from_secs(30);
/// SNMP reads one instance may have running, and waiting behind them.
const SNMP_RUNNING: usize = 4;
const SNMP_WAITING: usize = 64;

/// The JavaScript every instance starts with: the web-shaped API and `connector`, over one raw host call that it then removes.
const PRELUDE: &str = include_str!("connector_prelude.js");

/// What the widget reads of an instance: the last emit, any error that stopped it, and its log.
#[derive(Default)]
struct Shared {
    data: Value,
    rev: u64,
    at: Option<String>,
    error: Option<String>,
    log: VecDeque<Value>,
}

enum Event {
    Fetch { id: u64, result: Result<Value, String> },
    Snmp { id: u64, result: Result<Value, String> },
    Timer { id: u64 },
    Socket { id: u64, event: Value },
    Command { id: u64, name: String, args: Value, reply: tokio::sync::oneshot::Sender<Result<Value, String>> },
    Tick,
}

struct Live {
    started: Instant,
    tx: mpsc::Sender<Event>,
    shared: Arc<Mutex<Shared>>,
    seen: Arc<Mutex<Instant>>,
    alive: Arc<std::sync::atomic::AtomicBool>,
}

/// A (package, its connection ids, its manifest's hash) triple: one instance.
type Key = (String, String, String);

pub struct Connectors {
    dir: PathBuf,
    live: Mutex<HashMap<Key, Arc<Live>>>,
}

impl Connectors {
    pub fn new(data_dir: &std::path::Path) -> Self {
        Self { dir: data_dir.join("connector-storage"), live: Mutex::new(HashMap::new()) }
    }

    fn storage_file(&self, package: &str) -> PathBuf {
        self.dir.join(format!("{package}.json"))
    }

    /// A package's instances' logs, newest last (the widget's Console).
    pub fn log_of(&self, package: &str) -> Vec<Value> {
        let live = self.live.lock().unwrap_or_else(|e| e.into_inner());
        live.iter()
            .filter(|(k, _)| k.0 == package)
            .flat_map(|(_, l)| l.shared.lock().unwrap_or_else(|e| e.into_inner()).log.iter().cloned().collect::<Vec<_>>())
            .collect()
    }

    /// The instance for `key`, started now when there is none (or the last one stopped).
    fn instance(&self, app: &App, key: &Key, spec: Spec, connections: Vec<crate::connections::Saved>) -> Option<Arc<Live>> {
        let mut live = self.live.lock().unwrap_or_else(|e| e.into_inner());
        // a stopped instance keeps saying why for a while before it is started again (a script that throws at once never spins)
        live.retain(|_, l| l.alive.load(Ordering::SeqCst) || l.started.elapsed() < RESTART_AFTER);
        if let Some(l) = live.get(key) {
            *l.seen.lock().unwrap_or_else(|e| e.into_inner()) = Instant::now();
            return Some(Arc::clone(l));
        }
        // a package's other instances (an older manifest) go once a new one starts
        live.retain(|k, _| !(k.0 == key.0 && k.1 == key.1));
        let me = app.me()?;
        let l = Arc::new(start(me, key.0.clone(), spec, connections)?);
        live.insert(key.clone(), Arc::clone(&l));
        Some(l)
    }
}

/// A connector's script and limits from its package's manifest and files.
#[derive(Clone)]
struct Spec {
    source: String,
    hosts: Vec<url::Url>,
    storage: usize,
    commands: Vec<String>,
    sources: Value,
    /// `snmp.oids`, parsed: what `connector.snmp` may read.
    snmp_oids: Vec<Vec<u32>>,
}

fn spec_of(app: &App, package: &str, manifest: &Value) -> Result<Spec, String> {
    let c = manifest.get("connector").ok_or("this package has no connector")?;
    let entry = c.get("entry").and_then(Value::as_str).ok_or("the connector names no entry")?;
    let file = app.packages.runnable_file(package, entry, &crate::packages::ring_of(app)).map_err(|e| e.to_string())?;
    let bytes = file.ok_or("the connector's script can't be read")?;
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
    let snmp_oids = manifest["snmp"]["oids"]
        .as_array()
        .map(|a| a.iter().filter_map(|o| o.as_str().and_then(sidegrid_package::snmp::parse)).collect())
        .unwrap_or_default();
    Ok(Spec { source, hosts, storage, commands, sources: manifest.get("sources").cloned().unwrap_or(Value::Null), snmp_oids })
}

fn now_text() -> String {
    jiff::Timestamp::now().to_string()
}

fn push_log(shared: &Mutex<Shared>, level: &str, text: &str) {
    let mut s = shared.lock().unwrap_or_else(|e| e.into_inner());
    s.log.push_back(json!({ "level": level, "text": text.chars().take(LOG_CHARS).collect::<String>(), "at": now_text() }));
    while s.log.len() > LOG_LINES {
        s.log.pop_front();
    }
}

/// Starts an instance's thread: its runtime, the prelude and the script, then its event loop.
fn start(app: Arc<App>, package: String, spec: Spec, connections: Vec<crate::connections::Saved>) -> Option<Live> {
    let (tx, rx) = mpsc::channel::<Event>();
    let shared = Arc::new(Mutex::new(Shared::default()));
    let seen = Arc::new(Mutex::new(Instant::now()));
    let alive = Arc::new(std::sync::atomic::AtomicBool::new(true));
    let handle = tokio::runtime::Handle::try_current().ok()?;
    {
        // a heartbeat: the loop checks idleness and the server's shutdown on it
        let (tx, alive) = (tx.clone(), Arc::clone(&alive));
        handle.spawn(async move {
            let mut every = tokio::time::interval(Duration::from_secs(5));
            while alive.load(Ordering::SeqCst) && tx.send(Event::Tick).is_ok() {
                every.tick().await;
            }
        });
    }
    let (thread_shared, thread_seen, thread_alive, thread_tx) = (Arc::clone(&shared), Arc::clone(&seen), Arc::clone(&alive), tx.clone());
    std::thread::Builder::new()
        .name(format!("connector {package}"))
        .spawn(move || {
            let why = run(app, handle, package, spec, connections, rx, thread_tx, Arc::clone(&thread_shared), thread_seen);
            if let Err(e) = why {
                let mut s = thread_shared.lock().unwrap_or_else(|e| e.into_inner());
                s.error = Some(e.chars().take(300).collect());
            }
            thread_alive.store(false, Ordering::SeqCst);
        })
        .ok()?;
    Some(Live { started: Instant::now(), tx, shared, seen, alive })
}

/// What the host keeps for an instance while it runs (on its own thread only).
struct HostState {
    app: Arc<App>,
    handle: tokio::runtime::Handle,
    spec: Spec,
    connections: Vec<crate::connections::Saved>,
    tx: mpsc::Sender<Event>,
    shared: Arc<Mutex<Shared>>,
    timers: HashMap<u64, tokio::task::AbortHandle>,
    sockets: HashMap<u64, tokio::sync::mpsc::UnboundedSender<Message>>,
    replies: HashMap<u64, tokio::sync::oneshot::Sender<Result<Value, String>>>,
    in_flight: Arc<AtomicU64>,
    /// SNMP reads: the ones running hold a permit; `snmp_queued` counts those running and waiting.
    snmp_running: Arc<tokio::sync::Semaphore>,
    snmp_queued: Arc<AtomicU64>,
    store: Map<String, Value>,
    store_file: PathBuf,
}

#[allow(clippy::too_many_arguments)]
fn run(
    app: Arc<App>,
    handle: tokio::runtime::Handle,
    package: String,
    spec: Spec,
    connections: Vec<crate::connections::Saved>,
    rx: mpsc::Receiver<Event>,
    tx: mpsc::Sender<Event>,
    shared: Arc<Mutex<Shared>>,
    seen: Arc<Mutex<Instant>>,
) -> Result<(), String> {
    use rquickjs::{CatchResultExt, Context, Function, Runtime};
    let rt = Runtime::new().map_err(|e| e.to_string())?;
    rt.set_memory_limit(MEMORY);
    rt.set_max_stack_size(STACK);
    let deadline = Arc::new(AtomicU64::new(u64::MAX));
    let started = Instant::now();
    {
        let deadline = Arc::clone(&deadline);
        rt.set_interrupt_handler(Some(Box::new(move || started.elapsed().as_millis() as u64 > deadline.load(Ordering::SeqCst))));
    }
    let arm = |d: &AtomicU64| d.store(started.elapsed().as_millis() as u64 + WATCHDOG.as_millis() as u64, Ordering::SeqCst);
    let disarm = |d: &AtomicU64| d.store(u64::MAX, Ordering::SeqCst);
    let ctx = Context::full(&rt).map_err(|e| e.to_string())?;

    let store_file = app.connectors.storage_file(&package);
    let store = crate::store::read_json(&store_file).and_then(|v: Value| v.as_object().cloned()).unwrap_or_default();
    let state = Rc::new(RefCell::new(HostState {
        app,
        handle,
        spec: spec.clone(),
        connections: connections.clone(),
        tx,
        shared: Arc::clone(&shared),
        timers: HashMap::new(),
        sockets: HashMap::new(),
        replies: HashMap::new(),
        in_flight: Arc::new(AtomicU64::new(0)),
        snmp_running: Arc::new(tokio::sync::Semaphore::new(SNMP_RUNNING)),
        snmp_queued: Arc::new(AtomicU64::new(0)),
        store,
        store_file,
    }));

    let shown: Vec<Value> =
        connections.iter().map(|c| json!({ "name": c.name(), "address": c.address_text(), "type": c.kind_text() })).collect();
    let show = |e: rquickjs::CaughtError| e.to_string().chars().take(300).collect::<String>();
    arm(&deadline);
    ctx.with(|ctx| -> Result<(), String> {
        let host_state = Rc::clone(&state);
        let host = Function::new(ctx.clone(), move |op: String, args: String| -> String {
            let args: Value = serde_json::from_str(&args).unwrap_or(Value::Null);
            match host_call(&host_state, &op, &args) {
                Ok(v) => json!({ "ok": v }).to_string(),
                Err(e) => json!({ "error": e }).to_string(),
            }
        })
        .map_err(|e| e.to_string())?;
        ctx.globals().set("__host", host).map_err(|e| e.to_string())?;
        ctx.eval::<(), _>(PRELUDE).catch(&ctx).map_err(show)?;
        let begin: Function = ctx.globals().get("__infopanel_start").map_err(|e| e.to_string())?;
        begin.call::<_, ()>((json!({ "connections": shown }).to_string(),)).catch(&ctx).map_err(show)?;
        ctx.eval::<(), _>(spec.source.as_str()).catch(&ctx).map_err(show)?;
        Ok(())
    })?;
    drain_jobs(&ctx);
    disarm(&deadline);

    for event in rx.iter() {
        if let Event::Tick = event {
            let stopping = state.borrow().app.shutdown.borrow().to_owned();
            if stopping || seen.lock().unwrap_or_else(|e| e.into_inner()).elapsed() > IDLE {
                break;
            }
            continue;
        }
        let (kind, payload) = match event {
            Event::Fetch { id, result } => (
                "fetch",
                match result {
                    Ok(response) => json!({ "type": "fetch", "id": id, "response": response }),
                    Err(e) => json!({ "type": "fetch", "id": id, "error": e }),
                },
            ),
            Event::Snmp { id, result } => (
                "snmp",
                match result {
                    Ok(values) => json!({ "type": "snmp", "id": id, "values": values }),
                    Err(e) => json!({ "type": "snmp", "id": id, "error": e }),
                },
            ),
            Event::Timer { id } => ("timer", json!({ "type": "timer", "id": id })),
            Event::Socket { id, event } => ("socket", json!({ "type": "socket", "id": id, "event": event })),
            Event::Command { id, name, args, reply } => {
                if !spec.commands.contains(&name) {
                    let _ = reply.send(Err(format!("{name} isn't one of the connector's commands")));
                    continue;
                }
                state.borrow_mut().replies.insert(id, reply);
                ("command", json!({ "type": "command", "id": id, "name": name, "args": args }))
            }
            Event::Tick => unreachable!(),
        };
        if kind == "fetch" {
            state.borrow().in_flight.fetch_sub(1, Ordering::SeqCst);
        }
        arm(&deadline);
        let outcome = ctx.with(|ctx| -> Result<(), String> {
            let dispatch: Function = ctx.globals().get("__infopanel_dispatch").map_err(|e| e.to_string())?;
            dispatch.call::<_, ()>((payload.to_string(),)).catch(&ctx).map_err(show)
        });
        drain_jobs(&ctx);
        disarm(&deadline);
        if let Err(e) = outcome {
            push_log(&shared, "error", &e);
        }
    }
    let mut s = state.borrow_mut();
    for (_, t) in s.timers.drain() {
        t.abort();
    }
    s.sockets.clear();
    Ok(())
}

/// Runs the promise jobs the last call queued (an async function's continuations), under the same watchdog: it interrupts a job
/// chain that never ends, as it does a call. A job that throws stops the drain, as before; the rest run with the next call's.
fn drain_jobs(ctx: &rquickjs::Context) {
    ctx.with(|ctx| {
        let _ = ctx.drain_jobs();
    });
}

/// Where a connector's request may go: (the connection it is on, the path on it) or a declared host's URL.
enum Target {
    Connection(usize, String),
    Host(url::Url),
}

fn target(st: &HostState, url: &str, index: Option<usize>, sockets: bool) -> Result<Target, String> {
    let absolute = url.contains("://");
    if !absolute {
        let i = index.unwrap_or(0);
        match st.connections.get(i) {
            None => return Err("this widget has no connection: pick one in its Content tab".into()),
            Some(c) if c.is_snmp() => return Err("an SNMP connection is read with connector.snmp, not fetch or WebSocket".into()),
            Some(_) => {}
        }
        return Ok(Target::Connection(i, url.trim_start_matches('/').to_string()));
    }
    let parsed = url::Url::parse(url).map_err(|_| "not a URL".to_string())?;
    let web = |u: &url::Url| {
        let mut u = u.clone();
        if sockets {
            let scheme = if u.scheme() == "wss" { "https" } else { "http" };
            let _ = u.set_scheme(scheme);
        }
        u
    };
    let as_web = web(&parsed);
    if let Some(i) = st.connections.iter().position(|c| c.origin_is(&as_web)) {
        let path = format!("{}{}", as_web.path(), as_web.query().map(|q| format!("?{q}")).unwrap_or_default());
        return Ok(Target::Connection(index.unwrap_or(i), path));
    }
    if st.spec.hosts.iter().any(|h| h.origin() == as_web.origin()) {
        return Ok(Target::Host(parsed));
    }
    Err(format!("{} isn't the connection's address or one of the connector's hosts", as_web.origin().ascii_serialization()))
}

fn host_call(state: &Rc<RefCell<HostState>>, op: &str, args: &Value) -> Result<Value, String> {
    let id = args.get("id").and_then(Value::as_u64).unwrap_or(0);
    match op {
        "fetch" => {
            let st = state.borrow();
            if st.in_flight.load(Ordering::SeqCst) as usize >= FETCHES_IN_FLIGHT {
                return Err(format!("at most {FETCHES_IN_FLIGHT} fetches at a time"));
            }
            let url = args.get("url").and_then(Value::as_str).unwrap_or("");
            let index = args.get("connection").and_then(Value::as_u64).map(|n| n as usize);
            let where_to = target(&st, url, index, false)?;
            let method = match args.get("method").and_then(Value::as_str).unwrap_or("GET").to_ascii_uppercase().as_str() {
                "GET" => reqwest::Method::GET,
                "POST" => reqwest::Method::POST,
                "PUT" => reqwest::Method::PUT,
                "PATCH" => reqwest::Method::PATCH,
                "DELETE" => reqwest::Method::DELETE,
                "HEAD" => reqwest::Method::HEAD,
                m => return Err(format!("{m} isn't a method a connector sends")),
            };
            let headers = args.get("headers").cloned();
            let body = args.get("body").cloned().filter(|b| !b.is_null());
            if body.as_ref().and_then(Value::as_str).is_some_and(|b| b.len() > 1024 * 1024) {
                return Err("a request body is at most 1 MiB".into());
            }
            let timeout = args.get("timeout").and_then(Value::as_u64).map(|ms| Duration::from_millis(ms.clamp(1000, 120_000)));
            let (app, tx, sources, conns, in_flight) =
                (Arc::clone(&st.app), st.tx.clone(), st.spec.sources.clone(), st.connections.clone(), Arc::clone(&st.in_flight));
            in_flight.fetch_add(1, Ordering::SeqCst);
            st.handle.spawn(async move {
                let result = match where_to {
                    // the connection as it is saved now, not as it was when the connector started: an edit (its address, its
                    // own-certificate switch, its CA) applies to the next request
                    Target::Connection(i, path) => match conns.get(i).map(|c| app.connections.current(c)) {
                        Some(c) => {
                            app.connections.for_connector(&c, &sources, method, &path, headers.as_ref(), body.as_ref(), timeout).await
                        }
                        None => Err("no such connection".into()),
                    },
                    Target::Host(u) => app.connections.public(method, &u, headers.as_ref(), body.as_ref(), timeout).await,
                };
                let _ = tx.send(Event::Fetch { id, result });
            });
            Ok(Value::Null)
        }
        "snmp" => {
            let st = state.borrow();
            if st.spec.snmp_oids.is_empty() || !crate::connections::is_snmp_sources(&st.spec.sources) {
                return Err("connector.snmp needs SNMP sources, the snmp permission and snmp.oids in the manifest".into());
            }
            let index = args.get("connection").and_then(Value::as_u64).unwrap_or(0) as usize;
            let conn = st.connections.get(index).ok_or("this widget has no such connection: pick one in its Content tab")?;
            if !conn.is_snmp() {
                return Err("that connection isn't an SNMP agent".into());
            }
            let call = crate::snmp::call_of(args, &st.spec.snmp_oids)?;
            if st.snmp_queued.load(Ordering::SeqCst) as usize >= SNMP_RUNNING + SNMP_WAITING {
                return Err(format!("SNMP is busy: {SNMP_RUNNING} reads are running and {SNMP_WAITING} waiting"));
            }
            let (app, tx, sources, conn, allowed) =
                (Arc::clone(&st.app), st.tx.clone(), st.spec.sources.clone(), conn.clone(), st.spec.snmp_oids.clone());
            let (running, queued) = (Arc::clone(&st.snmp_running), Arc::clone(&st.snmp_queued));
            queued.fetch_add(1, Ordering::SeqCst);
            st.handle.spawn(async move {
                let result = match running.acquire().await {
                    Ok(_permit) => {
                        // the connection as it is saved now (an edited address or passphrase applies)
                        let c = app.connections.current(&conn);
                        match app.connections.snmp_target(&c, &sources).await {
                            Ok((addr, creds, secrets)) => crate::snmp::run(addr, &creds, &call, &allowed, &secrets).await,
                            Err(e) => Err(e),
                        }
                    }
                    Err(_) => Err("the connector stopped".into()),
                };
                queued.fetch_sub(1, Ordering::SeqCst);
                let _ = tx.send(Event::Snmp { id, result });
            });
            Ok(Value::Null)
        }
        "timer" => {
            let mut st = state.borrow_mut();
            if st.timers.len() >= TIMERS_MAX {
                return Err(format!("at most {TIMERS_MAX} timers at a time"));
            }
            let ms = Duration::from_millis(args.get("ms").and_then(Value::as_u64).unwrap_or(0));
            let repeat = args.get("repeat").and_then(Value::as_bool).unwrap_or(false);
            let every = if repeat { ms.max(TIMER_MIN) } else { ms };
            let tx = st.tx.clone();
            let task = st.handle.spawn(async move {
                loop {
                    tokio::time::sleep(every).await;
                    if tx.send(Event::Timer { id }).is_err() || !repeat {
                        break;
                    }
                }
            });
            st.timers.insert(id, task.abort_handle());
            Ok(Value::Null)
        }
        "timerDone" | "clearTimer" => {
            if let Some(t) = state.borrow_mut().timers.remove(&id) {
                if op == "clearTimer" {
                    t.abort();
                }
            }
            Ok(Value::Null)
        }
        "wsOpen" => {
            let st = state.borrow();
            if st.sockets.len() >= SOCKETS_MAX {
                return Err(format!("at most {SOCKETS_MAX} sockets at a time"));
            }
            let url = args.get("url").and_then(Value::as_str).unwrap_or("");
            if !(url.starts_with("ws://") || url.starts_with("wss://") || !url.contains("://")) {
                return Err("a WebSocket's URL is ws:// or wss://, or a path on the connection".into());
            }
            let index = args.get("connection").and_then(Value::as_u64).map(|n| n as usize);
            let where_to = target(&st, url, index, true)?;
            let (address, extra) = match &where_to {
                Target::Connection(i, path) => {
                    let c = &st.app.connections.current(&st.connections[*i]);
                    let (mut u, headers) = st.app.connections.socket_request(c, &st.spec.sources, path)?;
                    let scheme = if u.scheme() == "https" { "wss" } else { "ws" };
                    let _ = u.set_scheme(scheme);
                    (u, headers)
                }
                Target::Host(u) => (u.clone(), vec![]),
            };
            let (out_tx, mut out_rx) = tokio::sync::mpsc::unbounded_channel::<Message>();
            let (tx, secrets) = (st.tx.clone(), st.connections.iter().filter_map(|c| st.app.connections.secret_of(c)).collect::<Vec<_>>());
            // a declared host gets the public-address check a fetch to it gets (no socket to this machine or the LAN)
            let public = matches!(where_to, Target::Host(_)).then(|| (Arc::clone(&st.app), address.clone()));
            drop(st);
            state.borrow_mut().sockets.insert(id, out_tx);
            let handle = state.borrow().handle.clone();
            handle.spawn(async move {
                let send = |event: Value| tx.send(Event::Socket { id, event }).is_ok();
                if let Some((app, url)) = public {
                    if let Err(e) = app.connections.check_public(&url).await {
                        send(json!({ "kind": "error", "message": e }));
                        send(json!({ "kind": "close", "code": 1006 }));
                        return;
                    }
                }
                let mut request = match address.as_str().into_client_request() {
                    Ok(r) => r,
                    Err(e) => {
                        send(json!({ "kind": "error", "message": e.to_string() }));
                        send(json!({ "kind": "close", "code": 1006 }));
                        return;
                    }
                };
                for (k, v) in extra {
                    if let (Ok(name), Ok(value)) = (k.parse::<axum::http::HeaderName>(), v.parse::<axum::http::HeaderValue>()) {
                        request.headers_mut().insert(name, value);
                    }
                }
                let Ok(Ok((socket, _))) = tokio::time::timeout(Duration::from_secs(15), tokio_tungstenite::connect_async(request)).await else {
                    send(json!({ "kind": "error", "message": "the socket didn't open" }));
                    send(json!({ "kind": "close", "code": 1006 }));
                    return;
                };
                let (mut write, mut read) = socket.split();
                send(json!({ "kind": "open" }));
                let scrub = |mut text: String| {
                    for k in secrets.iter().filter(|k| k.len() >= 6) {
                        text = text.replace(k.as_str(), "•••");
                    }
                    text
                };
                loop {
                    tokio::select! {
                        out = out_rx.recv() => match out {
                            Some(Message::Close(_)) | None => { let _ = write.send(Message::Close(None)).await; send(json!({ "kind": "close", "code": 1000 })); break; }
                            Some(m) => { if write.send(m).await.is_err() { send(json!({ "kind": "close", "code": 1006 })); break; } }
                        },
                        inc = read.next() => match inc {
                            Some(Ok(Message::Text(t))) => { if t.len() <= 1024 * 1024 && !send(json!({ "kind": "message", "text": scrub(t.to_string()) })) { break; } }
                            Some(Ok(Message::Binary(b))) => { if b.len() <= 1024 * 1024 && !send(json!({ "kind": "message", "base64": STANDARD.encode(&b) })) { break; } }
                            Some(Ok(Message::Close(_))) | None => { send(json!({ "kind": "close", "code": 1000 })); break; }
                            Some(Err(_)) => { send(json!({ "kind": "close", "code": 1006 })); break; }
                            _ => {}
                        },
                    }
                }
            });
            Ok(Value::Null)
        }
        "wsSend" => {
            let st = state.borrow();
            let sender = st.sockets.get(&id).ok_or("the socket is closed")?;
            let message = match (args.get("text").and_then(Value::as_str), args.get("base64").and_then(Value::as_str)) {
                (Some(t), _) => Message::Text(t.to_string().into()),
                (None, Some(b)) => Message::Binary(STANDARD.decode(b).map_err(|_| "not base64".to_string())?.into()),
                _ => return Err("send text or bytes".into()),
            };
            sender.send(message).map_err(|_| "the socket is closed".to_string())?;
            Ok(Value::Null)
        }
        "wsClose" => {
            if let Some(s) = state.borrow_mut().sockets.remove(&id) {
                let _ = s.send(Message::Close(None));
            }
            Ok(Value::Null)
        }
        "wsGone" => {
            state.borrow_mut().sockets.remove(&id);
            Ok(Value::Null)
        }
        "log" => {
            let level = args.get("level").and_then(Value::as_str).unwrap_or("log");
            let text = args.get("message").and_then(Value::as_str).unwrap_or("");
            push_log(&state.borrow().shared, level, text);
            Ok(Value::Null)
        }
        "emit" => {
            let data = args.get("data").cloned().unwrap_or(Value::Null);
            if data.to_string().len() > EMIT_MAX {
                return Err("an emit is at most 1 MiB".into());
            }
            let st = state.borrow();
            let mut s = st.shared.lock().unwrap_or_else(|e| e.into_inner());
            s.data = data;
            s.rev += 1;
            s.at = Some(now_text());
            s.error = None;
            Ok(Value::Null)
        }
        "storageGet" => {
            let key = args.get("key").and_then(Value::as_str).unwrap_or("");
            Ok(state.borrow().store.get(key).cloned().unwrap_or(Value::Null))
        }
        "storageSet" => {
            let key = args.get("key").and_then(Value::as_str).unwrap_or("").chars().take(128).collect::<String>();
            let value = args.get("value").cloned().unwrap_or(Value::Null);
            let mut st = state.borrow_mut();
            let mut next = st.store.clone();
            if value.is_null() {
                next.remove(&key);
            } else {
                next.insert(key, value);
            }
            if Value::Object(next.clone()).to_string().len() > st.spec.storage {
                return Err(format!("storage is full ({} bytes)", st.spec.storage));
            }
            st.store = next;
            if let Some(dir) = st.store_file.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let _ = crate::store::write_atomic(&st.store_file, Value::Object(st.store.clone()).to_string().as_bytes());
            Ok(Value::Null)
        }
        "commandReply" => {
            if let Some(reply) = state.borrow_mut().replies.remove(&id) {
                let answer = match args.get("error").and_then(Value::as_str) {
                    Some(e) => Err(e.to_string()),
                    None => Ok(args.get("value").cloned().unwrap_or(Value::Null)),
                };
                let _ = reply.send(answer);
            }
            Ok(Value::Null)
        }
        _ => Err(format!("{op} isn't a host call")),
    }
}

/// The connection ids a placement asked for, as the package's saved connections, in order.
fn connections_of(app: &App, package: &str, ids: &[String]) -> Vec<crate::connections::Saved> {
    ids.iter().filter_map(|id| app.connections.saved(id)).filter(|c| c.package_is(package)).collect()
}

/// The instance of a placement. An error while the package can't be read: a key without its hash would stop the instance that runs.
fn key_of(app: &App, package: &str, ids: &[String]) -> Result<Key, String> {
    let sha = app.packages.runnable_manifest_sha(package, &crate::packages::ring_of(app)).map_err(|e| e.to_string())?;
    Ok((package.to_string(), ids.join(","), sha.unwrap_or_default()))
}

/// A connector's sources for a placement: its last emit (`connector`), started now when it isn't running.
pub fn sources(app: &App, package: &str, ids: &[String], manifest: &Value) -> Value {
    let (spec, key) = match spec_of(app, package, manifest).and_then(|spec| Ok((spec, key_of(app, package, ids)?))) {
        Ok(found) => found,
        Err(e) => return json!({ "connector": { "ok": false, "error": e } }),
    };
    let Some(live) = app.connectors.instance(app, &key, spec, connections_of(app, package, ids)) else {
        return json!({ "connector": { "ok": false, "error": "the connector couldn't start" } });
    };
    let s = live.shared.lock().unwrap_or_else(|e| e.into_inner());
    match (&s.error, s.rev) {
        (Some(e), _) => json!({ "connector": { "ok": false, "error": e, "rev": s.rev, "json": s.data, "at": s.at } }),
        (None, 0) => json!({ "connector": { "ok": false, "error": "waiting for the connector's first data", "rev": 0 } }),
        (None, rev) => json!({ "connector": { "ok": true, "json": s.data, "rev": rev, "at": s.at } }),
    }
}

/// A command the widget asked for, answered by the connector's handler.
pub async fn command(app: &App, package: &str, ids: &[String], manifest: &Value, name: &str, args: Value) -> Value {
    let (spec, key) = match spec_of(app, package, manifest).and_then(|spec| Ok((spec, key_of(app, package, ids)?))) {
        Ok(found) => found,
        Err(e) => return json!({ "ok": false, "error": e }),
    };
    let Some(live) = app.connectors.instance(app, &key, spec, connections_of(app, package, ids)) else {
        return json!({ "ok": false, "error": "the connector couldn't start" });
    };
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let (reply, wait) = tokio::sync::oneshot::channel();
    let id = NEXT.fetch_add(1, Ordering::SeqCst);
    if live.tx.send(Event::Command { id, name: name.to_string(), args, reply }).is_err() {
        return json!({ "ok": false, "error": "the connector stopped" });
    }
    match tokio::time::timeout(COMMAND_TIMEOUT, wait).await {
        Ok(Ok(Ok(value))) => json!({ "ok": true, "json": value }),
        Ok(Ok(Err(e))) => json!({ "ok": false, "error": e }),
        _ => json!({ "ok": false, "error": format!("{name} got no answer in {} s", COMMAND_TIMEOUT.as_secs()) }),
    }
}

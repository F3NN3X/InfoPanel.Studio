// The Elgato Wave Link 3 connection: its local JSON-RPC 2.0 WebSocket, read for the channels, mixes and input and output
// devices and written for their levels and mutes. Wave Link writes its port to `ws-info.json` while it runs and only accepts the
// Stream Deck plugin's origin. It reconnects with a growing delay while Wave Link is closed. The frames are built and parsed in
// `wavelink_wire`; the level meters Wave Link pushes go to `meters` and are read only while a stream is open on them.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde_json::Value;
use tokio::sync::mpsc;
use tokio::time::{interval, sleep, sleep_until, timeout, Instant, MissedTickBehavior};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::Message;

use super::act::WlAct;
use super::meters::{MeterHub, MeterStore};
use super::state::{WaveLinkState, WlStatus};
use super::wire::{self, classify, Incoming, Reads};

/// Notifications arriving together are read once.
const DEBOUNCE: Duration = Duration::from_millis(50);
/// A full read when no notification asked for one (a missed event).
const SAFETY_REFRESH: Duration = Duration::from_secs(30);
/// Requests waiting for an answer; beyond this Wave Link has stopped answering.
const MAX_PENDING: usize = 256;

/// Where Wave Link leaves its port, under the user's local app data.
pub fn ws_info_path(local_app_data: &Path) -> PathBuf {
    local_app_data.join("Packages").join("Elgato.WaveLink_g54w8ztgkx496").join("LocalState").join("ws-info.json")
}

/// The port in `ws-info.json` (`{"port":N}`).
pub fn parse_port(text: &str) -> Option<u16> {
    let port = serde_json::from_str::<Value>(text).ok()?.get("port")?.as_u64()?;
    u16::try_from(port).ok().filter(|p| *p != 0)
}

/// How long it waits for Wave Link.
#[derive(Debug, Clone, Copy)]
pub struct Timing {
    /// Looking for `ws-info.json` while there is none: cheap, so often.
    pub absent_poll: Duration,
    /// To connect, and to answer a request; past it the attempt has failed.
    pub connect: Duration,
    pub request: Duration,
    /// Between connection attempts to a port that is there: it doubles from the first up to the second while they fail.
    pub reconnect_min: Duration,
    pub reconnect_max: Duration,
    /// Between the meter reports (about 20 a second) while a stream is open on them.
    pub meter_tick: Duration,
}

impl Default for Timing {
    fn default() -> Self {
        Self {
            absent_poll: Duration::from_secs(3),
            connect: Duration::from_secs(3),
            request: Duration::from_secs(3),
            reconnect_min: Duration::from_secs(5),
            reconnect_max: Duration::from_secs(60),
            meter_tick: Duration::from_millis(50),
        }
    }
}

/// What a request in flight asked for.
enum Pending {
    Read(Reads),
    /// A write or a meter subscription: nothing to do with the answer but log a refusal.
    Write,
}

/// The connection: `run` is the supervised task, `send` queues a write.
pub struct WaveLink {
    ws_info: Option<PathBuf>,
    timing: Timing,
    state: Mutex<WaveLinkState>,
    meters: Arc<MeterHub>,
    on_change: Box<dyn Fn() + Send + Sync>,
    commands: mpsc::UnboundedSender<WlAct>,
    inbox: tokio::sync::Mutex<mpsc::UnboundedReceiver<WlAct>>,
}

impl WaveLink {
    /// `ws_info` is Wave Link's `ws-info.json` (None: there is no Wave Link on this machine); `on_change` runs on every change of the state.
    pub fn new(ws_info: Option<PathBuf>, on_change: impl Fn() + Send + Sync + 'static) -> Self {
        let (commands, inbox) = mpsc::unbounded_channel();
        Self {
            ws_info,
            timing: Timing::default(),
            state: Mutex::new(WaveLinkState::new(WlStatus::Absent)),
            meters: MeterHub::new(),
            on_change: Box::new(on_change),
            commands,
            inbox: tokio::sync::Mutex::new(inbox),
        }
    }

    /// The same with other waits (the tests').
    pub fn with_timing(mut self, timing: Timing) -> Self {
        self.timing = timing;
        self
    }

    pub fn state(&self) -> WaveLinkState {
        self.state.lock().unwrap_or_else(PoisonError::into_inner).clone()
    }

    /// The meters, for the streams that carry them.
    pub fn meters(&self) -> &Arc<MeterHub> {
        &self.meters
    }

    /// Queues a write; false when Wave Link isn't connected.
    pub fn send(&self, act: WlAct) -> bool {
        self.state().status == WlStatus::Up && self.commands.send(act).is_ok()
    }

    fn update(&self, change: impl FnOnce(&mut WaveLinkState)) {
        {
            let mut state = self.state.lock().unwrap_or_else(PoisonError::into_inner);
            let mut next = state.clone();
            change(&mut next);
            if next == *state {
                return;
            }
            *state = next;
        }
        (self.on_change)();
    }

    fn port(&self) -> Option<u16> {
        parse_port(&std::fs::read_to_string(self.ws_info.as_deref()?).ok()?)
    }

    /// Follows Wave Link while it runs, and looks for it again after a growing delay. Never returns.
    pub async fn run(&self) {
        let mut delay = self.timing.reconnect_min;
        loop {
            let Some(port) = self.port() else {
                // Wave Link isn't running: look again soon, whatever happened before.
                self.update(|s| *s = WaveLinkState::new(WlStatus::Absent));
                delay = self.timing.reconnect_min;
                sleep(self.timing.absent_poll).await;
                continue;
            };
            self.update(|s| *s = WaveLinkState::new(WlStatus::Connecting));
            self.session(port, &mut delay).await;
            self.update(|s| *s = WaveLinkState::new(WlStatus::Connecting));
            // The meters go with the connection: a stream shows them at silence, not frozen.
            self.meters.publish(Vec::new());
            sleep(delay).await;
            delay = (delay * 2).min(self.timing.reconnect_max);
        }
    }

    /// The keys of the meters Wave Link's inventory now lists (an input's sub id is unknown here: its device's and inputs' ids count).
    fn meter_keys(&self) -> HashSet<String> {
        use super::meters::MeterKind::{Channel, Device, Input, Mix};
        let state = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        let channels = state.channels.iter().map(|c| Channel.key(&c.id));
        let mixes = state.mixes.iter().map(|m| Mix.key(&m.id));
        let outputs = state.output_devices.iter().map(|d| Device.key(&d.id));
        let inputs = state.input_devices.iter().flat_map(|d| d.inputs.iter().map(|i| Input.key(&i.id)).chain([Input.key(&d.id)]));
        channels.chain(mixes).chain(outputs).chain(inputs).collect()
    }

    /// Takes in one read's answer. `up` is set once the first read of everything is done.
    fn apply(&self, read: Reads, result: &Value, up: bool) {
        self.update(|s| {
            match read {
                Reads::APP => s.app_version = wire::version_of(result),
                Reads::INPUTS => s.input_devices = wire::input_devices_of(result),
                Reads::OUTPUTS => s.output_devices = wire::output_devices_of(result),
                Reads::CHANNELS => s.channels = wire::channels_of(result),
                _ => s.mixes = wire::mixes_of(result),
            }
            if up {
                s.status = WlStatus::Up;
            }
        });
    }

    /// One connection, until it closes or fails. `delay` goes back to its minimum once Wave Link has answered.
    async fn session(&self, port: u16, delay: &mut Duration) {
        let Ok(mut upgrade) = format!("ws://127.0.0.1:{port}").into_client_request() else {
            return;
        };
        // Wave Link answers only the Stream Deck plugin's origin.
        upgrade.headers_mut().insert("Origin", HeaderValue::from_static("streamdeck://"));
        // A port that takes the connection but never finishes the handshake must not hold this up.
        let Ok(Ok((mut socket, _))) = timeout(self.timing.connect, tokio_tungstenite::connect_async(upgrade)).await else {
            return;
        };
        let mut inbox = self.inbox.lock().await;
        // Writes queued for an earlier connection are stale now.
        while inbox.try_recv().is_ok() {}
        let mut pending: HashMap<u64, (Pending, Instant)> = HashMap::new();
        let mut next_id = 0u64;
        // The reads not yet answered once (Up needs them all), and the ones to ask for now.
        let (mut first, mut dirty) = (Reads::ALL, Reads::ALL);
        let mut due = Some(Instant::now());
        let mut refresh = interval(SAFETY_REFRESH);
        refresh.tick().await;
        let mut sweep = interval(self.timing.request / 2);
        let mut meter_tick = interval(self.timing.meter_tick);
        meter_tick.set_missed_tick_behavior(MissedTickBehavior::Skip);
        let mut store = MeterStore::default();
        // The mixes whose meter this connection has asked for: Wave Link sends the others unasked, the mixes' on request.
        let mut subscribed: HashSet<String> = HashSet::new();
        let mut subscribers = self.meters.watch_subscribers();
        let mut subscribe_due = true;
        loop {
            if std::mem::take(&mut subscribe_due) && self.meters.subscribers() > 0 {
                for mix in self.state().mixes {
                    if !subscribed.insert(mix.id.clone()) {
                        continue;
                    }
                    next_id += 1;
                    pending.insert(next_id, (Pending::Write, Instant::now()));
                    if socket
                        .send(Message::text(wire::request(next_id, "setSubscription", Some(wire::mix_subscription(&mix.id)))))
                        .await
                        .is_err()
                    {
                        return;
                    }
                }
            }
            tokio::select! {
                frame = socket.next() => {
                    let Some(Ok(frame)) = frame else { return };
                    let Message::Text(data) = frame else {
                        if matches!(frame, Message::Close(_)) {
                            return;
                        }
                        continue;
                    };
                    // Meters arrive about 20 times a second whether anyone looks or not: unread while no stream is open.
                    if data.as_str().contains("\"levelMeterChanged\"") && self.meters.subscribers() == 0 {
                        continue;
                    }
                    match classify(data.as_str()) {
                        Incoming::Response { id, result } => match (pending.remove(&id).map(|(kind, _)| kind), result) {
                            (Some(Pending::Read(read)), result) => {
                                let before = self.meter_keys();
                                let up = first.minus(read).is_empty();
                                first = first.minus(read);
                                match result {
                                    Ok(result) => {
                                        *delay = self.timing.reconnect_min;
                                        self.apply(read, &result, up);
                                    }
                                    // A list Wave Link won't give (an older version) stays empty; the rest is still worth showing.
                                    Err(message) => {
                                        log::debug!(target: "server", "Wave Link refused {}: {message}", read.method());
                                        self.update(|s| if up { s.status = WlStatus::Up });
                                    }
                                }
                                let after = self.meter_keys();
                                store.retain(|key| after.contains(key) || !before.contains(key));
                                if read == Reads::MIXES {
                                    subscribe_due = true;
                                }
                            }
                            (Some(Pending::Write), Err(message)) => log::debug!(target: "server", "Wave Link refused a request: {message}"),
                            _ => {}
                        },
                        Incoming::Dirty(reads) => {
                            dirty = dirty.union(reads);
                            due.get_or_insert(Instant::now() + DEBOUNCE);
                        }
                        Incoming::Meters(readings) => {
                            for reading in &readings {
                                store.update(reading);
                            }
                        }
                        Incoming::Other => {}
                    }
                }
                act = inbox.recv() => {
                    let Some(act) = act else { return };
                    for (method, params) in wire::writes_of(&act) {
                        next_id += 1;
                        pending.insert(next_id, (Pending::Write, Instant::now()));
                        if socket.send(Message::text(wire::request(next_id, method, Some(params)))).await.is_err() {
                            return;
                        }
                    }
                }
                () = async { match due { Some(at) => sleep_until(at).await, None => std::future::pending().await } } => {
                    due = None;
                    if pending.len() > MAX_PENDING {
                        return;
                    }
                    for read in std::mem::replace(&mut dirty, Reads::NONE).each() {
                        next_id += 1;
                        pending.insert(next_id, (Pending::Read(read), Instant::now()));
                        if socket.send(Message::text(wire::request(next_id, read.method(), None))).await.is_err() {
                            return;
                        }
                    }
                }
                _ = sweep.tick() => {
                    // Wave Link has stopped answering: this connection is no good.
                    if pending.values().any(|(_, sent)| sent.elapsed() > self.timing.request) {
                        return;
                    }
                }
                _ = refresh.tick() => {
                    dirty = dirty.union(Reads::LISTS);
                    due.get_or_insert(Instant::now());
                }
                _ = meter_tick.tick(), if self.meters.subscribers() > 0 => {
                    self.meters.publish(store.take());
                }
                _ = subscribers.changed() => {
                    subscribers.borrow_and_update();
                    if self.meters.subscribers() == 0 {
                        store.clear();
                    } else {
                        subscribe_due = true;
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tokio::net::TcpListener;

    const APP_INFO: &str = include_str!("fixtures/app-info.json");
    const INPUTS: &str = include_str!("fixtures/input-devices.json");
    const OUTPUTS: &str = include_str!("fixtures/output-devices.json");
    const CHANNELS: &str = include_str!("fixtures/channels.json");
    const MIXES: &str = include_str!("fixtures/mixes.json");
    const METERS: &str = include_str!("fixtures/meters.json");
    /// The captured "Music" channel's id and its place in the captured channels.
    const MUSIC: &str = "PCM_OUT_00_V_00_SD1";

    #[test]
    fn reads_the_port_from_ws_info() {
        assert_eq!(parse_port(r#"{"port":1884}"#), Some(1884));
        assert_eq!(parse_port(r#"{"port":1884,"other":true}"#), Some(1884));
        for bad in ["", "{}", r#"{"port":"1884"}"#, r#"{"port":0}"#, r#"{"port":70000}"#, "1884"] {
            assert_eq!(parse_port(bad), None, "{bad}");
        }
    }

    /// What a fake Wave Link does besides answering the reads.
    #[derive(Clone, Copy, Default)]
    struct Fake {
        /// Pushes the captured meter frames about every 10 ms, as Wave Link does unasked.
        push_meters: bool,
        /// A read it never answers.
        withhold: Option<&'static str>,
        /// A read it answers with an error.
        refuse: Option<&'static str>,
    }

    fn result_of(frame: &str) -> Value {
        match classify(frame) {
            Incoming::Response { result: Ok(result), .. } => result,
            other => panic!("not a response: {other:?}"),
        }
    }

    /// A one-connection Wave Link: checks the origin, answers the five reads from the captured frames, announces a channel change
    /// after a write, and reports every frame that isn't a read (writes, subscriptions).
    #[allow(clippy::result_large_err)]
    async fn fake_wave_link(listener: TcpListener, writes: mpsc::UnboundedSender<Value>, fake: Fake) {
        let (stream, _) = listener.accept().await.unwrap();
        let mut socket = tokio_tungstenite::accept_hdr_async(
            stream,
            |request: &tokio_tungstenite::tungstenite::handshake::server::Request,
             response: tokio_tungstenite::tungstenite::handshake::server::Response| {
                assert_eq!(request.headers().get("origin").unwrap(), "streamdeck://");
                Ok(response)
            },
        )
        .await
        .unwrap();
        let meter_frames: Vec<Value> = serde_json::from_str(METERS).unwrap();
        let mut tick = interval(Duration::from_millis(10));
        let mut sent = 0usize;
        let mut music_level = 0.4;
        loop {
            let data = tokio::select! {
                frame = socket.next() => match frame {
                    Some(Ok(Message::Text(data))) => data,
                    _ => return,
                },
                _ = tick.tick(), if fake.push_meters => {
                    socket.send(Message::text(meter_frames[sent % meter_frames.len()].to_string())).await.unwrap();
                    sent += 1;
                    continue;
                }
            };
            let frame: Value = serde_json::from_str(data.as_str()).unwrap();
            let id = frame["id"].clone();
            let method = frame["method"].as_str().unwrap().to_owned();
            let method = method.as_str();
            if fake.withhold == Some(method) {
                continue;
            }
            let reply = |result: Value| json!({ "jsonrpc": "2.0", "id": id, "result": result }).to_string();
            let text = match method {
                _ if fake.refuse == Some(method) => {
                    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": "unknown method" } }).to_string()
                }
                "getApplicationInfo" => reply(result_of(APP_INFO)),
                "getInputDevices" => reply(result_of(INPUTS)),
                "getOutputDevices" => reply(result_of(OUTPUTS)),
                "getMixes" => reply(result_of(MIXES)),
                "getChannels" => {
                    let mut result = result_of(CHANNELS);
                    if let Some(channel) = result["channels"].as_array_mut().unwrap().iter_mut().find(|c| c["id"] == MUSIC) {
                        channel["level"] = json!(music_level);
                    }
                    reply(result)
                }
                _ => {
                    if let Some(level) = frame["params"]["level"].as_f64() {
                        music_level = level;
                    }
                    writes.send(frame).unwrap();
                    socket.send(Message::text(reply(json!({})))).await.unwrap();
                    if method == "setChannel" {
                        socket
                            .send(Message::text(json!({ "jsonrpc": "2.0", "method": "channelChanged", "params": {} }).to_string()))
                            .await
                            .unwrap();
                    }
                    continue;
                }
            };
            socket.send(Message::text(text)).await.unwrap();
        }
    }

    async fn until(link: &WaveLink, what: &str, want: impl Fn(&WaveLinkState) -> bool) {
        for _ in 0..300 {
            if want(&link.state()) {
                return;
            }
            sleep(Duration::from_millis(20)).await;
        }
        panic!("{what}: {:?}", link.state().status);
    }

    fn fast() -> Timing {
        Timing {
            absent_poll: Duration::from_millis(20),
            connect: Duration::from_millis(200),
            request: Duration::from_millis(300),
            reconnect_min: Duration::from_millis(50),
            reconnect_max: Duration::from_millis(100),
            meter_tick: Duration::from_millis(20),
        }
    }

    async fn until_up(link: &WaveLink) {
        until(link, "not up", |s| s.status == WlStatus::Up && !s.channels.is_empty()).await;
    }

    struct Rig {
        link: Arc<WaveLink>,
        written: mpsc::UnboundedReceiver<Value>,
        server: tokio::task::JoinHandle<()>,
        task: tokio::task::JoinHandle<()>,
        _dir: tempfile::TempDir,
    }

    impl Drop for Rig {
        fn drop(&mut self) {
            self.task.abort();
            self.server.abort();
        }
    }

    /// A link following a fake Wave Link, already running.
    async fn rig(fake: Fake) -> Rig {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let dir = tempfile::tempdir().unwrap();
        let info = dir.path().join("ws-info.json");
        std::fs::write(&info, format!(r#"{{"port":{port}}}"#)).unwrap();
        let (writes, written) = mpsc::unbounded_channel();
        let server = tokio::spawn(fake_wave_link(listener, writes, fake));
        let link = Arc::new(WaveLink::new(Some(info), || {}).with_timing(fast()));
        let task = tokio::spawn({
            let link = Arc::clone(&link);
            async move { link.run().await }
        });
        Rig { link, written, server, task, _dir: dir }
    }

    #[tokio::test]
    async fn follows_wave_link_and_writes_through_it_then_reports_it_gone() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let dir = tempfile::tempdir().unwrap();
        let info = dir.path().join("ws-info.json");
        let (writes, mut written) = mpsc::unbounded_channel();
        let server = tokio::spawn(fake_wave_link(listener, writes, Fake::default()));

        let changes = Arc::new(AtomicUsize::new(0));
        let link = Arc::new(WaveLink::new(Some(info.clone()), {
            let changes = Arc::clone(&changes);
            move || {
                changes.fetch_add(1, Ordering::SeqCst);
            }
        }));
        // No ws-info.json: Wave Link is absent, and a write has nowhere to go.
        assert_eq!(link.state().status, WlStatus::Absent);
        assert!(!link.send(WlAct::Mix { id: "m1".into(), level: Some(10), muted: None }));
        std::fs::write(&info, format!(r#"{{"port":{port}}}"#)).unwrap();
        let task = tokio::spawn({
            let link = Arc::clone(&link);
            async move { link.run().await }
        });

        tokio::time::timeout(Duration::from_secs(5), until_up(&link)).await.expect("connects");
        let state = link.state();
        assert_eq!(state.app_version, "3.5.0.5259");
        assert_eq!((state.channels.len(), state.mixes.len(), state.input_devices.len(), state.output_devices.len()), (5, 5, 2, 3));
        assert_eq!(state.channels.iter().find(|c| c.id == MUSIC).map(|c| (c.name.as_str(), c.level)), Some(("Music", 40)));

        assert!(link.send(WlAct::Channel { id: MUSIC.into(), mix: None, level: Some(80), muted: None }));
        let frame = tokio::time::timeout(Duration::from_secs(5), written.recv()).await.unwrap().unwrap();
        assert_eq!((frame["method"].as_str(), frame["params"]["id"].as_str()), (Some("setChannel"), Some(MUSIC)));
        // The channelChanged that follows makes it read the channels again.
        tokio::time::timeout(
            Duration::from_secs(5),
            until(&link, "no follow", |s| s.channels.iter().any(|c| c.id == MUSIC && c.level == 80)),
        )
        .await
        .expect("follows the change");
        assert!(changes.load(Ordering::SeqCst) >= 5);

        server.abort();
        tokio::time::timeout(
            Duration::from_secs(5),
            until(&link, "not down", |s| s.status == WlStatus::Connecting && s.channels.is_empty()),
        )
        .await
        .expect("connecting again, with nothing left of the old inventory, once the socket closes");
        task.abort();
    }

    #[tokio::test]
    async fn is_connecting_until_every_read_has_been_answered() {
        let rig = rig(Fake { withhold: Some("getMixes"), ..Fake::default() }).await;
        // The channels arrive and the mixes never do (past the request timeout it gives the connection up and retries): never Up.
        for _ in 0..20 {
            assert_ne!(rig.link.state().status, WlStatus::Up);
            sleep(Duration::from_millis(15)).await;
        }
        assert!(!rig.link.send(WlAct::Mix { id: "m".into(), level: Some(1), muted: None }), "a write has nowhere to go before Up");
    }

    #[tokio::test]
    async fn goes_up_without_a_list_wave_link_refuses() {
        let rig = rig(Fake { refuse: Some("getOutputDevices"), ..Fake::default() }).await;
        tokio::time::timeout(Duration::from_secs(5), until_up(&rig.link)).await.expect("up past the refusal");
        let state = rig.link.state();
        assert!(state.output_devices.is_empty() && !state.input_devices.is_empty() && !state.mixes.is_empty());
    }

    #[tokio::test]
    async fn gives_up_on_a_handshake_that_never_completes_and_on_a_connection_that_never_answers() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let dir = tempfile::tempdir().unwrap();
        let info = dir.path().join("ws-info.json");
        std::fs::write(&info, format!(r#"{{"port":{port}}}"#)).unwrap();
        let (writes, _written) = mpsc::unbounded_channel();
        let server = tokio::spawn(async move {
            // First: the TCP connection is taken and nothing more happens.
            let (_hung, _) = listener.accept().await.unwrap();
            // Second: the handshake completes but no request is ever answered.
            let (stream, _) = listener.accept().await.unwrap();
            let _silent = tokio_tungstenite::accept_async(stream).await.unwrap();
            fake_wave_link(listener, writes, Fake::default()).await;
        });
        let link = Arc::new(WaveLink::new(Some(info), || {}).with_timing(fast()));
        let task = tokio::spawn({
            let link = Arc::clone(&link);
            async move { link.run().await }
        });
        // Meanwhile the port is there and Wave Link doesn't answer: connecting, never up.
        sleep(Duration::from_millis(100)).await;
        assert_eq!(link.state().status, WlStatus::Connecting);
        // Reaching Up means the third connection was made: the first two were given up on.
        tokio::time::timeout(Duration::from_secs(5), until_up(&link)).await.expect("retries past both");
        task.abort();
        server.abort();
    }

    #[tokio::test]
    async fn notices_wave_link_starting_without_waiting_out_a_backoff() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let dir = tempfile::tempdir().unwrap();
        let info = dir.path().join("ws-info.json");
        let (writes, _written) = mpsc::unbounded_channel();
        let server = tokio::spawn(fake_wave_link(listener, writes, Fake::default()));
        // The delay between attempts at a port is long here; looking for the file must not use it.
        let timing = Timing { reconnect_min: Duration::from_secs(30), reconnect_max: Duration::from_secs(60), ..fast() };
        let link = Arc::new(WaveLink::new(Some(info.clone()), || {}).with_timing(timing));
        let task = tokio::spawn({
            let link = Arc::clone(&link);
            async move { link.run().await }
        });
        sleep(Duration::from_millis(300)).await;
        assert_eq!(link.state().status, WlStatus::Absent);
        std::fs::write(&info, format!(r#"{{"port":{port}}}"#)).unwrap();
        tokio::time::timeout(Duration::from_secs(5), until_up(&link)).await.expect("up soon after the file appears");
        task.abort();
        server.abort();
    }

    #[tokio::test]
    async fn drops_writes_queued_for_an_earlier_connection() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let dir = tempfile::tempdir().unwrap();
        let info = dir.path().join("ws-info.json");
        std::fs::write(&info, format!(r#"{{"port":{port}}}"#)).unwrap();
        let (writes, mut written) = mpsc::unbounded_channel();
        let server = tokio::spawn(fake_wave_link(listener, writes, Fake::default()));
        let link = Arc::new(WaveLink::new(Some(info), || {}).with_timing(fast()));
        // A write that got in the queue before this connection existed.
        link.commands.send(WlAct::Mix { id: "m1".into(), level: Some(5), muted: None }).unwrap();
        let task = tokio::spawn({
            let link = Arc::clone(&link);
            async move { link.run().await }
        });
        tokio::time::timeout(Duration::from_secs(5), until_up(&link)).await.expect("connects");
        sleep(Duration::from_millis(150)).await;
        assert!(written.try_recv().is_err(), "the stale write was not replayed");
        task.abort();
        server.abort();
    }

    fn keys_of(event: &Value) -> Vec<String> {
        event["meters"].as_object().unwrap().keys().cloned().collect()
    }

    fn event_of(bytes: &axum::body::Bytes) -> Value {
        serde_json::from_str(std::str::from_utf8(bytes).unwrap().strip_prefix("data: ").unwrap().trim_end()).unwrap()
    }

    #[tokio::test]
    async fn does_no_meter_work_while_no_stream_is_open() {
        let mut rig = rig(Fake { push_meters: true, ..Fake::default() }).await;
        tokio::time::timeout(Duration::from_secs(5), until_up(&rig.link)).await.expect("connects");
        // Wave Link pushes meters all the while; with no one listening nothing is asked for, kept or sent.
        sleep(Duration::from_millis(250)).await;
        assert!(rig.written.try_recv().is_err(), "no meter subscription without a stream");
        let hub = rig.link.meters();
        assert_eq!(hub.subscribers(), 0);
        let (snapshot, mut rx, guard) = hub.subscribe();
        assert_eq!(event_of(&snapshot)["meters"], json!({}), "nothing was kept for a stream that was not there");
        // Opening one starts it all: the mixes' meters are asked for, and the changes flow.
        let mut asked = HashSet::new();
        while asked.len() < 5 {
            let frame = tokio::time::timeout(Duration::from_secs(5), rig.written.recv()).await.unwrap().unwrap();
            assert_eq!(frame["method"], "setSubscription");
            assert_eq!(frame["params"]["levelMeterChanged"]["isEnabled"], true);
            asked.insert(frame["params"]["levelMeterChanged"]["id"].as_str().unwrap().to_string());
        }
        let expected: HashSet<String> =
            result_of(MIXES)["mixes"].as_array().unwrap().iter().map(|m| m["id"].as_str().unwrap().to_string()).collect();
        assert_eq!(asked, expected);
        let first = event_of(&tokio::time::timeout(Duration::from_secs(5), rx.recv()).await.unwrap().unwrap());
        assert!(keys_of(&first).contains(&"channel:PCM_OUT_00_V_04_SD3".to_string()));
        assert!(first["meters"]["channel:PCM_OUT_00_V_04_SD3"]["left"].as_f64().unwrap() > 0.0);

        // Closing it stops it: nothing more is sent, and what was kept is gone.
        drop(guard);
        sleep(Duration::from_millis(100)).await;
        while rx.try_recv().is_ok() {}
        sleep(Duration::from_millis(200)).await;
        assert!(rx.try_recv().is_err(), "no meter events after the last stream closed");
        assert_eq!(hub.subscribers(), 0);
        assert_eq!(event_of(&hub.snapshot())["meters"], json!({}));
        // Asked for once per connection, not again for the next stream.
        let (_, _rx2, _guard2) = hub.subscribe();
        sleep(Duration::from_millis(150)).await;
        assert!(rig.written.try_recv().is_err(), "the mixes' meters are already on");
    }

    #[tokio::test]
    async fn takes_the_meters_away_when_the_connection_drops() {
        let rig = rig(Fake { push_meters: true, ..Fake::default() }).await;
        tokio::time::timeout(Duration::from_secs(5), until_up(&rig.link)).await.expect("connects");
        let (_, mut rx, _guard) = rig.link.meters().subscribe();
        let first = event_of(&tokio::time::timeout(Duration::from_secs(5), rx.recv()).await.unwrap().unwrap());
        assert!(!keys_of(&first).is_empty());
        rig.server.abort();
        // The delta that follows lists them as removed, so a page drops them to silence.
        let removed = loop {
            let event = event_of(&tokio::time::timeout(Duration::from_secs(5), rx.recv()).await.unwrap().unwrap());
            if !event["removed"].as_array().unwrap().is_empty() {
                break event["removed"].as_array().unwrap().len();
            }
        };
        assert!(removed >= first["meters"].as_object().unwrap().len());
        assert_eq!(event_of(&rig.link.meters().snapshot())["meters"], json!({}));
    }
}

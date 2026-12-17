// Wave Link's level meters, kept apart from the audio state: Wave Link pushes them about 20 times a second, and the state's
// event carries a full snapshot, which is too much to send at that pace. Readings gather in a `MeterStore` (the peak of each
// meter since the last report); every tick the connection hands them to the `MeterHub`, which sends the meters that changed
// to the streams open on `/events/wavelink-meters`, and sends nothing while none is open. A stream starts with every meter as
// it stands, so a page that opens late doesn't wait for a quiet meter to move. While no stream is open the connection reads no
// meter frames, so the store's values age: when a stream opens again, the ones older than a second are zeroed (see `expire`)
// and the rest, which are current to within that second, are kept. The hub also caps the streams, per client and in all.

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use axum::body::Bytes;
use serde_json::{json, Map, Value};
use tokio::sync::{broadcast, watch};

use super::scale;
use crate::sse::{self, Sequenced};

/// What a meter measures; selects the key it is sent under.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum MeterKind {
    /// An output device (after the mix, before its volume).
    Device,
    Channel,
    /// A hardware input, such as a Wave mic.
    Input,
    Mix,
}

impl MeterKind {
    fn prefix(self) -> &'static str {
        match self {
            Self::Device => "device",
            Self::Channel => "channel",
            Self::Input => "input",
            Self::Mix => "mix",
        }
    }

    /// The key a meter is sent under: `channel:<id>`.
    pub fn key(self, id: &str) -> String {
        format!("{}:{id}", self.prefix())
    }
}

/// One meter in a `levelMeterChanged` frame, each side 0..1; a side Wave Link left out is None.
#[derive(Debug, Clone, PartialEq)]
pub struct MeterReading {
    pub kind: MeterKind,
    pub id: String,
    pub left: Option<f64>,
    pub right: Option<f64>,
    /// The key of the device an input meter's `subId` belongs to: when the device goes, so does the meter.
    pub owner: Option<String>,
}

/// A meter as it is sent: each side as a percent (0..100, 2 decimals) and as dBFS (None for silence).
#[derive(Debug, Clone, PartialEq)]
pub struct MeterEntry {
    pub key: String,
    pub left: f64,
    pub right: f64,
    pub left_db: Option<f64>,
    pub right_db: Option<f64>,
}

impl MeterEntry {
    fn new(key: String, left: f64, right: f64) -> Self {
        Self {
            key,
            left: scale::round2(left * 100.0),
            right: scale::round2(right * 100.0),
            left_db: scale::meter_db(left),
            right_db: scale::meter_db(right),
        }
    }

    fn json(&self) -> Value {
        json!({ "left": self.left, "right": self.right, "leftDb": self.left_db, "rightDb": self.right_db })
    }
}

struct Slot {
    owner: Option<String>,
    /// When a reading last arrived.
    at: Instant,
    last: (f64, f64),
    peak: (f64, f64),
    fresh: bool,
}

/// The peak of each meter since the last `take`. A slot keeps the highest level seen in the window, and with no reading since the
/// last take it repeats the last value: Wave Link sends only meters that moved, so a steady one is never re-sent.
#[derive(Default)]
pub struct MeterStore {
    slots: BTreeMap<String, Slot>,
}

impl MeterStore {
    pub fn update(&mut self, reading: &MeterReading) {
        let slot = self.slots.entry(reading.kind.key(&reading.id)).or_insert(Slot {
            owner: None,
            at: Instant::now(),
            last: (0.0, 0.0),
            peak: (0.0, 0.0),
            fresh: false,
        });
        slot.owner.clone_from(&reading.owner);
        slot.at = Instant::now();
        // A reading with one side keeps the other at its last value.
        let (left, right) = (reading.left.unwrap_or(slot.last.0), reading.right.unwrap_or(slot.last.1));
        slot.last = (left, right);
        slot.peak = if slot.fresh { (slot.peak.0.max(left), slot.peak.1.max(right)) } else { (left, right) };
        slot.fresh = true;
    }

    /// Every known meter (its window's peak, else its last value), and a new window.
    pub fn take(&mut self) -> Vec<MeterEntry> {
        self.slots
            .iter_mut()
            .map(|(key, slot)| {
                let (left, right) = if slot.fresh { slot.peak } else { slot.last };
                slot.fresh = false;
                MeterEntry::new(key.clone(), left, right)
            })
            .collect()
    }

    /// Drops the meters `keep` refuses, given a meter's key and its owner's (what left Wave Link's inventory).
    pub fn retain(&mut self, keep: impl Fn(&str, Option<&str>) -> bool) {
        self.slots.retain(|key, slot| keep(key, slot.owner.as_deref()));
    }

    /// Sets to silence the meters no reading has updated for `max_age` as of `now`: what Wave Link last said of them is too old
    /// to show as their level.
    pub fn expire(&mut self, now: Instant, max_age: Duration) {
        for slot in self.slots.values_mut().filter(|slot| now.saturating_duration_since(slot.at) > max_age) {
            (slot.last, slot.peak, slot.fresh) = ((0.0, 0.0), (0.0, 0.0), false);
        }
    }
}

#[derive(Default)]
struct Inner {
    /// What the streams have been sent so far, by key.
    current: BTreeMap<String, MeterEntry>,
    /// The number of the last event sent, which a snapshot carries so a reader can tell older events from newer.
    seq: u64,
    /// The open streams by client.
    clients: HashMap<String, usize>,
}

/// The streams one client may hold open, and all clients together: each is a stream of work on this PC, and a kiosk is not
/// the one asking. A PC with several windows, or kiosks behind one address, shares a client.
const PER_CLIENT_MAX: usize = 16;
const TOTAL_MAX: usize = 32;

/// The meters the open streams carry, and how many streams are open.
pub struct MeterHub {
    inner: Mutex<Inner>,
    events: broadcast::Sender<Sequenced>,
    subscribers: watch::Sender<usize>,
}

/// Holds one open stream's place in the hub's count; dropping it (the client left) gives it up.
pub struct MeterGuard {
    hub: Arc<MeterHub>,
    client: String,
}

impl Drop for MeterGuard {
    fn drop(&mut self) {
        let mut inner = self.hub.inner.lock().unwrap_or_else(PoisonError::into_inner);
        self.hub.subscribers.send_modify(|n| *n = n.saturating_sub(1));
        if let Some(open) = inner.clients.get_mut(&self.client) {
            *open -= 1;
            if *open == 0 {
                inner.clients.remove(&self.client);
            }
        }
        if *self.hub.subscribers.borrow() == 0 {
            inner.current.clear();
        }
    }
}

impl MeterHub {
    pub fn new() -> Arc<Self> {
        Arc::new(Self { inner: Mutex::new(Inner::default()), events: broadcast::channel(16).0, subscribers: watch::channel(0).0 })
    }

    /// How many streams are open.
    pub fn subscribers(&self) -> usize {
        *self.subscribers.borrow()
    }

    /// Changes whenever a stream opens or closes.
    pub fn watch_subscribers(&self) -> watch::Receiver<usize> {
        self.subscribers.subscribe()
    }

    /// Opens a stream's place for `client`: every meter as it stands now (an event), the changes after it, and the guard to keep
    /// while it lives. The snapshot and the receiver are taken together, so no change falls between them. None when that client
    /// already holds its share of streams, or all are taken.
    pub fn subscribe(self: &Arc<Self>, client: &str) -> Option<(Sequenced, broadcast::Receiver<Sequenced>, MeterGuard)> {
        let mut inner = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
        if *self.subscribers.borrow() >= TOTAL_MAX || inner.clients.get(client).copied().unwrap_or(0) >= PER_CLIENT_MAX {
            return None;
        }
        *inner.clients.entry(client.to_string()).or_default() += 1;
        self.subscribers.send_modify(|n| *n += 1);
        let snapshot = (inner.seq, full_event(&inner.current));
        Some((snapshot, self.events.subscribe(), MeterGuard { hub: Arc::clone(self), client: client.to_string() }))
    }

    /// Every meter as it stands, for a stream that fell behind and lost changes.
    pub fn snapshot(&self) -> Sequenced {
        let inner = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
        (inner.seq, full_event(&inner.current))
    }

    /// Sends the meters in `entries` that differ from what the streams have, and the ones missing from it as removed. `entries` is
    /// every meter there is: an empty list takes them all away.
    pub fn publish(&self, entries: Vec<MeterEntry>) {
        let mut inner = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
        let next: BTreeMap<String, MeterEntry> = entries.into_iter().map(|e| (e.key.clone(), e)).collect();
        let changed: Map<String, Value> =
            next.iter().filter(|(k, e)| inner.current.get(*k) != Some(e)).map(|(k, e)| (k.clone(), e.json())).collect();
        let removed: Vec<&String> = inner.current.keys().filter(|k| !next.contains_key(*k)).collect();
        if changed.is_empty() && removed.is_empty() {
            return;
        }
        let event = sse::event(&json!({ "meters": changed, "removed": removed }).to_string());
        inner.current = next;
        inner.seq += 1;
        // No receiver is no one to tell.
        let _ = self.events.send((inner.seq, event));
    }
}

fn full_event(current: &BTreeMap<String, MeterEntry>) -> Bytes {
    let meters: Map<String, Value> = current.iter().map(|(k, e)| (k.clone(), e.json())).collect();
    sse::event(&json!({ "full": true, "meters": meters }).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reading(kind: MeterKind, id: &str, left: Option<f64>, right: Option<f64>) -> MeterReading {
        MeterReading { kind, id: id.into(), left, right, owner: None }
    }

    fn entry(key: &str, left: f64) -> MeterEntry {
        MeterEntry::new(key.into(), left, left)
    }

    #[test]
    fn a_window_reports_its_peak_then_repeats_the_last_value() {
        let mut store = MeterStore::default();
        for (l, r) in [(0.2, 0.9), (0.8, 0.1), (0.5, 0.3)] {
            store.update(&reading(MeterKind::Channel, "c", Some(l), Some(r)));
        }
        let first = &store.take()[0];
        assert_eq!(
            (first.key.as_str(), first.left, first.right, first.left_db, first.right_db),
            ("channel:c", 80.0, 90.0, Some(-12.0), Some(-6.0))
        );
        // Nothing arrived: the last value (0.5, 0.3), not the old peak and not zero.
        let quiet = &store.take()[0];
        assert_eq!((quiet.left, quiet.right), (50.0, 30.0));
        store.update(&reading(MeterKind::Channel, "c", Some(0.1), Some(0.1)));
        assert_eq!(store.take()[0].left, 10.0, "the next window's peak starts fresh");
    }

    #[test]
    fn a_missing_side_keeps_its_last_value_and_a_new_meter_starts_it_at_zero() {
        let mut store = MeterStore::default();
        store.update(&reading(MeterKind::Device, "d", Some(0.5), Some(0.25)));
        store.update(&reading(MeterKind::Device, "d", None, Some(0.75)));
        store.update(&reading(MeterKind::Input, "i", None, Some(0.5)));
        let entries = store.take();
        assert_eq!((entries[0].key.as_str(), entries[0].left, entries[0].right), ("device:d", 50.0, 75.0));
        assert_eq!(
            (entries[1].key.as_str(), entries[1].left, entries[1].left_db, entries[1].right_db),
            ("input:i", 0.0, None, Some(-30.0))
        );
    }

    #[test]
    fn kinds_with_one_id_are_separate_meters_and_retain_drops_what_left() {
        let mut store = MeterStore::default();
        store.update(&reading(MeterKind::Mix, "x", Some(0.1), None));
        store.update(&reading(MeterKind::Channel, "x", Some(0.2), None));
        assert_eq!(store.take().iter().map(|e| e.key.as_str()).collect::<Vec<_>>(), ["channel:x", "mix:x"]);
        store.retain(|key, _| key != "mix:x");
        assert_eq!(store.take().len(), 1);
    }

    #[test]
    fn an_input_meter_goes_with_its_device_whatever_its_sub_id() {
        let mut store = MeterStore::default();
        let mut sub = reading(MeterKind::Input, "mic.sub1", Some(0.5), Some(0.5));
        sub.owner = Some("input:mic".into());
        store.update(&sub);
        store.update(&reading(MeterKind::Input, "line", Some(0.5), Some(0.5)));
        store.retain(|_, owner| owner != Some("input:mic"));
        assert_eq!(store.take().iter().map(|e| e.key.as_str()).collect::<Vec<_>>(), ["input:line"]);
    }

    #[test]
    fn meters_older_than_the_limit_are_zeroed_and_the_newer_kept() {
        let mut store = MeterStore::default();
        store.update(&reading(MeterKind::Channel, "old", Some(0.8), Some(0.8)));
        let later = Instant::now() + Duration::from_secs(5);
        store.expire(later, Duration::from_secs(1));
        store.update(&reading(MeterKind::Channel, "new", Some(0.6), Some(0.6)));
        let entries = store.take();
        assert_eq!((entries[0].key.as_str(), entries[0].left, entries[0].left_db), ("channel:new", 60.0, Some(-24.0)));
        assert_eq!((entries[1].key.as_str(), entries[1].left, entries[1].right, entries[1].left_db), ("channel:old", 0.0, 0.0, None));
        // Within the limit nothing is touched.
        let mut recent = MeterStore::default();
        recent.update(&reading(MeterKind::Mix, "m", Some(0.8), Some(0.8)));
        recent.expire(Instant::now() + Duration::from_millis(200), Duration::from_secs(1));
        assert_eq!(recent.take()[0].left, 80.0);
    }

    fn data(event: &Bytes) -> Value {
        let text = std::str::from_utf8(event).unwrap();
        serde_json::from_str(text.strip_prefix("data: ").unwrap().trim_end()).unwrap()
    }

    fn open(hub: &Arc<MeterHub>, client: &str) -> (Sequenced, broadcast::Receiver<Sequenced>, MeterGuard) {
        hub.subscribe(client).expect("a stream")
    }

    #[test]
    fn publishing_sends_only_what_changed_and_what_went() {
        let hub = MeterHub::new();
        let (snapshot, mut rx, _guard) = open(&hub, "a");
        assert_eq!(data(&snapshot.1), json!({ "full": true, "meters": {} }));

        hub.publish(vec![entry("channel:a", 0.5), entry("mix:b", 0.25)]);
        let (seq, bytes) = rx.try_recv().unwrap();
        let first = data(&bytes);
        assert_eq!(first["meters"]["channel:a"], json!({ "left": 50.0, "right": 50.0, "leftDb": -30.0, "rightDb": -30.0 }));
        assert_eq!(first["removed"], json!([]));
        assert!(seq > snapshot.0, "events are numbered after the snapshot");

        // The same meters again: nothing to say.
        hub.publish(vec![entry("channel:a", 0.5), entry("mix:b", 0.25)]);
        assert!(rx.try_recv().is_err());

        // One moved, one left.
        hub.publish(vec![entry("channel:a", 0.75)]);
        let delta = data(&rx.try_recv().unwrap().1);
        assert_eq!(delta["meters"].as_object().unwrap().keys().collect::<Vec<_>>(), ["channel:a"]);
        assert_eq!(delta["removed"], json!(["mix:b"]));

        // Silence has no dB.
        hub.publish(vec![entry("channel:a", 0.0)]);
        assert_eq!(data(&rx.try_recv().unwrap().1)["meters"]["channel:a"]["leftDb"], Value::Null);
    }

    #[test]
    fn a_late_stream_starts_from_every_meter_and_the_hub_forgets_them_when_the_last_closes() {
        let hub = MeterHub::new();
        assert_eq!(hub.subscribers(), 0);
        let (_, _rx, first) = open(&hub, "a");
        hub.publish(vec![entry("channel:a", 0.5)]);
        let (late, _rx2, second) = open(&hub, "b");
        assert_eq!(hub.subscribers(), 2);
        assert_eq!(data(&late.1)["meters"]["channel:a"]["left"], json!(50.0));
        assert_eq!(late.0, hub.snapshot().0);
        assert_eq!(data(&hub.snapshot().1)["full"], json!(true));

        drop(first);
        assert_eq!(hub.subscribers(), 1);
        assert_eq!(data(&hub.snapshot().1)["meters"].as_object().unwrap().len(), 1);
        drop(second);
        assert_eq!(hub.subscribers(), 0);
        assert_eq!(data(&hub.snapshot().1)["meters"], json!({}), "a stream opened next starts clean, not from stale levels");
    }

    #[test]
    fn a_subscriber_count_change_wakes_the_watcher() {
        let hub = MeterHub::new();
        let mut watcher = hub.watch_subscribers();
        let (_, _rx, guard) = open(&hub, "a");
        assert!(watcher.has_changed().unwrap());
        assert_eq!(*watcher.borrow_and_update(), 1);
        drop(guard);
        assert_eq!(*watcher.borrow_and_update(), 0);
    }

    #[test]
    fn a_client_and_all_clients_together_hold_only_so_many_streams() {
        let hub = MeterHub::new();
        let mut held = Vec::new();
        for _ in 0..PER_CLIENT_MAX {
            held.push(open(&hub, "kiosk"));
        }
        assert!(hub.subscribe("kiosk").is_none(), "that client has its share");
        assert!(hub.subscribe("other").is_some(), "another still gets one");
        // A closed stream gives its place back.
        held.pop();
        assert!(hub.subscribe("kiosk").is_some());
        drop(held);
        assert_eq!(hub.subscribers(), 0, "every place was given back");

        let hub = MeterHub::new();
        let all: Vec<_> = (0..TOTAL_MAX).map(|i| open(&hub, &format!("client-{i}"))).collect();
        assert!(hub.subscribe("one-more").is_none(), "the total is full");
        drop(all);
        assert!(hub.subscribe("one-more").is_some());
    }
}

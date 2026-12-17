// Now playing, read from Windows itself: the Global System Media Transport Controls (GSMTC) session the system shows in its
// volume flyout and lock screen, so Spotify, a browser tab or any player that registers there is seen without a plugin or a
// sign-in. Only the *current* session is followed (Windows picks it); nothing is written to it, the media keys stay on media.rs.
//
// What the kiosks get: Data API-shaped readings under `media.`, on `/events/media?prefix=...` (the stream Weather and Ping use,
// so the page's sensor store reads them like any namespace). With nothing playing, or no GSMTC (another OS, a Windows without
// it), the set is empty and the widget falls back to its plugins.
//
//   media.title, media.artist, media.album, media.album-artist   text (the last three only when the player names them)
//   media.status      playing | paused | stopped | changing | opened | closed
//   media.app         the player's name as the system knows it (`Spotify`); media.app-id the raw AppUserModelId
//   media.position    ms into the track, as of media.position-at (ms since 1970, the server's clock)
//   media.duration    ms, when the player reports a length
//   media.art         /api/media/art?t=<token>: the cover, its token new for every cover so `<img>` reloads
//
// A position is not streamed every second: a player reports it when it changes (play, pause, seek, a new track), and while it
// plays the widget adds the time since `media.position-at`. The server brings the position the player last reported up to now
// before it publishes, so a reader joining late starts from the right place.
//
// The OS side is event-driven: one thread owns the WinRT objects, subscribes to the manager's current-session change and the
// session's media, playback and timeline changes, and rebuilds the snapshot when one fires. `snapshot -> readings` is pure and
// is what the tests cover; the thread is a thin adapter around it.
//
// The switch: `MEDIA_SESSION=off` (or `0`) reads nothing; a server bound by a test (`bind_with_home`) never reads this PC's session.

use std::sync::{Arc, Mutex, PoisonError};

use axum::body::Bytes;
use serde_json::json;
use tokio::sync::watch;

use crate::config::now_ms;
use crate::weather::Readings;

/// The readings' namespace.
pub const NAMESPACE: &str = "media.";
/// The biggest cover read from the system (a thumbnail is a few hundred KB at most).
#[cfg_attr(not(windows), allow(dead_code))]
const ART_MAX_BYTES: u64 = 8 * 1024 * 1024;

/// A session's playback state (`GlobalSystemMediaTransportControlsSessionPlaybackStatus`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    Closed,
    Opened,
    Changing,
    Stopped,
    Playing,
    Paused,
}

impl Status {
    /// The status of the system's enum value; None for a value this build doesn't know.
    pub fn from_code(code: i32) -> Option<Self> {
        Some(match code {
            0 => Self::Closed,
            1 => Self::Opened,
            2 => Self::Changing,
            3 => Self::Stopped,
            4 => Self::Playing,
            5 => Self::Paused,
            _ => return None,
        })
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Closed => "closed",
            Self::Opened => "opened",
            Self::Changing => "changing",
            Self::Stopped => "stopped",
            Self::Playing => "playing",
            Self::Paused => "paused",
        }
    }
}

/// What the current session says, as of `sampled_at`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Snapshot {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub album_artist: String,
    /// The session's AppUserModelId (`Spotify.exe`, `SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify`).
    pub app_id: String,
    pub status: Status,
    /// Where the track is at `sampled_at`, ms.
    pub position_ms: Option<i64>,
    pub duration_ms: Option<i64>,
    /// Ms since 1970.
    pub sampled_at: i64,
}

/// A player's readable name from its AppUserModelId: the part after `!` of a packaged app's, else the id without `.exe`.
pub fn app_name(app_id: &str) -> String {
    let id = app_id.rsplit_once('!').map_or(app_id, |(_, name)| name);
    let id = id.strip_suffix(".exe").or_else(|| id.strip_suffix(".EXE")).unwrap_or(id);
    id.trim().to_string()
}

/// The position now, from the one the player reported at `updated_at`: while it plays that much time has gone by (never past
/// the end), otherwise it stands where it was. A player that never stamped its report leaves the system's default time (the
/// year 1601, so `updated_at` is at or before 1970): the report then counts as made now. All ms.
pub fn position_now(reported: i64, updated_at: i64, now: i64, playing: bool, duration: Option<i64>) -> i64 {
    let moved = if playing && updated_at > 0 { (now - updated_at).max(0) } else { 0 };
    let at = (reported + moved).max(0);
    duration.map_or(at, |d| at.min(d))
}

/// The readings of a snapshot (empty for none) and the cover's token when there is one.
pub fn readings(snapshot: Option<&Snapshot>, art_token: Option<&str>) -> Readings {
    let mut all = Readings::new();
    let Some(s) = snapshot else { return all };
    let mut text = |key: &str, value: &str, always: bool| {
        if always || !value.is_empty() {
            all.insert(format!("{NAMESPACE}{key}"), json!({ "text": value, "unit": "" }));
        }
    };
    text("title", &s.title, true);
    text("artist", &s.artist, true);
    text("album", &s.album, false);
    text("album-artist", &s.album_artist, false);
    text("status", s.status.as_str(), true);
    text("app", &app_name(&s.app_id), false);
    text("app-id", &s.app_id, false);
    if let Some(token) = art_token {
        text("art", &format!("/api/media/art?t={token}"), true);
    }
    if let Some(p) = s.position_ms {
        all.insert(format!("{NAMESPACE}position"), json!({ "value": p, "unit": "ms" }));
        all.insert(format!("{NAMESPACE}position-at"), json!({ "value": s.sampled_at, "unit": "ms" }));
    }
    if let Some(d) = s.duration_ms {
        all.insert(format!("{NAMESPACE}duration"), json!({ "value": d, "unit": "ms" }));
    }
    all
}

/// A cover, the token its URL carries and a hash of its bytes (to tell a new cover from the old one sent again).
#[derive(Clone)]
pub struct Art {
    pub token: String,
    pub bytes: Bytes,
    pub hash: u64,
}

#[cfg_attr(not(windows), allow(dead_code))]
fn hash_bytes(bytes: &[u8]) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    bytes.hash(&mut h);
    h.finish()
}

/// Reads of a track's cover before taking whatever the system gives: a player can name the track a moment before it swaps the
/// thumbnail, so the cover read right after a change may still be the last track's.
#[cfg_attr(not(windows), allow(dead_code))]
const ART_TRIES: u32 = 4;

/// Where the current track's cover stands.
#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Default)]
pub struct ArtTrack {
    key: String,
    /// The album of the track before, and whether this track's is the same: a cover held for one album stays for the next track.
    album: String,
    same_album: bool,
    /// The hash of the cover held when the track began: a cover that still hashes to it is probably the last track's.
    previous: Option<u64>,
    tries: u32,
    settled: bool,
}

#[cfg_attr(not(windows), allow(dead_code))]
impl ArtTrack {
    /// Whether another read of the cover is due even with no event (the watcher looks again after a moment).
    pub fn pending(&self) -> bool {
        !self.key.is_empty() && !self.settled && self.tries < ART_TRIES
    }
}

/// What to do about the cover of the track `key` (title, artist, album and player; `album` apart), with `held` the hash of the
/// cover now held. `album` names the album with its player and artist, empty when the player names none: two albums called
/// "Greatest Hits", or two tracks with no album, are not the same album. `fetch` reads the system's thumbnail and is called only
/// when a read is due: on a new track, then on each later call until a cover that is not the previous track's arrives, or
/// `ART_TRIES` reads are spent. Until then a track of the same album keeps the cover it has (no new URL, no reload), and one of
/// another album shows none rather than the last album's. A track whose reads all come back empty has no cover.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn art_step(state: &mut ArtTrack, key: &str, album: &str, held: Option<u64>, fetch: impl FnOnce() -> Option<Vec<u8>>) -> ArtChange {
    let new_track = state.key != key;
    if new_track {
        *state = ArtTrack {
            key: key.to_string(),
            album: album.to_string(),
            same_album: !album.is_empty() && state.album == album,
            previous: held,
            tries: 0,
            settled: false,
        };
    }
    if state.settled || state.tries >= ART_TRIES {
        return ArtChange::Keep;
    }
    state.tries += 1;
    let spent = state.tries >= ART_TRIES;
    match fetch() {
        Some(bytes) if state.previous != Some(hash_bytes(&bytes)) => {
            state.settled = true;
            ArtChange::Set(bytes)
        }
        // the last read still gives the cover held: it is this track's too (the same album's, kept as it is), or the player's
        // only one for it, which is shown after the gap
        Some(bytes) if spent => {
            state.settled = true;
            if state.same_album {
                ArtChange::Keep
            } else {
                ArtChange::Set(bytes)
            }
        }
        _ if new_track && !state.same_album => ArtChange::Clear,
        // every read empty: this track has none, so the album's cover kept meanwhile goes too (another album's went at once)
        None if spent && state.same_album => {
            state.settled = true;
            ArtChange::Clear
        }
        _ => ArtChange::Keep,
    }
}

/// The longest wait before the system's media controls are asked for again.
#[cfg_attr(not(windows), allow(dead_code))]
pub const RETRY_MAX: std::time::Duration = std::time::Duration::from_secs(60);

/// The wait before asking for the system's media controls again after `attempt` failed asks: 5 s, doubling, at most `RETRY_MAX`.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn retry_after(attempt: u32) -> std::time::Duration {
    (std::time::Duration::from_secs(5) * 2u32.saturating_pow(attempt.min(8))).min(RETRY_MAX)
}

/// Whether the handlers must be put on the session again: the one followed is not the system's current one (another id, or
/// another session with the same id, as two browser windows have), or its last read failed. With no current session only a
/// followed one needs dropping.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn needs_follow(followed_id: Option<&str>, current_id: Option<&str>, same_object: bool, failed: bool) -> bool {
    match current_id {
        None => followed_id.is_some(),
        Some(id) => failed || followed_id != Some(id) || !same_object,
    }
}

/// What the watcher publishes after a read: the snapshot with its cover change; no session at all is an empty set; a session
/// whose read failed (the system answers late or errs now and then) publishes nothing, so the last good state stays.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn observed(session: bool, read: Option<(Snapshot, ArtChange)>) -> Option<(Option<Snapshot>, ArtChange)> {
    match (read, session) {
        (Some((snapshot, art)), _) => Some((Some(snapshot), art)),
        (None, false) => Some((None, ArtChange::Clear)),
        (None, true) => None,
    }
}

/// A position held this long is sent again even when it still adds up, so a reader joining late starts within this of right.
#[cfg_attr(not(windows), allow(dead_code))]
const HEARTBEAT_MS: i64 = 5_000;
/// How far the position a timeline event reports may be from the one the last publish predicts and still not be news.
#[cfg_attr(not(windows), allow(dead_code))]
const DRIFT_MS: i64 = 1_500;

/// Whether `next` is worth sending after `last`. A timeline-only event whose position is where `last` already predicts (within
/// `DRIFT_MS`) is not, until `HEARTBEAT_MS` have passed since `last`; anything else that differs is. A track with no known
/// position (a player that never stamps its timeline) has nothing to resend, so a timeline event for it is never news.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn worth_publishing(last: Option<&Snapshot>, next: &Snapshot, timeline_only: bool) -> bool {
    let Some(last) = last else { return true };
    let same = Snapshot { position_ms: last.position_ms, sampled_at: last.sampled_at, ..next.clone() } == *last;
    if !same || !timeline_only {
        return true;
    }
    match (last.position_ms, next.position_ms) {
        (Some(was), Some(now)) => {
            if next.sampled_at - last.sampled_at >= HEARTBEAT_MS {
                return true;
            }
            let predicted = position_now(was, last.sampled_at, next.sampled_at, last.status == Status::Playing, last.duration_ms);
            (predicted - now).abs() > DRIFT_MS
        }
        (None, None) => false,
        _ => true,
    }
}

/// What the watcher says about the cover when it publishes.
pub enum ArtChange {
    /// The one from before still goes with this track.
    Keep,
    Set(Vec<u8>),
    Clear,
}

struct State {
    snapshot: Option<Snapshot>,
    art: Option<Art>,
    /// The last token's number, so a new one is always higher (and differs from any a former run handed out).
    last_token: i64,
}

/// The source: the watcher thread publishes into it, the stream and the cover route read it.
pub struct MediaSession {
    enabled: bool,
    state: Mutex<State>,
    map: watch::Sender<Arc<Readings>>,
}

impl MediaSession {
    pub fn new(enabled: bool) -> Arc<Self> {
        Arc::new(Self {
            enabled,
            state: Mutex::new(State { snapshot: None, art: None, last_token: 0 }),
            map: watch::channel(Arc::new(Readings::new())).0,
        })
    }

    /// `MEDIA_SESSION=off` (or `0`) is the switch.
    pub fn enabled_from_env() -> bool {
        !matches!(std::env::var("MEDIA_SESSION").ok().as_deref(), Some("off" | "0"))
    }

    pub fn enabled(&self) -> bool {
        self.enabled
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The readings now.
    pub fn readings(&self) -> Arc<Readings> {
        self.map.borrow().clone()
    }

    /// The cover now.
    pub fn art(&self) -> Option<Art> {
        self.lock().art.clone()
    }

    /// The hash of the cover held.
    #[cfg_attr(not(windows), allow(dead_code))]
    fn art_hash(&self) -> Option<u64> {
        self.lock().art.as_ref().map(|a| a.hash)
    }

    /// What was last published.
    #[cfg_attr(not(windows), allow(dead_code))]
    fn snapshot(&self) -> Option<Snapshot> {
        self.lock().snapshot.clone()
    }

    /// Takes in what the session says now (None: no session) and sends the readings to the streams when they changed.
    pub fn publish(&self, snapshot: Option<Snapshot>, art: ArtChange) {
        let all = {
            let mut st = self.lock();
            match art {
                ArtChange::Keep => {}
                ArtChange::Clear => st.art = None,
                ArtChange::Set(bytes) => {
                    st.last_token = now_ms().max(st.last_token + 1);
                    st.art = Some(Art { token: format!("{:x}", st.last_token), hash: hash_bytes(&bytes), bytes: Bytes::from(bytes) });
                }
            }
            if snapshot.is_none() {
                st.art = None;
            }
            st.snapshot = snapshot;
            readings(st.snapshot.as_ref(), st.art.as_ref().map(|a| a.token.as_str()))
        };
        self.map.send_if_modified(|map| {
            if **map == all {
                return false;
            }
            *map = Arc::new(all);
            true
        });
    }

    /// Starts the watcher thread (nothing when the source is off, `live` is false, or this isn't Windows).
    pub fn start(self: &Arc<Self>, live: bool, shutdown: &watch::Receiver<bool>) {
        if !(self.enabled && live) {
            return;
        }
        #[cfg(windows)]
        {
            let me = Arc::clone(self);
            let shutdown = shutdown.clone();
            if let Err(e) = std::thread::Builder::new().name("media-session".into()).spawn(move || watcher::run(&me, &shutdown)) {
                log::warn!("media session: the watcher thread did not start: {e}");
            }
        }
        #[cfg(not(windows))]
        let _ = shutdown;
    }

    pub(crate) fn subscribe(&self) -> watch::Receiver<Arc<Readings>> {
        self.map.subscribe()
    }
}

/// The WinRT side: the system's session manager, read on one thread of its own (a call there waits for the system, so it never
/// runs on the async runtime). Every wait on the system has a limit, so a player that never answers costs one read, not the thread.
#[cfg(windows)]
mod watcher {
    use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
    use std::time::Duration;

    use windows::core::{Interface, RuntimeType};
    use windows::Foundation::TypedEventHandler;
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session, GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionMediaProperties as Properties,
    };
    use windows::Storage::Streams::{DataReader, IInputStream};
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
    use windows_future::{AsyncOperationCompletedHandler, IAsyncOperation};

    use super::*;

    /// How long a burst of events (a track change fires several) settles before the session is read.
    const SETTLE: Duration = Duration::from_millis(150);
    /// How often the loop looks at the shutdown flag, and at what is due without an event (a cover, a heartbeat).
    const IDLE: Duration = Duration::from_secs(1);
    /// The longest one call to the system is waited for.
    const CALL_LIMIT: Duration = Duration::from_secs(3);
    /// 100 ns ticks from 1601 (a WinRT DateTime) to 1970.
    const EPOCH_TICKS: i64 = 116_444_736_000_000_000;

    /// What woke the loop.
    #[derive(Clone, Copy, PartialEq, Eq)]
    enum Wake {
        /// Only the position moved.
        Timeline,
        Other,
    }

    /// The handlers on the session being followed, removed when it goes.
    struct Followed {
        session: Session,
        /// Its AppUserModelId: two reads of the "same" session are not always the same COM object, but they have the same id.
        id: String,
        tokens: Vec<i64>,
    }

    impl Followed {
        fn new(session: Session, id: String, wake: &Sender<Wake>) -> windows::core::Result<Self> {
            let mut followed = Self { session, id, tokens: Vec::new() };
            // a failure part way removes what was added (Drop)
            followed.tokens.push(followed.session.MediaPropertiesChanged(&waker(wake, Wake::Other))?);
            followed.tokens.push(followed.session.PlaybackInfoChanged(&waker(wake, Wake::Other))?);
            followed.tokens.push(followed.session.TimelinePropertiesChanged(&waker(wake, Wake::Timeline))?);
            Ok(followed)
        }
    }

    impl Drop for Followed {
        fn drop(&mut self) {
            let [media, playback, timeline] = [0, 1, 2].map(|i| self.tokens.get(i).copied());
            if let Some(t) = media {
                let _ = self.session.RemoveMediaPropertiesChanged(t);
            }
            if let Some(t) = playback {
                let _ = self.session.RemovePlaybackInfoChanged(t);
            }
            if let Some(t) = timeline {
                let _ = self.session.RemoveTimelinePropertiesChanged(t);
            }
        }
    }

    /// A handler that only wakes the loop: the event says something changed, the loop reads what.
    fn waker<S: RuntimeType + 'static, A: RuntimeType + 'static>(wake: &Sender<Wake>, kind: Wake) -> TypedEventHandler<S, A> {
        let wake = wake.clone();
        TypedEventHandler::new(move |_, _| {
            let _ = wake.send(kind);
            Ok(())
        })
    }

    /// The result of `op`, or None when it fails or is not done in `limit` (it is then cancelled).
    fn wait<T: RuntimeType + 'static>(op: windows::core::Result<IAsyncOperation<T>>, limit: Duration) -> Option<T> {
        let op = op.ok()?;
        let (done, finished) = channel::<()>();
        op.SetCompleted(&AsyncOperationCompletedHandler::new(move |_, _| {
            let _ = done.send(());
            Ok(())
        }))
        .ok()?;
        if finished.recv_timeout(limit).is_err() {
            let _ = op.Cancel();
            return None;
        }
        op.GetResults().ok()
    }

    fn unix_ms(ticks: i64) -> i64 {
        (ticks - EPOCH_TICKS) / 10_000
    }

    /// The text of a property read, empty when the player gave none.
    fn text(value: windows::core::Result<windows::core::HSTRING>) -> String {
        value.map(|h| h.to_string_lossy()).unwrap_or_default()
    }

    /// The cover's bytes, None when there is none, it is too big or the system does not hand it over in time.
    fn read_art(props: &Properties) -> Option<Vec<u8>> {
        let stream = wait(props.Thumbnail().ok()?.OpenReadAsync(), CALL_LIMIT)?;
        let size = stream.Size().ok()?;
        if size == 0 || size > ART_MAX_BYTES {
            return None;
        }
        let input: IInputStream = stream.cast().ok()?;
        let reader = DataReader::CreateDataReader(&input).ok()?;
        let loaded = wait(reader.LoadAsync(size as u32), CALL_LIMIT)? as usize;
        let mut bytes = vec![0u8; loaded];
        reader.ReadBytes(&mut bytes).ok()?;
        Some(bytes)
    }

    /// The session's snapshot with what became of its cover; None when the system could not say.
    fn read(session: &Session, id: &str, art: &mut ArtTrack, held: Option<u64>) -> Option<(Snapshot, ArtChange)> {
        let props = wait(session.TryGetMediaPropertiesAsync(), CALL_LIMIT)?;
        let title = text(props.Title());
        let artist = text(props.Artist());
        let album = text(props.AlbumTitle());
        let now = now_ms();
        let status = session
            .GetPlaybackInfo()
            .ok()
            .and_then(|i| i.PlaybackStatus().ok())
            .and_then(|s| Status::from_code(s.0))
            .unwrap_or(Status::Closed);
        let timeline = session.GetTimelineProperties().ok();
        let start = timeline.as_ref().and_then(|t| t.StartTime().ok()).map_or(0, |t| t.duration / 10_000);
        let duration = timeline.as_ref().and_then(|t| t.EndTime().ok()).map(|t| t.duration / 10_000 - start).filter(|d| *d > 0);
        // a player that never stamps its timeline (the system's default time) has no position to move on from: unknown
        let position = timeline.as_ref().and_then(|t| {
            let reported = t.Position().ok()?.duration / 10_000 - start;
            let updated = unix_ms(t.LastUpdatedTime().ok()?.universal_time);
            (updated > 0).then(|| position_now(reported, updated, now, status == Status::Playing, duration))
        });
        let album_artist = text(props.AlbumArtist());
        let album_of = if album.is_empty() {
            String::new()
        } else {
            format!("{id}\n{}\n{album}", if album_artist.is_empty() { &artist } else { &album_artist })
        };
        let change = art_step(art, &format!("{id}\n{title}\n{artist}\n{album}"), &album_of, held, || read_art(&props));
        let snapshot = Snapshot {
            title,
            artist,
            album,
            album_artist,
            app_id: id.to_string(),
            status,
            position_ms: position,
            duration_ms: duration,
            sampled_at: now,
        };
        Some((snapshot, change))
    }

    pub fn run(me: &Arc<MediaSession>, shutdown: &watch::Receiver<bool>) {
        // SAFETY: the thread's own COM initialisation, once, for the calls below.
        if unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_err() {
            log::warn!("media session: COM did not start");
            return;
        }
        // the system's media controls can be slow to answer or not up yet at sign-in: asked again with a growing wait, until the server stops
        let mut attempt = 0;
        let manager = loop {
            if let Some(manager) = wait(Manager::RequestAsync(), CALL_LIMIT * 2) {
                if attempt > 0 {
                    log::info!("media session: the system's media controls answered after {} tries", attempt + 1);
                }
                break manager;
            }
            let after = retry_after(attempt);
            if attempt == 0 {
                log::info!(
                    "media session: the system's media controls are not available; asking again every {}..{} s",
                    after.as_secs(),
                    RETRY_MAX.as_secs()
                );
            }
            attempt += 1;
            let until = std::time::Instant::now() + after;
            // in IDLE slices, so a server stopping meanwhile is not held up
            while std::time::Instant::now() < until {
                if *shutdown.borrow() {
                    return;
                }
                std::thread::sleep(IDLE);
            }
        };
        let (wake, events) = channel::<Wake>();
        let manager_token = manager.CurrentSessionChanged(&waker(&wake, Wake::Other)).ok();
        let mut followed: Option<Followed> = None;
        let mut art = ArtTrack::default();
        // a read that failed is tried again after a beat, with the session followed afresh
        let mut failed = false;
        let _ = wake.send(Wake::Other);
        loop {
            if *shutdown.borrow() {
                break;
            }
            let timeline_only = match events.recv_timeout(IDLE) {
                Ok(first) => {
                    std::thread::sleep(SETTLE);
                    let mut only_timeline = first == Wake::Timeline;
                    while let Ok(next) = events.try_recv() {
                        only_timeline &= next == Wake::Timeline;
                    }
                    only_timeline
                }
                Err(RecvTimeoutError::Timeout) => {
                    let playing = me.snapshot().is_some_and(|s| s.status == Status::Playing && s.position_ms.is_some());
                    if !(failed || art.pending() || playing) {
                        continue;
                    }
                    // due with no event: a cover to look for again, a failed read, or the heartbeat (which `worth_publishing` times)
                    true
                }
                Err(RecvTimeoutError::Disconnected) => break,
            };
            let current = manager.GetCurrentSession().ok();
            let current_id = current.as_ref().map(|s| text(s.SourceAppUserModelId()));
            let session_present = current.is_some();
            let same_object = followed.as_ref().zip(current.as_ref()).is_some_and(|(f, c)| f.session == *c);
            if needs_follow(followed.as_ref().map(|f| f.id.as_str()), current_id.as_deref(), same_object, failed) {
                // the old handlers go before the new ones come
                drop(followed.take());
                followed = current.zip(current_id).and_then(|(s, id)| Followed::new(s, id, &wake).ok());
            }
            let read = followed.as_ref().and_then(|f| read(&f.session, &f.id, &mut art, me.art_hash()));
            failed = session_present && read.is_none();
            let Some((snapshot, change)) = observed(session_present, read) else { continue };
            match snapshot {
                Some(snapshot) => {
                    let news = !matches!(change, ArtChange::Keep) || worth_publishing(me.snapshot().as_ref(), &snapshot, timeline_only);
                    if news {
                        me.publish(Some(snapshot), change);
                    }
                }
                None => {
                    art = ArtTrack::default();
                    me.publish(None, ArtChange::Clear);
                }
            }
        }
        drop(followed);
        if let Some(token) = manager_token {
            let _ = manager.RemoveCurrentSessionChanged(token);
        }
    }
}

/// GET /events/media?prefix=...: the readings under the prefix (all of `media.` when none), then what changes.
pub fn handle_events(app: &crate::App, req: &crate::http::Req) -> axum::http::Response<axum::body::Body> {
    crate::weather::events(app, app.media_session.subscribe(), req, NAMESPACE, "media")
}

#[cfg(test)]
#[path = "media_session_tests.rs"]
mod tests;

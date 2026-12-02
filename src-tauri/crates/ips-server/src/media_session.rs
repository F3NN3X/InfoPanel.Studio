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
/// the end), otherwise it stands where it was. All ms.
pub fn position_now(reported: i64, updated_at: i64, now: i64, playing: bool, duration: Option<i64>) -> i64 {
    let moved = if playing { (now - updated_at).max(0) } else { 0 };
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

/// A cover and the token its URL carries.
#[derive(Clone)]
pub struct Art {
    pub token: String,
    pub bytes: Bytes,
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

    /// Whether a cover is held (the watcher fetches one when the track has none yet).
    #[cfg_attr(not(windows), allow(dead_code))]
    fn has_art(&self) -> bool {
        self.lock().art.is_some()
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
                    st.art = Some(Art { token: format!("{:x}", st.last_token), bytes: Bytes::from(bytes) });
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
/// runs on the async runtime).
#[cfg(windows)]
mod watcher {
    use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
    use std::time::Duration;

    use windows::core::{Interface, RuntimeType};
    use windows::Foundation::TypedEventHandler;
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session, GlobalSystemMediaTransportControlsSessionManager as Manager,
    };
    use windows::Storage::Streams::{DataReader, IInputStream};
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};

    use super::*;

    /// How long a burst of events (a track change fires several) settles before the session is read.
    const SETTLE: Duration = Duration::from_millis(150);
    /// How often the loop looks at the shutdown flag while idle.
    const IDLE: Duration = Duration::from_secs(1);
    /// Tries at a track's cover before its next property event: a player publishes the cover a moment after the title.
    const ART_TRIES: u32 = 3;
    /// 100 ns ticks from 1601 (a WinRT DateTime) to 1970.
    const EPOCH_TICKS: i64 = 116_444_736_000_000_000;

    /// The handlers on the session being followed, removed when it goes.
    struct Followed {
        session: Session,
        tokens: [i64; 3],
    }

    impl Followed {
        fn new(session: Session, wake: &Sender<()>) -> windows::core::Result<Self> {
            let tokens = [
                session.MediaPropertiesChanged(&waker(wake))?,
                session.PlaybackInfoChanged(&waker(wake))?,
                session.TimelinePropertiesChanged(&waker(wake))?,
            ];
            Ok(Self { session, tokens })
        }

        fn release(&self) {
            let _ = self.session.RemoveMediaPropertiesChanged(self.tokens[0]);
            let _ = self.session.RemovePlaybackInfoChanged(self.tokens[1]);
            let _ = self.session.RemoveTimelinePropertiesChanged(self.tokens[2]);
        }
    }

    /// A handler that only wakes the loop: the event says something changed, the loop reads what.
    fn waker<S: RuntimeType + 'static, A: RuntimeType + 'static>(wake: &Sender<()>) -> TypedEventHandler<S, A> {
        let wake = wake.clone();
        TypedEventHandler::new(move |_, _| {
            let _ = wake.send(());
            Ok(())
        })
    }

    fn unix_ms(ticks: i64) -> i64 {
        (ticks - EPOCH_TICKS) / 10_000
    }

    /// The text of a property read, empty when the player gave none.
    fn text(value: windows::core::Result<windows::core::HSTRING>) -> String {
        value.map(|h| h.to_string()).unwrap_or_default()
    }

    /// The cover's bytes, None when there is none or it is too big.
    fn read_art(props: &windows::Media::Control::GlobalSystemMediaTransportControlsSessionMediaProperties) -> Option<Vec<u8>> {
        let stream = props.Thumbnail().ok()?.OpenReadAsync().ok()?.join().ok()?;
        let size = stream.Size().ok()?;
        if size == 0 || size > ART_MAX_BYTES {
            return None;
        }
        let input: IInputStream = stream.cast().ok()?;
        let reader = DataReader::CreateDataReader(&input).ok()?;
        let loaded = reader.LoadAsync(size as u32).ok()?.join().ok()? as usize;
        let mut bytes = vec![0u8; loaded];
        reader.ReadBytes(&mut bytes).ok()?;
        Some(bytes)
    }

    /// The session's snapshot and, when a cover was due, what became of it.
    fn read(session: &Session, key_before: &mut String, tries: &mut u32, have_art: bool) -> Option<(Snapshot, ArtChange)> {
        let props = session.TryGetMediaPropertiesAsync().ok()?.join().ok()?;
        let title = text(props.Title());
        let artist = text(props.Artist());
        let album = text(props.AlbumTitle());
        let app_id = text(session.SourceAppUserModelId());
        let now = now_ms();
        let status = session
            .GetPlaybackInfo()
            .ok()
            .and_then(|i| i.PlaybackStatus().ok())
            .and_then(|s| Status::from_code(s.0))
            .unwrap_or(Status::Closed);
        let timeline = session.GetTimelineProperties().ok();
        let start = timeline.as_ref().and_then(|t| t.StartTime().ok()).map_or(0, |t| t.Duration / 10_000);
        let duration = timeline.as_ref().and_then(|t| t.EndTime().ok()).map(|t| t.Duration / 10_000 - start).filter(|d| *d > 0);
        let position = timeline.as_ref().and_then(|t| {
            let reported = t.Position().ok()?.Duration / 10_000 - start;
            let updated = t.LastUpdatedTime().ok().map_or(now, |d| unix_ms(d.UniversalTime));
            Some(position_now(reported, updated, now, status == Status::Playing, duration))
        });
        let key = format!("{app_id}\n{title}\n{artist}\n{album}");
        let new_track = key != *key_before;
        if new_track {
            *key_before = key;
            *tries = 0;
        }
        let art = if (new_track || !have_art) && *tries < ART_TRIES {
            *tries += 1;
            match read_art(&props) {
                Some(bytes) => ArtChange::Set(bytes),
                None if new_track => ArtChange::Clear,
                None => ArtChange::Keep,
            }
        } else {
            ArtChange::Keep
        };
        let snapshot = Snapshot {
            title,
            artist,
            album,
            album_artist: text(props.AlbumArtist()),
            app_id,
            status,
            position_ms: position,
            duration_ms: duration,
            sampled_at: now,
        };
        Some((snapshot, art))
    }

    pub fn run(me: &Arc<MediaSession>, shutdown: &watch::Receiver<bool>) {
        // SAFETY: the thread's own COM initialisation, once, for the calls below.
        if unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_err() {
            log::warn!("media session: COM did not start");
            return;
        }
        let manager = match Manager::RequestAsync().and_then(|op| op.join()) {
            Ok(m) => m,
            Err(e) => {
                log::info!("media session: the system's media controls are not available ({e})");
                return;
            }
        };
        let (wake, events) = channel::<()>();
        let manager_token = manager.CurrentSessionChanged(&waker(&wake)).ok();
        let mut followed: Option<Followed> = None;
        let mut key = String::new();
        let mut tries = 0;
        let _ = wake.send(());
        loop {
            match events.recv_timeout(IDLE) {
                Ok(()) => {
                    std::thread::sleep(SETTLE);
                    while events.try_recv().is_ok() {}
                }
                Err(RecvTimeoutError::Timeout) => {
                    if *shutdown.borrow() {
                        break;
                    }
                    continue;
                }
                Err(RecvTimeoutError::Disconnected) => break,
            }
            if *shutdown.borrow() {
                break;
            }
            let current = manager.GetCurrentSession().ok();
            if followed.as_ref().map(|f| &f.session) != current.as_ref() {
                if let Some(old) = followed.take() {
                    old.release();
                }
                followed = current.and_then(|s| Followed::new(s, &wake).ok());
                key.clear();
                tries = 0;
            }
            let read = followed.as_ref().and_then(|f| read(&f.session, &mut key, &mut tries, me.has_art()));
            match read {
                Some((snapshot, art)) => me.publish(Some(snapshot), art),
                None => me.publish(None, ArtChange::Clear),
            }
        }
        if let Some(f) = followed {
            f.release();
        }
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

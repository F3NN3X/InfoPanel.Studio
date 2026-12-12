// The mapping from a session's snapshot to the `media.*` readings, the position math and the cover's life; the WinRT thread
// behind them is a thin adapter and isn't run here.

use super::*;

fn snapshot() -> Snapshot {
    Snapshot {
        title: "Blue in Green".into(),
        artist: "Miles Davis".into(),
        album: "Kind of Blue".into(),
        album_artist: String::new(),
        app_id: "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify".into(),
        status: Status::Playing,
        position_ms: Some(30_000),
        duration_ms: Some(337_000),
        sampled_at: 1_700_000_000_000,
    }
}

fn text_of(r: &Readings, key: &str) -> Option<String> {
    r.get(key).and_then(|v| v["text"].as_str()).map(str::to_string)
}

fn value_of(r: &Readings, key: &str) -> Option<i64> {
    r.get(key).and_then(|v| v["value"].as_i64())
}

#[test]
fn a_snapshot_becomes_the_flat_media_keys() {
    let r = readings(Some(&snapshot()), Some("abc"));
    assert_eq!(text_of(&r, "media.title").as_deref(), Some("Blue in Green"));
    assert_eq!(text_of(&r, "media.artist").as_deref(), Some("Miles Davis"));
    assert_eq!(text_of(&r, "media.album").as_deref(), Some("Kind of Blue"));
    assert_eq!(text_of(&r, "media.status").as_deref(), Some("playing"));
    assert_eq!(text_of(&r, "media.app").as_deref(), Some("Spotify"));
    assert_eq!(text_of(&r, "media.art").as_deref(), Some("/api/media/art?t=abc"));
    assert_eq!(value_of(&r, "media.position"), Some(30_000));
    assert_eq!(value_of(&r, "media.position-at"), Some(1_700_000_000_000));
    assert_eq!(value_of(&r, "media.duration"), Some(337_000));
    assert!(r.keys().all(|k| k.starts_with("media.")));
}

#[test]
fn nothing_playing_is_an_empty_set() {
    assert!(readings(None, None).is_empty());
}

#[test]
fn missing_fields_leave_their_keys_out() {
    let s = Snapshot { album: String::new(), position_ms: None, duration_ms: None, app_id: String::new(), ..snapshot() };
    let r = readings(Some(&s), None);
    for key in [
        "media.album",
        "media.album-artist",
        "media.position",
        "media.position-at",
        "media.duration",
        "media.art",
        "media.app",
        "media.app-id",
    ] {
        assert!(!r.contains_key(key), "{key}");
    }
    // the track itself is always there, empty text included, so the widget can tell "a session with no title" from none
    assert_eq!(text_of(&r, "media.title").as_deref(), Some("Blue in Green"));
}

#[test]
fn the_systems_status_codes_map_to_names() {
    let names: Vec<_> = (0..=5).map(|c| Status::from_code(c).unwrap().as_str()).collect();
    assert_eq!(names, ["closed", "opened", "changing", "stopped", "playing", "paused"]);
    assert_eq!(Status::from_code(6), None);
    assert_eq!(Status::from_code(-1), None);
}

#[test]
fn a_players_name_comes_from_its_app_id() {
    assert_eq!(app_name("Spotify.exe"), "Spotify");
    assert_eq!(app_name("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"), "Spotify");
    assert_eq!(app_name("chrome.exe"), "chrome");
    assert_eq!(app_name("Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic"), "Microsoft.ZuneMusic");
    assert_eq!(app_name(""), "");
}

#[test]
fn the_position_moves_only_while_playing_and_stops_at_the_end() {
    // reported 10 s in, 4 s ago
    assert_eq!(position_now(10_000, 96_000, 100_000, true, Some(300_000)), 14_000);
    assert_eq!(position_now(10_000, 96_000, 100_000, false, Some(300_000)), 10_000);
    // a clock that reads before the report doesn't run it backwards
    assert_eq!(position_now(10_000, 101_000, 100_000, true, None), 10_000);
    // never past the end, never below zero
    assert_eq!(position_now(299_000, 1, 100_000, true, Some(300_000)), 300_000);
    assert_eq!(position_now(-5, 0, 0, false, None), 0);
    // a player that never stamped its report leaves the system's default time (1601): counted as made now, not 1.8e13 ms ago
    assert_eq!(position_now(10_000, -11_644_473_600_000, 100_000, true, None), 10_000);
    assert_eq!(position_now(10_000, 0, 100_000, true, None), 10_000);
    // no length known: it just counts
    assert_eq!(position_now(1_000, 1, 5_001, true, None), 6_000);
}

#[test]
fn the_cover_gets_a_new_token_each_time_and_goes_with_the_session() {
    let session = MediaSession::new(true);
    assert!(session.art().is_none());
    session.publish(Some(snapshot()), ArtChange::Set(vec![1, 2, 3]));
    let first = session.art().unwrap();
    assert_eq!(first.bytes.as_ref(), &[1, 2, 3]);
    assert_eq!(text_of(&session.readings(), "media.art"), Some(format!("/api/media/art?t={}", first.token)));

    // the same cover re-sent is still a new URL, so an `<img>` reloads
    session.publish(Some(snapshot()), ArtChange::Set(vec![1, 2, 3]));
    assert_ne!(session.art().unwrap().token, first.token);

    // keeping leaves it; a track without one drops it
    let kept = session.art().unwrap().token;
    session.publish(Some(Snapshot { position_ms: Some(31_000), ..snapshot() }), ArtChange::Keep);
    assert_eq!(session.art().unwrap().token, kept);
    session.publish(Some(snapshot()), ArtChange::Clear);
    assert!(session.art().is_none());
    assert!(!session.readings().contains_key("media.art"));

    // no session: nothing at all, even when told to keep a cover
    session.publish(Some(snapshot()), ArtChange::Set(vec![9]));
    session.publish(None, ArtChange::Keep);
    assert!(session.art().is_none());
    assert!(session.readings().is_empty());
}

#[test]
fn an_unchanged_snapshot_is_not_published_again() {
    let session = MediaSession::new(true);
    let mut rx = session.subscribe();
    session.publish(Some(snapshot()), ArtChange::Keep);
    assert!(rx.has_changed().unwrap());
    rx.borrow_and_update();
    session.publish(Some(snapshot()), ArtChange::Keep);
    assert!(!rx.has_changed().unwrap());
}

/// A step for the track `key`, whose album is the key's part before a dash (`x-1` and `x-2` share album `x`).
fn step(state: &mut ArtTrack, key: &str, held: Option<u64>, cover: Option<&[u8]>) -> ArtChange {
    art_step(state, key, key.split('-').next().unwrap_or(key), held, || cover.map(<[u8]>::to_vec))
}

fn kind(change: &ArtChange) -> &'static str {
    match change {
        ArtChange::Keep => "keep",
        ArtChange::Set(_) => "set",
        ArtChange::Clear => "clear",
    }
}

#[test]
fn a_new_track_never_shows_the_last_tracks_cover_while_the_player_catches_up() {
    let mut state = ArtTrack::default();
    let old = b"old-cover";
    // the first track: its cover is taken at once
    assert_eq!(kind(&step(&mut state, "a-1", None, Some(old))), "set");
    assert!(!state.pending());
    // a track of another album is named first and the thumbnail still reads as the old one: no cover, and another look is due
    let held = Some(hash_bytes(old));
    assert_eq!(kind(&step(&mut state, "b-1", held, Some(old))), "clear");
    assert!(state.pending());
    assert_eq!(kind(&step(&mut state, "b-1", None, Some(old))), "keep");
    // the player swaps it: the new cover is taken and the track is settled
    match step(&mut state, "b-1", None, Some(b"new-cover")) {
        ArtChange::Set(bytes) => assert_eq!(bytes, b"new-cover"),
        other => panic!("expected the new cover, got {}", kind(&other)),
    }
    assert!(!state.pending());
    assert_eq!(kind(&step(&mut state, "b-1", Some(hash_bytes(b"new-cover")), Some(b"other"))), "keep");
}

#[test]
fn the_next_track_of_an_album_keeps_the_cover_it_has_with_no_new_url() {
    let mut state = ArtTrack::default();
    let album = b"album-cover";
    let held = Some(hash_bytes(album));
    assert_eq!(kind(&step(&mut state, "x-1", None, Some(album))), "set");
    let kinds: Vec<_> = (0..ART_TRIES).map(|_| kind(&step(&mut state, "x-2", held, Some(album)))).collect();
    assert_eq!(kinds, ["keep", "keep", "keep", "keep"]);
    assert!(!state.pending());
}

#[test]
fn another_albums_identical_cover_is_shown_after_the_gap() {
    let mut state = ArtTrack::default();
    let cover = b"same-image";
    let held = Some(hash_bytes(cover));
    assert_eq!(kind(&step(&mut state, "x-1", None, Some(cover))), "set");
    let kinds: Vec<_> = (0..ART_TRIES).map(|_| kind(&step(&mut state, "y-1", held, Some(cover)))).collect();
    assert_eq!(kinds, ["clear", "keep", "keep", "set"]);
    assert!(!state.pending());
}

#[test]
fn a_track_with_no_album_never_keeps_the_last_tracks_cover() {
    let mut state = ArtTrack::default();
    let old = b"old-cover";
    let held = Some(hash_bytes(old));
    assert_eq!(kind(&art_step(&mut state, "a", "", None, || Some(old.to_vec()))), "set");
    // the next track names no album either: not "the same album", so the old cover goes while the player catches up
    assert_eq!(kind(&art_step(&mut state, "b", "", held, || Some(old.to_vec()))), "clear");
}

#[test]
fn the_next_track_of_an_album_without_a_thumbnail_loses_the_albums_cover() {
    let mut state = ArtTrack::default();
    let album = b"album-cover";
    let held = Some(hash_bytes(album));
    assert_eq!(kind(&step(&mut state, "x-1", None, Some(album))), "set");
    let kinds: Vec<_> = (0..ART_TRIES).map(|_| kind(&step(&mut state, "x-2", held, None))).collect();
    assert_eq!(kinds, ["keep", "keep", "keep", "clear"]);
    assert!(!state.pending());
}

#[test]
fn the_media_controls_are_asked_for_again_with_a_doubling_wait_capped_at_a_minute() {
    let secs: Vec<u64> = (0..6).map(|a| retry_after(a).as_secs()).collect();
    assert_eq!(secs, [5, 10, 20, 40, 60, 60]);
    assert_eq!(retry_after(u32::MAX), RETRY_MAX);
}

#[test]
fn the_handlers_follow_the_current_session_not_just_its_id() {
    // nothing followed, nothing current: nothing to do; a followed session with none current goes
    assert!(!needs_follow(None, None, false, false));
    assert!(needs_follow(Some("chrome.exe"), None, false, false));
    // the same session: left alone, unless its last read failed
    assert!(!needs_follow(Some("chrome.exe"), Some("chrome.exe"), true, false));
    assert!(needs_follow(Some("chrome.exe"), Some("chrome.exe"), true, true));
    // another player, or another window of the same one (same id, not the same session)
    assert!(needs_follow(Some("chrome.exe"), Some("Spotify.exe"), false, false));
    assert!(needs_follow(Some("chrome.exe"), Some("chrome.exe"), false, false));
    // a session appearing
    assert!(needs_follow(None, Some("chrome.exe"), false, false));
}

#[test]
fn a_track_with_no_known_position_is_never_resent_for_its_timeline() {
    let last = Snapshot { position_ms: None, ..snapshot() };
    let later = Snapshot { sampled_at: last.sampled_at + 60_000, ..last.clone() };
    assert!(!worth_publishing(Some(&last), &later, true));
    // the position becoming known is news
    assert!(worth_publishing(Some(&last), &Snapshot { position_ms: Some(1_000), ..later }, true));
    // and so is a track change
    assert!(worth_publishing(Some(&last), &Snapshot { title: "Other".into(), ..last.clone() }, true));
}

#[test]
fn a_track_without_a_thumbnail_gives_up_after_its_tries() {
    let mut state = ArtTrack::default();
    assert_eq!(kind(&step(&mut state, "a", Some(7), None)), "clear");
    for _ in 1..ART_TRIES {
        assert_eq!(kind(&step(&mut state, "a", None, None)), "keep");
    }
    assert!(!state.pending());
    // no more reads: the fetch is not even called
    let mut called = false;
    let change = art_step(&mut state, "a", "a", None, || {
        called = true;
        None
    });
    assert!(!called && kind(&change) == "keep");
}

#[test]
fn a_failed_read_keeps_the_last_state_but_no_session_empties_it() {
    let read = || Some((snapshot(), ArtChange::Keep));
    assert!(matches!(observed(true, read()), Some((Some(_), _))));
    assert!(observed(true, None).is_none());
    assert!(matches!(observed(false, None), Some((None, ArtChange::Clear))));
    // no session with a read can't happen, and a read wins
    assert!(matches!(observed(false, read()), Some((Some(_), _))));
}

#[test]
fn a_timeline_event_that_adds_up_is_not_published_again() {
    let last = snapshot();
    // 2 s later the position is where the last publish predicts: nothing new
    let later = Snapshot { position_ms: Some(32_000), sampled_at: last.sampled_at + 2_000, ..last.clone() };
    assert!(!worth_publishing(Some(&last), &later, true));
    // the same event off by more than the drift is a seek
    let seek = Snapshot { position_ms: Some(120_000), ..later.clone() };
    assert!(worth_publishing(Some(&last), &seek, true));
    // a paused track that moved is news too (it predicts no movement)
    let paused = Snapshot { status: Status::Paused, ..last.clone() };
    assert!(worth_publishing(Some(&last), &paused, true));
    let paused_later = Snapshot { position_ms: Some(32_000), sampled_at: last.sampled_at + 2_000, ..paused.clone() };
    assert!(worth_publishing(Some(&paused), &paused_later, true));
    // another kind of event, a changed track, a first publish, and the heartbeat all publish
    assert!(worth_publishing(Some(&last), &later, false));
    assert!(worth_publishing(Some(&last), &Snapshot { title: "Other".into(), ..later.clone() }, true));
    assert!(worth_publishing(None, &later, true));
    let heartbeat = Snapshot { position_ms: Some(35_000), sampled_at: last.sampled_at + 5_000, ..last.clone() };
    assert!(worth_publishing(Some(&last), &heartbeat, true));
}

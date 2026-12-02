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
    assert_eq!(position_now(299_000, 0, 100_000, true, Some(300_000)), 300_000);
    assert_eq!(position_now(-5, 0, 0, false, None), 0);
    // no length known: it just counts
    assert_eq!(position_now(1_000, 0, 5_000, true, None), 6_000);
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

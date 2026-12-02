import { describe, expect, it } from "vitest";
import { arrivalOf, clock, heldFor, nativeTrack, positionStamp, trackOf } from "@/widgets/now-playing/track";

// the flat strings a widget reads: text as it is, a number followed by its unit
const native = {
  "media.title": "Blue in Green",
  "media.artist": "Miles Davis",
  "media.status": "playing",
  "media.app": "Spotify",
  "media.art": "/api/media/art?t=1f",
  "media.position": "30000 ms",
  "media.position-at": "1700000096000 ms",
  "media.duration": "300000 ms",
} as never;
const plugin = {
  "plugins.media-plugin.media.current-track": "Plugin Song",
  "plugins.media-plugin.media.artist": "Plugin Artist",
  "plugins.media-plugin.media.playback-state": "4",
} as never;

describe("trackOf with Windows' own session", () => {
  it("reads media.* first and adds the time since the position was sampled while it plays", () => {
    const t = trackOf(native, "auto", 4000);
    expect(t).toMatchObject({ track: "Blue in Green", artist: "Miles Davis", app: "Spotify", playing: true, art: "/api/media/art?t=1f", native: true });
    expect(t.elapsed).toBe("0:34");
    expect(t.remaining).toBe("4:26");
    expect(t.progress).toBeCloseTo(34 / 300, 5);
  });

  it("keeps the position still while paused", () => {
    const paused = { ...(native as object), "media.status": "paused" } as never;
    const t = trackOf(paused, "auto", 4000);
    expect(t.playing).toBe(false);
    expect(t.elapsed).toBe("0:30");
  });

  it("never runs past the end of the track", () => {
    expect(nativeTrack(native, 10_000_000)?.progress).toBe(1);
  });

  it("shows no times when the player gave no length, and still names the track", () => {
    const t = nativeTrack({ "media.title": "Stream", "media.status": "playing" } as never);
    expect(t).toMatchObject({ track: "Stream", playing: true, progress: 0, app: "Windows" });
    expect(t?.elapsed).toBeUndefined();
  });

  it("falls back to the plugins when Windows reports no session", () => {
    expect(nativeTrack(plugin)).toBeUndefined();
    const idle = { ...(plugin as object), "plugins.spotify-plugin.spotify.current-track": "idle" } as never;
    const t = trackOf(idle, "auto", 0);
    expect(t).toMatchObject({ track: "Plugin Song", playing: true });
    expect(t.native).toBeUndefined();
  });

  it("is only the Auto and Windows sources: Spotify and Pushed keep their own", () => {
    const both = { ...(native as object), ...(plugin as object), "spotify.track": "Pushed Song", "spotify.playing": "1" } as never;
    expect(trackOf(both, "media", 0).track).toBe("Blue in Green");
    expect(trackOf(both, "spotify", 0).native).toBeUndefined();
    expect(trackOf(both, "pushed", 0).track).toBe("Pushed Song");
  });
});

describe("a session that has nothing to show", () => {
  const plugin = { "plugins.media-plugin.media.current-track": "Plugin Song", "plugins.media-plugin.media.playback-state": "4" } as never;
  const withSession = (status: string, title = "") => ({ ...(plugin as object), "media.status": status, "media.title": title }) as never;

  it("lets a playing plugin source through when the session is closed, stopped or opened with no title", () => {
    for (const status of ["closed", "stopped", "opened", "changing", "paused"]) {
      expect(nativeTrack(withSession(status)), status).toBeUndefined();
      expect(trackOf(withSession(status), "media", 0).track, status).toBe("Plugin Song");
    }
  });

  it("still shows a stopped or paused session that names its track, and a playing one without a title", () => {
    expect(nativeTrack(withSession("stopped", "Last Song"))).toMatchObject({ track: "Last Song", playing: false });
    expect(nativeTrack(withSession("playing"))).toMatchObject({ track: "", playing: true });
  });
});

describe("the position's clock is this page's own", () => {
  it("counts the time since arrival, whatever the server's stamp says", () => {
    const skewed = (stamp: string) => ({ ...(native as object), "media.position-at": stamp }) as never;
    // a server clock a day behind or ahead of this page's changes nothing
    for (const stamp of ["1699913696000 ms", "1700000096000 ms", "1700086496000 ms"]) {
      expect(nativeTrack(skewed(stamp), 4000)?.elapsed, stamp).toBe("0:34");
    }
    expect(nativeTrack(skewed("1700000096000 ms"), 0)?.elapsed).toBe("0:30");
  });

  it("starts a new arrival only when the server sends the position again", () => {
    const first = arrivalOf(undefined, native, 1000);
    expect(first).toEqual({ stamp: positionStamp(native), at: 1000 });
    expect(arrivalOf(first, native, 5000)).toBe(first);
    const again = { ...(native as object), "media.position": "34000 ms", "media.position-at": "1700000100000 ms" } as never;
    expect(arrivalOf(first, again, 5000)).toEqual({ stamp: positionStamp(again), at: 5000 });
    // a pause is a new arrival too, though the position is the same
    const paused = { ...(native as object), "media.status": "paused" } as never;
    expect(arrivalOf(first, paused, 6000).at).toBe(6000);
  });
});

describe("the time a reading has been held", () => {
  const at = (position: string, status = "playing") => ({ ...(native as object), "media.position": position, "media.status": status, "media.position-at": `${position}@${status}` }) as never;

  it("does not count a pause: resuming after ten minutes continues from the same position", () => {
    const playing = heldFor(undefined, at("30000 ms"), 0);
    const paused = heldFor(playing.arrival, at("40000 ms", "paused"), 10_000);
    // the page drew nothing for ten minutes; the server sends the position again on resume
    const resumed = heldFor(paused.arrival, at("40000 ms"), 610_000);
    expect(resumed.since).toBe(0);
    expect(nativeTrack(at("40000 ms"), resumed.since)?.elapsed).toBe("0:40");
    expect(nativeTrack(at("40000 ms"), heldFor(resumed.arrival, at("40000 ms"), 612_000).since)?.elapsed).toBe("0:42");
  });

  it("keeps counting from the first arrival until the server sends again, and a resend does not shift the position", () => {
    const first = heldFor(undefined, at("30000 ms"), 1000);
    expect(heldFor(first.arrival, at("30000 ms"), 4000).since).toBe(3000);
    // the server's resend mid-play carries the position as of then: 35 s, and the count starts over from it
    const resend = heldFor(first.arrival, at("35000 ms"), 6000);
    expect(resend.since).toBe(0);
    expect(nativeTrack(at("35000 ms"), resend.since)?.elapsed).toBe("0:35");
    expect(nativeTrack(at("35000 ms"), heldFor(resend.arrival, at("35000 ms"), 7000).since)?.elapsed).toBe("0:36");
  });
});

describe("clock", () => {
  it("writes m:ss and h:mm:ss", () => {
    expect([clock(0), clock(59_999), clock(61_000), clock(3_600_000), clock(3_725_000), clock(-5)]).toEqual(["0:00", "0:59", "1:01", "1:00:00", "1:02:05", "0:00"]);
  });
});

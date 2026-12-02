import { describe, expect, it } from "vitest";
import { clock, nativeTrack, trackOf } from "@/widgets/now-playing/track";

const NOW = 1_700_000_100_000;
// the flat strings a widget reads: text as it is, a number followed by its unit
const native = {
  "media.title": "Blue in Green",
  "media.artist": "Miles Davis",
  "media.status": "playing",
  "media.app": "Spotify",
  "media.art": "/api/media/art?t=1f",
  "media.position": "30000 ms",
  "media.position-at": `${NOW - 4000} ms`,
  "media.duration": "300000 ms",
} as never;
const plugin = {
  "plugins.media-plugin.media.current-track": "Plugin Song",
  "plugins.media-plugin.media.artist": "Plugin Artist",
  "plugins.media-plugin.media.playback-state": "4",
} as never;

describe("trackOf with Windows' own session", () => {
  it("reads media.* first and adds the time since the position was sampled while it plays", () => {
    const t = trackOf(native, "auto", NOW);
    expect(t).toMatchObject({ track: "Blue in Green", artist: "Miles Davis", app: "Spotify", playing: true, art: "/api/media/art?t=1f", native: true });
    expect(t.elapsed).toBe("0:34");
    expect(t.remaining).toBe("4:26");
    expect(t.progress).toBeCloseTo(34 / 300, 5);
  });

  it("keeps the position still while paused", () => {
    const paused = { ...(native as object), "media.status": "paused" } as never;
    const t = trackOf(paused, "auto", NOW);
    expect(t.playing).toBe(false);
    expect(t.elapsed).toBe("0:30");
  });

  it("never runs past the end of the track", () => {
    expect(nativeTrack(native, NOW + 10_000_000)?.progress).toBe(1);
  });

  it("shows no times when the player gave no length, and still names the track", () => {
    const t = nativeTrack({ "media.title": "Stream", "media.status": "playing" } as never, NOW);
    expect(t).toMatchObject({ track: "Stream", playing: true, progress: 0, app: "Windows" });
    expect(t?.elapsed).toBeUndefined();
  });

  it("falls back to the plugins when Windows reports no session", () => {
    expect(nativeTrack(plugin, NOW)).toBeUndefined();
    const idle = { ...(plugin as object), "plugins.spotify-plugin.spotify.current-track": "idle" } as never;
    const t = trackOf(idle, "auto", NOW);
    expect(t).toMatchObject({ track: "Plugin Song", playing: true });
    expect(t.native).toBeUndefined();
  });

  it("is only the Auto and Windows sources: Spotify and Pushed keep their own", () => {
    const both = { ...(native as object), ...(plugin as object), "spotify.track": "Pushed Song", "spotify.playing": "1" } as never;
    expect(trackOf(both, "media", NOW).track).toBe("Blue in Green");
    expect(trackOf(both, "spotify", NOW).native).toBeUndefined();
    expect(trackOf(both, "pushed", NOW).track).toBe("Pushed Song");
  });
});

describe("clock", () => {
  it("writes m:ss and h:mm:ss", () => {
    expect([clock(0), clock(59_999), clock(61_000), clock(3_600_000), clock(3_725_000), clock(-5)]).toEqual(["0:00", "0:59", "1:01", "1:00:00", "1:02:05", "0:00"]);
  });
});

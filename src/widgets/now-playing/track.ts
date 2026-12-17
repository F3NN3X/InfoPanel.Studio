// The track Now Playing shows, read apart from the widget: the island and the Status Bar read it from the kiosk entry.
import { get, num, type Data } from "../kit";

export interface Track {
  track: string;
  artist: string;
  album: string;
  elapsed?: string;
  remaining?: string;
  progress: number;
  playing: boolean;
  art: string;
  app: string;
  /** Windows' own session: `progress` and the times are worked out for the instant asked, so the widget keeps ticking while it plays. */
  native?: boolean;
}

/** `m:ss` (`h:mm:ss` from an hour) of a length in ms. */
export const clock = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const s = String(total % 60).padStart(2, "0");
  const m = Math.floor(total / 60);
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}:${s}` : `${m}:${s}`;
};

/** When a reading of the position reached this page, by its stamp: the clock it counts from is this page's own. */
export interface Arrival {
  stamp: string;
  at: number;
}

/**
 * The stamp of the position the server last sent: its value, its sample stamp (`media.position-at`, the server's clock, never
 * compared with this page's) and the status. It changes when the server sends the position again, and not otherwise.
 */
export const positionStamp = (d: Data): string => `${get(d, "media.position")}|${get(d, "media.position-at")}|${get(d, "media.status")}`;

/** `prev` while the position is the one it saw arrive, else a new arrival at `now` (ms, this page's clock). */
export const arrivalOf = (prev: Arrival | undefined, d: Data, now: number): Arrival => {
  const stamp = positionStamp(d);
  return prev && prev.stamp === stamp ? prev : { stamp, at: now };
};

/** The arrival of the position `d` carries and how long this page has held it (ms), both by the clock `now` is read from. */
export const heldFor = (prev: Arrival | undefined, d: Data, now: number): { arrival: Arrival; since: number } => {
  const arrival = arrivalOf(prev, d, now);
  return { arrival, since: Math.max(0, now - arrival.at) };
};

/**
 * What Windows reports as playing (the server's `media.*`, sidegrid-server media_session.rs), or undefined when it reports nothing
 * worth showing: no session, or one with no title that is not playing (a closed or stopped player must not hide a plugin's track).
 * The server sends the position as of when it sent it; while the track plays, `sinceArrival` (ms the page has held that reading,
 * by its own clock, so a kiosk whose clock is off shows the right time) is added.
 */
export const nativeTrack = (d: Data, sinceArrival = 0): Track | undefined => {
  const status = get(d, "media.status");
  const playing = status === "playing";
  if (!status || (!playing && !get(d, "media.title"))) return undefined;
  const duration = num(get(d, "media.duration"));
  const hasPosition = get(d, "media.position") !== "";
  const position = hasPosition ? Math.max(0, Math.min(duration > 0 ? duration : Infinity, num(get(d, "media.position")) + (playing ? Math.max(0, sinceArrival) : 0))) : 0;
  const timed = hasPosition && duration > 0;
  return {
    track: get(d, "media.title"),
    artist: get(d, "media.artist"),
    album: get(d, "media.album"),
    elapsed: timed ? clock(position) : undefined,
    remaining: timed ? clock(duration - position) : undefined,
    progress: timed ? position / duration : 0,
    playing,
    art: get(d, "media.art"),
    app: get(d, "media.app") || "Windows",
    native: true,
  };
};

/** Where the track comes from: Auto, the media plugin, the Spotify plugin, or values pushed to `spotify.*`. */
export type TrackSource = "auto" | "media" | "spotify" | "pushed";

const SOURCES: Record<string, (d: Data) => Track> = {
  media: (d) => {
    const k = (s: string) => get(d, `plugins.media-plugin.media.${s}`);
    const state = num(k("playback-state"));
    return { track: k("current-track"), artist: k("artist"), album: k("album"), elapsed: k("elapsed-time"), remaining: k("remaining-time"), progress: num(k("track-progress")), playing: state === 4 || state === 2, art: k("cover-art"), app: "Media" };
  },
  // a pushed `spotify.*` value wins over the plugin's, as the legacy Spotify widget read them
  spotify: (d) => {
    const k = (s: string, pushed?: string) => (pushed && get(d, `spotify.${pushed}`)) || get(d, `plugins.spotify-plugin.spotify.${s}`);
    const state = num(k("playback-state", "playing"));
    return { track: k("current-track", "track"), artist: k("artist", "artist"), album: k("album", "album"), elapsed: k("elapsed-time"), remaining: k("remaining-time"), progress: num(k("track-progress", "progress")), playing: state === 1 || state === 2, art: k("cover-art", "art"), app: "Spotify" };
  },
  pushed: (d) => {
    const k = (s: string) => get(d, `spotify.${s}`);
    return { track: k("track"), artist: k("artist"), album: k("album"), progress: num(k("progress")), playing: k("playing") === "1", art: k("art"), app: "Pushed" };
  },
};

/** The track of the chosen source: Windows' own session when it reports one (Auto and Windows), else the plugins; Auto takes Spotify unless its plugin reports idle. */
export const trackOf = (d: Data, source: TrackSource | undefined, sinceArrival = 0): Track => {
  if (!source || source === "auto" || source === "media") {
    const native = nativeTrack(d, sinceArrival);
    if (native) return native;
  }
  const src = source && source !== "auto" ? source : /idle/i.test(get(d, "plugins.spotify-plugin.spotify.current-track")) ? "media" : "spotify";
  return (SOURCES[src] ?? SOURCES.media)(d);
};

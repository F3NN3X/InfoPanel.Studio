/** How long the kiosk waits for the config stream's first message before it fetches the config itself. */
export const STREAM_SILENT_MS = 1500;

/** The wait before the first retry of a failed read; it doubles up to the cap. */
export const RETRY_BASE_MS = 1000;
export const RETRY_MAX_MS = 30000;

interface KioskPullDeps<T> {
  fetchConfig: () => Promise<unknown | null>;
  /** The fetched config as the kiosk shows it (migrated, with the pinned profile). */
  resolve: (parsed: unknown) => Promise<T>;
  apply: (config: T) => void;
  /** The fetched config differs from the last one fetched (a studio edit, not a reconnect). */
  onChange: () => void;
  /** A fetch has finished, whether it found a config or not. */
  settled: () => void;
}

/**
 * The kiosk's reads of the shared config: one on every new message of the config stream (the stream sends the current
 * version on connect, then one per save) and, if the stream stays silent, one of its own. A version already shown, or
 * already being read, reads nothing. Only the newest read counts, so a slow older response never replaces a newer one,
 * and a failed read leaves the local copy standing while it is retried with a capped backoff, even if the stream never
 * repeats the version. A repeat of a version that failed reads again at once. A config equal to the one shown is not
 * applied again (no redraw).
 */
export function startKioskPull<T>(deps: KioskPullDeps<T>, silentMs = STREAM_SILENT_MS): { message: (event?: { data?: unknown }) => void; stop: () => void } {
  let alive = true;
  let seq = 0;
  let last: string | null = null;
  let wanted: unknown; // the newest key the stream named
  let applied: unknown; // the key whose read has finished
  let hasApplied = false;
  let inflight: unknown;
  let reading = false;
  let failures = 0;
  let settledOnce = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const settle = () => {
    if (settledOnce) return;
    settledOnce = true;
    deps.settled();
  };
  const pull = async (key: unknown) => {
    const mine = ++seq;
    inflight = key;
    reading = true;
    try {
      const parsed = await deps.fetchConfig();
      if (!alive || mine !== seq) return;
      if (parsed) {
        const text = JSON.stringify(parsed);
        const merged = await deps.resolve(parsed);
        if (!alive || mine !== seq) return;
        if (text !== last) {
          const changed = last !== null;
          deps.apply(merged);
          last = text; // only once it is shown: a throwing apply is read and applied again
          if (changed) deps.onChange();
        }
      }
      // Nothing saved yet: the local copy stands.
      reading = false;
      applied = key;
      hasApplied = true;
      failures = 0;
    } catch {
      // Server offline: the local copy stands (and, if that is all there is, it is what mounts); read again later.
      if (!alive || mine !== seq) return;
      reading = false;
      const delay = Math.min(RETRY_BASE_MS * 2 ** failures, RETRY_MAX_MS);
      failures++;
      retry = setTimeout(() => {
        retry = undefined;
        void pull(key);
      }, delay);
    }
    settle();
  };
  const silent = setTimeout(() => void pull(undefined), silentMs);
  return {
    message: (event) => {
      clearTimeout(silent);
      const key = event?.data;
      if (key !== undefined) {
        if (reading && key === inflight) return;
        if (hasApplied && key === applied) return;
        if (key !== wanted) failures = 0;
        wanted = key;
      }
      clearTimeout(retry);
      retry = undefined;
      void pull(key);
    },
    stop: () => {
      alive = false;
      clearTimeout(silent);
      clearTimeout(retry);
    },
  };
}

import { useEffect, useState } from "react";

/**
 * The sensor history the dashboard server records (ips-server's history.rs, studio.db): the keys the saved graphs and
 * alert rules read, a reading a second, rolled up per minute and hour. A graph seeds its past from here when it mounts,
 * so it opens drawn instead of empty; without an answer (an older server, no database, nothing recorded for the key) it
 * starts empty and fills from the live readings, as before.
 */
export const HISTORY_URL = "/api/history";
export const HISTORY_STATUS_URL = "/api/history/status";
/** The most keys one request names (the server's limit). */
const KEYS_PER_REQUEST = 32;
/** A raw point is a second of readings. */
const SAMPLE_MS = 1000;

/** `[ts, value]` from the raw tier, `[ts, avg, min, max]` from a rolled one. */
export type HistoryPoint = [number, number] | [number, number, number, number];

interface HistoryAnswer {
  enabled?: boolean;
  series?: Record<string, HistoryPoint[]>;
}

/** What Settings shows: whether the server has a database, its size on disk, and how many keys have readings. */
export interface HistoryStatus {
  enabled: boolean;
  bytes: number;
  keys: number;
}

/** A point's value: the reading, or the bucket's average. */
const valueOf = (p: HistoryPoint): number => p[1];

async function fetchSome(keys: readonly string[], from: number, to: number, points: number, fetchImpl: typeof fetch): Promise<Map<string, number[]>> {
  const query = new URLSearchParams([...keys.map((k) => ["key", k]), ["from", String(from)], ["to", String(to)], ["points", String(points)]]);
  const res = await fetchImpl(`${HISTORY_URL}?${query}`, { cache: "no-store" });
  if (!res.ok) return new Map();
  const answer = (await res.json()) as HistoryAnswer;
  if (answer.enabled === false || !answer.series) return new Map();
  const found = new Map<string, number[]>();
  for (const key of keys) {
    const values = (answer.series[key] ?? []).map(valueOf).filter((v) => typeof v === "number" && Number.isFinite(v));
    if (values.length > 0) found.set(key, values);
  }
  return found;
}

/**
 * The recorded values of `keys` over the last `points` seconds, at most `points` each, oldest first: only the keys that
 * have some. Never throws: an unreachable server or a refused request is no history.
 */
export async function fetchHistory(keys: readonly string[], points: number, now: number = Date.now(), fetchImpl: typeof fetch = fetch): Promise<Map<string, number[]>> {
  const wanted = [...new Set(keys)];
  if (wanted.length === 0 || points < 1) return new Map();
  const from = now - points * SAMPLE_MS;
  const batches = Array.from({ length: Math.ceil(wanted.length / KEYS_PER_REQUEST) }, (_, i) => wanted.slice(i * KEYS_PER_REQUEST, (i + 1) * KEYS_PER_REQUEST));
  try {
    const answers = await Promise.all(batches.map((batch) => fetchSome(batch, from, now, points, fetchImpl)));
    return new Map(answers.flatMap((m) => [...m]));
  } catch {
    return new Map();
  }
}

/**
 * A graph's recorded past: up to `len` values of `key` from the server, oldest first, read once per key and length;
 * empty until they arrive and when there are none.
 */
export function useStudioHistory(key: string | undefined, len: number): readonly number[] {
  const [seed, setSeed] = useState<{ key: string; values: readonly number[] } | null>(null);
  useEffect(() => {
    if (!key) return;
    let alive = true;
    void fetchHistory([key], len).then((found) => {
      if (alive) setSeed({ key, values: found.get(key) ?? [] });
    });
    return () => {
      alive = false;
    };
  }, [key, len]);
  return seed && seed.key === key ? seed.values : [];
}

/** The recorded past before the live samples, kept to the last `len`; the live samples alone when there is none. */
export function seeded(seed: readonly number[], live: number[], len: number): number[] {
  return seed.length === 0 ? live : [...seed, ...live].slice(-len);
}

/** What Settings shows, or null when the server can't be asked. */
export async function historyStatus(fetchImpl: typeof fetch = fetch): Promise<HistoryStatus | null> {
  try {
    const res = await fetchImpl(HISTORY_STATUS_URL, { cache: "no-store" });
    if (!res.ok) return null;
    const s = (await res.json()) as Partial<HistoryStatus>;
    return { enabled: s.enabled === true, bytes: Number(s.bytes) || 0, keys: Number(s.keys) || 0 };
  } catch {
    return null;
  }
}

/** Deletes every recorded reading (this computer only); the status after it, or the server's words for a refusal. */
export async function clearHistory(fetchImpl: typeof fetch = fetch): Promise<HistoryStatus | string> {
  try {
    const res = await fetchImpl(HISTORY_URL, { method: "DELETE", headers: { "Content-Type": "application/json", "X-Dashboard-Control": "1" } });
    if (!res.ok) return (await res.text()) || `The server answered ${res.status}.`;
    const s = (await res.json()) as Partial<HistoryStatus>;
    return { enabled: s.enabled === true, bytes: Number(s.bytes) || 0, keys: Number(s.keys) || 0 };
  } catch {
    return "The server couldn't be reached.";
  }
}

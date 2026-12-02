/**
 * Which app serves the Data API: InfoPanel or Rust Panel. Both serve the same contract (endpoints, JSON, SSE deltas,
 * sensor keys and refs), so the sensor store, the streams, the catalog and the export never ask. Only what reads the
 * app itself does: the setup's checks of the app on this PC, and InfoPanel's data folder (its installed profiles).
 *
 * `GET /api` tells them apart: Rust Panel answers `{"name":"Rust Panel Data API","app":"rust-panel","version":…}`,
 * InfoPanel `{"name":"InfoPanel Data API"}` with no `app` (so a missing `app` is InfoPanel).
 */
import { DEFAULT_API_BASE, normalizeApiBase } from "./data-api";

export type Backend = "infopanel" | "rust-panel";

export interface BackendInfo {
  label: string;
  /** Its Data API's default address. */
  url: string;
  port: number;
  /** The process it runs as. */
  exe: string;
}

export const BACKENDS: Record<Backend, BackendInfo> = {
  infopanel: { label: "InfoPanel", url: DEFAULT_API_BASE, port: 3921, exe: "InfoPanel.exe" },
  "rust-panel": { label: "Rust Panel", url: "http://127.0.0.1:39210", port: 39210, exe: "rust-panel.exe" },
};

export const BACKEND_IDS = Object.keys(BACKENDS) as Backend[];

/** How copy names the data source when it doesn't know which app it is. */
export const ANY_SOURCE = "InfoPanel or Rust Panel";

/** What a Data API says it is (`GET /api`). `backend` is null for an `app` Studio doesn't know. */
export interface Identity {
  backend: Backend | null;
  /** Its `name`, e.g. "Rust Panel Data API". */
  name: string;
  /** Its `version`; null when it doesn't say (InfoPanel doesn't). */
  version: string | null;
  /** Its `app`; null when missing. */
  app: string | null;
}

/** Reads `GET /api`'s answer; null when it isn't a Data API's index. */
export function identify(index: unknown): Identity | null {
  if (!index || typeof index !== "object" || Array.isArray(index)) return null;
  const o = index as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const name = str(o.name);
  const app = str(o.app);
  if (!name && !app && !Array.isArray(o.endpoints)) return null;
  const backend: Backend | null = app === null ? "infopanel" : app.toLowerCase() === "rust-panel" ? "rust-panel" : null;
  return { backend, name: name ?? (backend ? `${BACKENDS[backend].label} Data API` : app ?? "Data API"), version: str(o.version), app };
}

/** "Rust Panel 0.3.1", "InfoPanel", or the name of an app Studio doesn't know. */
export function identityLabel(id: Identity): string {
  const label = id.backend ? BACKENDS[id.backend].label : id.name;
  return id.version ? `${label} ${id.version}` : label;
}

/** The "Answered by" line: "Rust Panel 0.3.1", or why Studio can't say (undefined: still asking). */
export function answeredBy(identity: Identity | null | undefined): string {
  if (identity === undefined) return "Asking…";
  if (identity === null) return "Nothing answered";
  return identity.backend ? identityLabel(identity) : `${identityLabel(identity)} (not ${ANY_SOURCE})`;
}

export type IdentityProbe = { ok: true; ms: number; identity: Identity } | { ok: false; timedOut: boolean };

/** How long `probeIdentity` waits for `/api`. */
export const IDENTIFY_TIMEOUT_MS = 5000;

/** Asks `{base}/api` what it is. A 200 that isn't a Data API index is not an answer. Rethrows when `signal` aborts. */
export async function probeIdentity(
  base: string,
  { signal, timeoutMs = IDENTIFY_TIMEOUT_MS, fetchImpl = fetch, now = () => performance.now() }: { signal?: AbortSignal; timeoutMs?: number; fetchImpl?: typeof fetch; now?: () => number } = {},
): Promise<IdentityProbe> {
  const start = now();
  const limit = AbortSignal.timeout(timeoutMs);
  try {
    const res = await fetchImpl(`${base}/api`, { cache: "no-store", signal: signal ? AbortSignal.any([signal, limit]) : limit });
    if (res.status !== 200) return { ok: false, timedOut: false };
    const identity = identify(await res.json());
    return identity ? { ok: true, ms: Math.round(now() - start), identity } : { ok: false, timedOut: false };
  } catch (err) {
    if (signal?.aborted) throw err;
    return { ok: false, timedOut: err instanceof DOMException && err.name === "TimeoutError" };
  }
}

/** `host:port` of an address (localhost reads as 127.0.0.1), or null when it isn't one. */
export function hostPort(address: string): string | null {
  const base = normalizeApiBase(address.trim());
  if (!base) return null;
  const url = new URL(base);
  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  const host = url.hostname === "localhost" ? "127.0.0.1" : url.hostname;
  return `${host}:${port}`;
}

/** The addresses to try, in order: the one set, then InfoPanel's default, then Rust Panel's (each once). */
export function candidates(address: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of [address, ...BACKEND_IDS.map((b) => BACKENDS[b].url)]) {
    const base = normalizeApiBase(raw.trim());
    const key = base && hostPort(base);
    if (!base || !key || seen.has(key)) continue;
    seen.add(key);
    out.push(base);
  }
  return out;
}

export interface Detected {
  /** The address that answered. */
  base: string;
  identity: Identity;
  ms: number;
}

/**
 * The first of `candidates(address)` whose `/api` answers, or null when none does. `onlySet` asks only the address set
 * (another PC: the defaults are this PC's).
 */
export async function detect(
  address: string,
  probe: (base: string) => Promise<IdentityProbe>,
  { onlySet = false }: { onlySet?: boolean } = {},
): Promise<Detected | null> {
  const list = onlySet ? candidates(address).slice(0, normalizeApiBase(address.trim()) ? 1 : 0) : candidates(address);
  for (const base of list) {
    const p = await probe(base);
    if (p.ok) return { base, identity: p.identity, ms: p.ms };
  }
  return null;
}

/** The backend whose default address this is (loopback only), or null. */
export function backendAt(address: string): Backend | null {
  const at = hostPort(address);
  return BACKEND_IDS.find((b) => hostPort(BACKENDS[b].url) === at) ?? null;
}

// ---- the settings' address and port ----

export type Preset = Backend | "custom";

export const PRESETS: { value: Preset; label: string }[] = [
  { value: "infopanel", label: `InfoPanel (${BACKENDS.infopanel.port})` },
  { value: "rust-panel", label: `Rust Panel (${BACKENDS["rust-panel"].port})` },
  { value: "custom", label: "Custom" },
];

/** Which preset an address is: a backend's default address, else custom. */
export const presetOf = (address: string): Preset => backendAt(address) ?? "custom";

/** The address a preset sets; null for custom (it keeps what is typed). */
export const presetUrl = (preset: Preset): string | null => (preset === "custom" ? null : BACKENDS[preset].url);

/** An address split for the host and port fields; null when it isn't an http(s) URL. */
export function splitAddress(address: string): { scheme: "http" | "https"; host: string; port: string; path: string } | null {
  const base = normalizeApiBase(address);
  if (!base) return null;
  const url = new URL(base);
  const path = url.pathname === "/" ? "" : url.pathname;
  return { scheme: url.protocol === "https:" ? "https" : "http", host: url.hostname, port: url.port, path };
}

/** A port as the field accepts it: 1 to 65535, digits only. */
export const validPort = (port: string): boolean => /^\d{1,5}$/.test(port.trim()) && Number(port) >= 1 && Number(port) <= 65535;

/** The address from the host and port fields; null when either isn't valid. An empty port keeps the scheme's own. */
export function joinAddress(host: string, port: string, scheme: "http" | "https" = "http", path = ""): string | null {
  const h = host.trim();
  const p = port.trim();
  if (!h || /[\s/?#@]/.test(h) || (p !== "" && !validPort(p))) return null;
  const bracketed = h.includes(":") && !h.startsWith("[") ? `[${h}]` : h;
  return normalizeApiBase(`${scheme}://${bracketed}${p ? `:${Number(p)}` : ""}${path}`);
}

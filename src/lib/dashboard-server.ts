import { CanvasRejectedError, inlineCanvases, liftCanvases } from "@/lib/canvas-store";
import type { DashboardConfig } from "@/lib/layout";
import type { SettingsPatch } from "@/lib/settings-patch";

/**
 * Endpoints of the dashboard's own server (ips-server), which serves this
 * page — so they are same-origin paths. `npm run dev` proxies them to the
 * running server (vite.config.ts). Sensor data comes from InfoPanel's
 * Data API instead (see lib/data-api).
 */
export const CONFIG_URL = "/api/config";
export const CONFIG_EVENTS_URL = "/events/config";
/** The Settings window's instant writes (ips-server's config_settings.rs). */
export const CONFIG_SETTINGS_URL = "/api/config/settings";
export const IMAGE_PROXY_URL = "/api/image-proxy";
/** Whether a page lets this dashboard frame it (ips-server's frame_check.rs). */
export const FRAME_CHECK_URL = "/api/frame-check";

export type FrameCheck = "allowed" | "refused" | "unknown";

/** What the server says of framing `url` here; "unknown" when it can't tell or can't be asked. */
export async function checkFraming(url: string): Promise<FrameCheck> {
  try {
    const res = await fetch(`${FRAME_CHECK_URL}?url=${encodeURIComponent(url)}`, { cache: "no-store" });
    if (!res.ok) return "unknown";
    const { frame } = (await res.json()) as { frame?: unknown };
    return frame === "allowed" || frame === "refused" ? frame : "unknown";
  } catch {
    return "unknown";
  }
}

/** The port the server listens on until the app settings say otherwise (the server and src-tauri/src/settings.rs use the same), and the kiosk page on it. */
export const DEFAULT_SERVER_PORT = 3922;
export const DEFAULT_KIOSK_URL = `http://127.0.0.1:${DEFAULT_SERVER_PORT}/?kiosk=1`;

/**
 * The Settings revision this window's working copy holds: every patch up to it is in the copy (X-Settings-Rev, the
 * server's `settingsRev`). Sent with each push, so the server applies again any patch that landed after the config being
 * pushed was built. Only what the page has applied counts: a revision it has merely heard of never goes here.
 */
let appliedRev: number | null = null;
/** The newest revision the server has named to this window (a read, the config stream, a save), applied or not. */
let heardRev: number | null = null;
/**
 * The revision a creating save (one that named none) was stored at. A save queued behind it was built on the same copy,
 * so it holds that revision too, though the page had none when it was made.
 */
let createdRev: number | null = null;

/** The Settings revision this page's working copy holds (null before it adopted a saved copy or created one). */
export const knownSettingsRev = (): number | null => appliedRev;

/**
 * The Settings patches after revision `since` (GET /api/config/settings?since=): how a studio the Settings window
 * can't reach directly (one in a browser) catches up when the config stream names a newer revision.
 */
export async function fetchSettingsPatches(since: number): Promise<{ rev: number; patch: SettingsPatch }[]> {
  return (await missedSettings(since)).patches;
}

/** Note a revision the working copy now holds: an adopted read of the saved config, a save, or a patch it applied. */
export function noteSettingsRev(rev: number): void {
  if (!Number.isFinite(rev)) return;
  appliedRev = Math.max(appliedRev ?? rev, rev);
  hearSettingsRev(rev);
}

/** The working copy was replaced by a read of the saved config at `rev` (null: nothing saved): it holds exactly that. */
export function adoptSettingsRev(rev: number | null): void {
  appliedRev = rev !== null && Number.isFinite(rev) ? rev : null;
  createdRev = null;
  if (appliedRev !== null) hearSettingsRev(appliedRev);
}

/** Note a revision the server named (the config stream, a read not adopted yet) without claiming the copy holds it. */
export function hearSettingsRev(rev: number): void {
  if (Number.isFinite(rev)) heardRev = Math.max(heardRev ?? rev, rev);
}

/** The applied revision while the server has named a newer one (patches to fetch), else null. */
export function settingsBehind(): number | null {
  return appliedRev !== null && heardRev !== null && heardRev > appliedRev ? appliedRev : null;
}

export interface MissedSettings {
  patches: { rev: number; patch: SettingsPatch }[];
  /** The server's newest revision. */
  settingsRev: number;
  /** Every patch after `since` is here (they follow one another up to `settingsRev`). False when the server no longer
   * keeps some (more than its log holds, or it restarted): the working copy then has to be read again. */
  complete: boolean;
}

/** The Settings patches after `since`, and whether they are all of them. */
export async function missedSettings(since: number): Promise<MissedSettings> {
  const res = await fetch(`${CONFIG_SETTINGS_URL}?since=${since}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`settings patches: ${res.status}`);
  const { settingsRev, patches } = (await res.json()) as { settingsRev: number; patches: { rev: number; patch: SettingsPatch }[] };
  const complete = patches.every((p, k) => p.rev === since + k + 1) && (patches.at(-1)?.rev ?? since) === settingsRev;
  return { patches, settingsRev, complete };
}

/**
 * The config saved on the server, its canvas zones' canvases loaded from the
 * canvas store (lib/canvas-store; one that can't be loaded keeps its ref), or
 * null when nothing is saved yet.
 * Throws when the server can't be reached or answers with an error.
 */
export async function fetchConfig(): Promise<Partial<DashboardConfig> | null> {
  return (await fetchConfigSnapshot()).config;
}

export interface ConfigBaseline {
  base: string;
}

export interface ConfigSnapshot {
  config: Partial<DashboardConfig> | null;
  /** The hash of the stored bytes (`"empty"` when nothing is saved), or null from a server that sends none. */
  base: string | null;
  /** The Settings revision the stored copy holds (null when nothing is saved). Heard, not applied: the caller notes it
   * (`noteSettingsRev`) once it has adopted this copy. */
  rev: number | null;
}

export async function fetchConfigSnapshot(): Promise<ConfigSnapshot> {
  const res = await fetch(CONFIG_URL, { cache: "no-store" });
  if (res.status === 404) return { config: null, base: "empty", rev: null };
  if (!res.ok) throw new Error(`config load failed: ${res.status}`);
  const header = res.headers.get("X-Settings-Rev");
  const rev = header === null || !Number.isFinite(Number(header)) ? null : Number(header);
  if (rev !== null) hearSettingsRev(rev);
  const parsed = (await res.json()) as Partial<DashboardConfig> | null;
  const config = parsed && Array.isArray(parsed.profiles) ? await inlineCanvases(parsed) : null;
  return { config, base: res.headers.get("X-Config-Base"), rev };
}

/** The server holds a config saved by a newer dashboard version and refused this one (409). */
export class NewerConfigError extends Error {
  constructor() {
    super("a newer dashboard version saved this config; reload");
  }
}

/** The server answered a save with an error status (it was reached); `reason` is its message. */
export class ConfigRejectedError extends Error {
  readonly status: number;

  constructor(status: number, reason = "") {
    super(`config save failed: ${status}${reason ? ` (${reason})` : ""}`);
    this.status = status;
  }
}

/** The server refused a save because it takes edits from its own computer only (ALLOW_REMOTE_EDIT, ips-server's request_guard.rs). */
export function isRemoteEditRefusal(err: unknown): boolean {
  return err instanceof ConfigRejectedError && err.status === 403 && err.message.includes("other devices");
}

/** A failed push means the server could not be reached (a network error), not that it answered with a refusal. */
export function isUnreachable(err: unknown): boolean {
  return !(err instanceof NewerConfigError) && !(err instanceof ConfigRejectedError);
}

/** What the server said of a save it took: the backup it kept of the file it replaced, when the save raised the version. */
export interface SaveResult {
  backup?: string;
}

/** The push in flight: pushes run one after another, so a slow canvas save can't land an older config last. */
let pushing: Promise<unknown> = Promise.resolve();

/**
 * Save the config on the server, where every kiosk page reads it: its
 * canvases go to the canvas store first, the config then holds their refs. `replace`: the config is meant to
 * replace the saved one whole (Reset everything…), so no Settings patch is applied again over it.
 */
export function pushConfig(config: DashboardConfig, replace = false, baseline?: ConfigBaseline): Promise<SaveResult> {
  const revision = appliedRev;
  const run = pushing.then(async () => {
    // A save made before the page had a revision, queued behind the one that created the config, holds that one's.
    const holds = revision ?? createdRev;
    const lifted = await liftCanvases(config).catch((err: unknown) => {
      // A refused canvas is a refused save, not an unreachable server.
      throw err instanceof CanvasRejectedError ? new ConfigRejectedError(err.status, err.message) : err;
    });
    const res = await fetch(CONFIG_URL, {
      method: "POST",
      // The custom header makes a cross-site POST preflight (see the server's request guard).
      headers: {
        "Content-Type": "application/json",
        "X-Dashboard-Config": "1",
        ...(!replace && holds !== null && { "X-Settings-Rev": String(holds) }),
        // Read inside the queue: a preceding save by this editor may have advanced its base.
        ...(baseline && { "X-Config-Base": baseline.base }),
      },
      body: JSON.stringify(lifted),
    });
    if (res.status === 409) throw new NewerConfigError();
    // 422: a canvasRef names no file in the canvas store.
    if (!res.ok) throw new ConfigRejectedError(res.status, (await res.text().catch(() => "")).slice(0, 200));
    if (baseline) baseline.base = res.headers.get("X-Config-Base") ?? baseline.base;
    // A push that named no revision (a first save, Reset everything) was stored as sent: the copy holds the revision the
    // server names. One that named a revision may have had newer patches applied again on the server; those reach the
    // copy through the stream instead.
    const named = res.headers.get("X-Settings-Rev");
    if ((holds === null || replace) && named) {
      noteSettingsRev(Number(named));
      if (!replace) createdRev = Number(named);
    }
    const { backup } = (await res.json().catch(() => ({}))) as { backup?: unknown };
    return typeof backup === "string" ? { backup } : {};
  });
  pushing = run.catch(() => {});
  return run;
}

/**
 * Merge a Settings change into the config saved on the server (PLAN decision 22): kiosks pull it at once, and the
 * rest of the saved config stays as it is. Resolves to the patch's revision. Throws `ConfigRejectedError` on a
 * refusal, anything else when unreachable.
 */
export async function patchSettings(patch: SettingsPatch): Promise<number> {
  const res = await fetch(CONFIG_SETTINGS_URL, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "X-Dashboard-Config": "1" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new ConfigRejectedError(res.status, (await res.text().catch(() => "")).slice(0, 200));
  const { settingsRev: rev } = (await res.json().catch(() => ({}))) as { settingsRev?: number };
  return typeof rev === "number" ? rev : 0;
}

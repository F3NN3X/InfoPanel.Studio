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
 * The newest Settings patch this window knows the server has taken (X-Settings-Rev), sent with each push so the
 * server can apply again any patch that landed after the config being pushed was built (the server's `settingsRev`).
 */
let settingsRev: number | null = null;

/** The newest Settings revision this page knows (null before the saved config was read). */
export const knownSettingsRev = (): number | null => settingsRev;

/**
 * The Settings patches after revision `since` (GET /api/config/settings?since=): how a studio the Settings window
 * can't reach directly (one in a browser) catches up when the config stream names a newer revision.
 */
export async function fetchSettingsPatches(since: number): Promise<{ rev: number; patch: SettingsPatch }[]> {
  const res = await fetch(`${CONFIG_SETTINGS_URL}?since=${since}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`settings patches: ${res.status}`);
  return ((await res.json()) as { patches: { rev: number; patch: SettingsPatch }[] }).patches;
}

/** Note a revision: from a read of the saved config, or a Settings change this window was told about. */
export function noteSettingsRev(rev: number): void {
  if (Number.isFinite(rev)) settingsRev = Math.max(settingsRev ?? 0, rev);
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

export async function fetchConfigSnapshot() {
  const res = await fetch(CONFIG_URL, { cache: "no-store" });
  if (res.status === 404) return { config: null, base: "empty" };
  if (!res.ok) throw new Error(`config load failed: ${res.status}`);
  const rev = res.headers.get("X-Settings-Rev");
  if (rev !== null) noteSettingsRev(Number(rev));
  const parsed = (await res.json()) as Partial<DashboardConfig> | null;
  const config = parsed && Array.isArray(parsed.profiles) ? await inlineCanvases(parsed) : null;
  return { config, base: res.headers.get("X-Config-Base") };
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
  const revision = settingsRev;
  const run = pushing.then(async () => {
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
        ...(!replace && revision !== null && { "X-Settings-Rev": String(revision) }),
        // Read inside the queue: a preceding save by this editor may have advanced its base.
        ...(baseline && { "X-Config-Base": baseline.base }),
      },
      body: JSON.stringify(lifted),
    });
    if (res.status === 409) throw new NewerConfigError();
    // 422: a canvasRef names no file in the canvas store.
    if (!res.ok) throw new ConfigRejectedError(res.status, (await res.text().catch(() => "")).slice(0, 200));
    if (baseline) baseline.base = res.headers.get("X-Config-Base") ?? baseline.base;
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

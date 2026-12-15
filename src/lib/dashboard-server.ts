import { CanvasRejectedError, inlineCanvases, liftCanvases } from "@/lib/canvas-store";
import type { DashboardConfig } from "@/lib/layout";
import { type SettingsPatch, withSettingsPatch } from "@/lib/settings-patch";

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

/** A Settings change the server took: its revision, and the bases of the saved copy it was applied to and the one it made. */
export interface SettingsChange {
  rev: number;
  patch: SettingsPatch;
  from?: string;
  to?: string;
}

/**
 * The changes this window has, oldest first: those its copy took and those a save was answered with. A save waiting in
 * the queue was built before some of them, and the base it goes with is followed through them.
 */
let changes: SettingsChange[] = [];
const CHANGES_KEPT = 200;

function keepChanges(added: readonly SettingsChange[]): void {
  const byRev = new Map(changes.map((c) => [c.rev, c]));
  for (const c of added) byRev.set(c.rev, { ...byRev.get(c.rev), ...c });
  changes = [...byRev.values()].sort((a, b) => a.rev - b.rev).slice(-CHANGES_KEPT);
}

/**
 * The base moves with the copy: a change the copy holds, applied to the very bytes the base names, makes the base the
 * bytes it left. One applied to other bytes (another editor's save came first) leaves the base, and the next save is
 * the server's to refuse.
 */
function followChanges(baseline: ConfigBaseline): void {
  for (const c of changes) {
    if (c.to && c.from === baseline.base && typeof baseline.rev === "number" && c.rev > baseline.rev && c.rev <= (appliedRev ?? -Infinity)) {
      baseline.base = c.to;
      baseline.rev = c.rev;
    }
  }
}

/** The working copy takes `change`: it holds its revision now, and its base follows. */
export function takeSettingsChange(change: SettingsChange, baseline: ConfigBaseline | null): void {
  noteSettingsRev(change.rev);
  keepChanges([change]);
  if (baseline) followChanges(baseline);
}

/** A restarted server numbers the same copy anew: what held revision `from` holds `to`. For saves waiting in the queue. */
let renumbered: { from: number; to: number } | null = null;

/**
 * The saved config is still the copy `baseline` names, now at revision `rev` (a restart numbers it anew). Taken only when
 * the working copy holds exactly that copy's settings: one that took changes past it may hold a setting changed back since.
 */
export function renumberSettings(baseline: ConfigBaseline, rev: number | null): void {
  if (rev === null || appliedRev === null || baseline.rev !== appliedRev || rev === appliedRev) return;
  renumbered = { from: appliedRev, to: rev };
  changes = changes.filter((c) => c.rev <= rev);
  appliedRev = rev;
  baseline.rev = rev;
  hearSettingsRev(rev);
}

/** The Settings revision this page's working copy holds (null before it adopted a saved copy or created one). */
export const knownSettingsRev = (): number | null => appliedRev;

/**
 * The Settings patches after revision `since` (GET /api/config/settings?since=): how a studio the Settings window
 * can't reach directly (one in a browser) catches up when the config stream names a newer revision.
 */
export async function fetchSettingsPatches(since: number): Promise<SettingsChange[]> {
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
  changes = [];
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
  patches: SettingsChange[];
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
  const { settingsRev, patches } = (await res.json()) as { settingsRev: number; patches: SettingsChange[] };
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
  /** The Settings revision the bytes `base` names hold (absent when the server named none). */
  rev?: number | null;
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

/**
 * The save would bring in files the server deleted since (a clean up, here or in another window): nothing was written.
 * `missing`: their hashes; `accept`: what a save that goes ahead without exactly those files sends back.
 */
export class MissingFilesError extends ConfigRejectedError {
  readonly missing: string[];
  readonly accept: string;

  constructor(reason: string, missing: string[], accept: string) {
    super(422, reason);
    this.missing = missing;
    this.accept = accept;
  }
}

/** The error of a save the server answered with a refusal. */
async function rejected(res: Response): Promise<ConfigRejectedError> {
  const text = await res.text().catch(() => "");
  if (res.status === 422) {
    try {
      const { error, missing, accept } = JSON.parse(text) as { error: string; missing: string[]; accept: string };
      if (Array.isArray(missing) && typeof accept === "string") return new MissingFilesError(error, missing, accept);
    } catch {
      // A canvasRef that names no file in the canvas store is told in plain text.
    }
  }
  return new ConfigRejectedError(res.status, text.slice(0, 200));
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
  /**
   * The Settings changes the server applied again inside this save: the saved file holds them and the copy that was sent
   * does not. The working copy takes them as soon as the save is acknowledged, before anything is built on the new base.
   */
  replayed?: SettingsChange[];
  /** The Settings revision the saved file holds: the working copy's too, once it has taken `replayed`. */
  rev?: number;
}

/** The push in flight: pushes run one after another, so a slow canvas save can't land an older config last. */
let pushing: Promise<unknown> = Promise.resolve();

/**
 * Save the config on the server, where every kiosk page reads it: its
 * canvases go to the canvas store first, the config then holds their refs. `replace`: the config is meant to
 * replace the saved one whole (Reset everything…), so no Settings patch is applied again over it. `accept`: the
 * `MissingFilesError` the user chose to save in spite of.
 */
export function pushConfig(config: DashboardConfig, replace = false, baseline?: ConfigBaseline, accept?: string): Promise<SaveResult> {
  const revision = appliedRev;
  const run = pushing.then(async () => {
    // A save made before the page had a revision, queued behind the one that created the config, holds that one's.
    const named = revision ?? createdRev;
    // Given the changes this window got while it waited: the base it goes with, read here because a save before it may have
    // moved it, holds them, and a server restarted since could not apply them again.
    const behind = replace || named === null ? [] : changes.filter((c) => c.rev > named);
    let holds = behind.at(-1)?.rev ?? named;
    if (renumbered && holds === renumbered.from) holds = renumbered.to;
    const against = baseline && { ...baseline };
    const lifted = await liftCanvases(behind.reduce((c, p) => withSettingsPatch(c, p.patch), config)).catch((err: unknown) => {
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
        ...(against && { "X-Config-Base": against.base }),
        ...(accept && { "X-Accept-Missing": accept }),
        // Which revision that base is at: when the copy sent holds another, its hash alone does not say it is current.
        ...(!replace && holds !== null && typeof against?.rev === "number" && { "X-Config-Base-Rev": String(against.rev) }),
      },
      body: JSON.stringify(lifted),
    });
    if (res.status === 409) throw new NewerConfigError();
    if (!res.ok) throw await rejected(res);
    const { backup, replayed } = (await res.json().catch(() => ({}))) as { backup?: unknown; replayed?: SaveResult["replayed"] };
    const header = res.headers.get("X-Settings-Rev");
    const rev = header === null || !Number.isFinite(Number(header)) ? null : Number(header);
    if (Array.isArray(replayed)) keepChanges(replayed);
    // Nothing was applied again, so what was sent is the whole file, at the revision a restarted server gives it.
    else if (!replace && holds !== null && rev !== null && rev !== holds) renumbered = { from: holds, to: rev };
    if (baseline) {
      baseline.base = res.headers.get("X-Config-Base") ?? baseline.base;
      baseline.rev = rev;
      // A change that reached the copy before this answer was applied to the file this save wrote.
      followChanges(baseline);
    }
    // A push that named no revision (a first save, Reset everything) was stored as sent: the copy holds the revision the
    // server names. One that named a revision may have had newer patches applied again on the server: the caller gives the
    // working copy those (`replayed`), and only then does it hold that revision.
    if ((holds === null || replace) && rev !== null) {
      noteSettingsRev(rev);
      if (!replace) createdRev = rev;
    }
    return { ...(typeof backup === "string" && { backup }), ...(Array.isArray(replayed) && { replayed }), ...(rev !== null && { rev }) };
  });
  pushing = run.catch(() => {});
  return run;
}

/**
 * Merge a Settings change into the config saved on the server (PLAN decision 22): kiosks pull it at once, and the
 * rest of the saved config stays as it is. Resolves to the change as the server took it. Throws `ConfigRejectedError` on a
 * refusal, anything else when unreachable.
 */
export async function patchSettings(patch: SettingsPatch): Promise<SettingsChange> {
  const res = await fetch(CONFIG_SETTINGS_URL, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "X-Dashboard-Config": "1" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new ConfigRejectedError(res.status, (await res.text().catch(() => "")).slice(0, 200));
  const { settingsRev: rev, from, to } = (await res.json().catch(() => ({}))) as { settingsRev?: number; from?: string; to?: string };
  return { patch, rev: typeof rev === "number" ? rev : 0, ...(from && to && { from, to }) };
}

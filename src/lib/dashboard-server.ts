import { CanvasRejectedError, inlineCanvases, liftCanvases } from "@/lib/canvas-store";
import type { DashboardConfig } from "@/lib/layout";
import { editsText, type SettingsPatch, withSettingsPatch } from "@/lib/settings-patch";

/**
 * Endpoints of the dashboard's own server (sidegrid-server), which serves this
 * page — so they are same-origin paths. `npm run dev` proxies them to the
 * running server (vite.config.ts). Sensor data comes from InfoPanel's
 * Data API instead (see lib/data-api).
 */
export const CONFIG_URL = "/api/config";
export const CONFIG_EVENTS_URL = "/events/config";
/** The Settings window's instant writes (sidegrid-server's config_settings.rs). */
export const CONFIG_SETTINGS_URL = "/api/config/settings";
export const IMAGE_PROXY_URL = "/api/image-proxy";
/** Whether a page lets this dashboard frame it (sidegrid-server's frame_check.rs). */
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

/** A save the server may have stored though this window never heard so: its answer is still to come, or was lost. */
export interface UnansweredSave {
  /** The base the server gives it once stored (the hash of the bytes sent); absent where this page can't hash. */
  base?: string;
  /** What it says apart from its Settings (`editsOf`): a save the server applied a change to has another base, not this. */
  edits?: string;
  /** The Settings revision it holds (null: the first save of an empty server). */
  rev: number | null;
  /** Other edits of this window went out before it without an answer. */
  more?: boolean;
}

/**
 * The latest save this window sent, until it is answered. A server copy that is this save holds just what this window last
 * sent, so its next edit goes on from it. The bytes of an earlier one say nothing: the later ones never arrived, or
 * another editor went back to them since.
 */
let unanswered: UnansweredSave | null = null;

/** What a draft keeps, so the window that restores it can go on from that save if it landed. */
export const unansweredSave = (): UnansweredSave | null => unanswered;

/** The base the server gives `text` once stored, or undefined without WebCrypto (a page from another computer over http). */
async function baseOf(text: string): Promise<string | undefined> {
  const digest = await globalThis.crypto?.subtle?.digest("SHA-256", new TextEncoder().encode(text));
  return digest && [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The hash of what `config`, its canvases by reference, says apart from its Settings; undefined as for `baseOf`. */
export const editsOf = (config: Partial<DashboardConfig>): Promise<string | undefined> => baseOf(editsText(config));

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

/**
 * The working copy was replaced by a read of the saved config at `rev` (null: nothing saved): it holds exactly that. Or by
 * a draft that holds `rev`, with the save its own window had no answer to (`sent`).
 */
export function adoptSettingsRev(rev: number | null, sent: UnansweredSave | null = null): void {
  unanswered = sent;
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
 * The saved config is not the copy the save was built on (412): nothing was written. `editor`: another editor saved it.
 * Without that it isn't known who did: after a server restart, for one, a missed Settings change looks the same.
 */
export class ConfigConflictError extends ConfigRejectedError {
  readonly editor: boolean;

  constructor(editor: boolean) {
    super(412, editor ? "another editor saved this config; reload before editing" : "the saved config changed since it was read; reload before editing");
    this.editor = editor;
  }
}

/**
 * The save would bring in files the server deleted since (a clean up, here or in another window): nothing was written.
 * `missing`: their hashes; `accept`: what a save that goes ahead without exactly those files sends back; `unchecked`: the
 * server could not check whether they were deleted.
 */
export class MissingFilesError extends ConfigRejectedError {
  readonly missing: string[];
  readonly accept: string;
  readonly unchecked: boolean;

  constructor(reason: string, missing: string[], accept: string, unchecked = false) {
    super(422, reason);
    this.missing = missing;
    this.accept = accept;
    this.unchecked = unchecked;
  }
}

/** The error of a save the server answered with a refusal. */
async function rejected(res: Response): Promise<ConfigRejectedError> {
  const text = await res.text().catch(() => "");
  if (res.status === 422) {
    try {
      const { error, missing, accept, unchecked } = JSON.parse(text) as { error: string; missing: string[]; accept: string; unchecked?: boolean };
      if (Array.isArray(missing) && typeof accept === "string") return new MissingFilesError(error, missing, accept, unchecked === true);
    } catch {
      // A canvasRef that names no file in the canvas store is told in plain text.
    }
  }
  return new ConfigRejectedError(res.status, text.slice(0, 200));
}

/** The server refused a save because it takes edits from its own computer only (ALLOW_REMOTE_EDIT, sidegrid-server's request_guard.rs). */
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

/**
 * What a save refused over its base (412) was up against. `own`: the server's copy is `earlier`, the latest save this
 * window sent before it, or was before the Settings changes made on it. `editor`: only another editor's save explains
 * it: the server still keeps every Settings change since `against`, and no save of this window can be the copy.
 * Throws when the server can't be asked.
 */
async function explainRefusal(against: ConfigBaseline, holds: number | null, earlier: UnansweredSave | null): Promise<{ own?: { base: string; rev: number | null }; editor: boolean }> {
  const stored = earlier && (await fetch(CONFIG_URL, { cache: "no-store" }));
  const revs = [holds, against.rev, earlier?.rev].filter((rev) => typeof rev === "number");
  const { patches, complete } = revs.length ? await missedSettings(Math.min(...revs)) : { patches: [], complete: !earlier };
  const base = earlier?.base;
  if (earlier && base && (base === stored?.headers.get("X-Config-Base") || patches.some((p) => p.from === base))) return { own: { base, rev: earlier.rev }, editor: false };
  if (!earlier) return { editor: complete };
  if (!complete || earlier.more || !earlier.edits || !stored?.ok) return { editor: false };
  // The same but for its Settings: this window's save, that the server applied a change to again.
  return { editor: (await editsOf((await stored.json()) as Partial<DashboardConfig>)) !== earlier.edits };
}

/** The push in flight: pushes run one after another, so a slow canvas save can't land an older config last. */
let pushing: Promise<unknown> = Promise.resolve();

/**
 * Save the config on the server, where every kiosk page reads it: its
 * canvases go to the canvas store first, the config then holds their refs. `replace`: the config is meant to
 * replace the saved one whole (Reset everything…), so no Settings patch is applied again over it. `accept`: the
 * `MissingFilesError` the user chose to save in spite of. `sending`: called as it goes out, when `unansweredSave` names it:
 * a draft has to say so first, or a window that finds the draft would take an older save for the latest.
 */
export function pushConfig(config: DashboardConfig, replace = false, baseline?: ConfigBaseline, accept?: string, sending?: () => void): Promise<SaveResult> {
  const revision = appliedRev;
  const run = pushing.then(async () => {
    // A save made before the page had a revision, queued behind the one that created the config, holds that one's.
    const named = revision ?? createdRev;
    // Given the changes this window got while it waited: the base it goes with, read here because a save before it may have
    // moved it, holds them, and a server restarted since could not apply them again.
    const behind = replace || named === null ? [] : changes.filter((c) => c.rev > named);
    let holds = behind.at(-1)?.rev ?? named;
    if (renumbered && holds === renumbered.from) holds = renumbered.to;
    let against = baseline && { ...baseline };
    const lifted = await liftCanvases(behind.reduce((c, p) => withSettingsPatch(c, p.patch), config)).catch((err: unknown) => {
      // A refused canvas is a refused save, not an unreachable server.
      throw err instanceof CanvasRejectedError ? new ConfigRejectedError(err.status, err.message) : err;
    });
    const body = JSON.stringify(lifted);
    const [base, edits] = baseline && !replace ? await Promise.all([baseOf(body), editsOf(lifted)]) : [];
    const earlier = unanswered;
    const post = async () => {
      if (baseline && !replace) {
        // (the same again, also with a Settings change taken since, is no other edit)
        const more = !!earlier && (earlier.more || !edits || earlier.edits !== edits);
        unanswered = { ...(base && { base, edits }), rev: holds, ...(more && { more }) };
        sending?.();
      }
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
        body,
      });
      // Refused, so not stored: the save before it is the latest again.
      if (res.status >= 400 && res.status < 500) unanswered = earlier;
      return res;
    };
    let res = await post();
    if (res.status === 412 && baseline && against) {
      const { own, editor } = await explainRefusal(against, holds, earlier);
      if (!own) throw new ConfigConflictError(editor);
      // Asked again on that save's base. The server is what decides: it takes this only while its copy is that save, with
      // at most Settings changes on it that it applies again. (a base whose revision isn't known is never level with one)
      // `baseline` stays until there is an answer: were this one lost too, that save would be no base to go back to.
      against = { base: own.base, rev: own.rev ?? -1 };
      res = await post();
      if (res.status === 412) throw new ConfigConflictError(false);
    }
    if (res.status === 409) throw new NewerConfigError();
    if (!res.ok) throw await rejected(res);
    const { backup, replayed } = (await res.json().catch(() => ({}))) as { backup?: unknown; replayed?: SaveResult["replayed"] };
    const header = res.headers.get("X-Settings-Rev");
    const rev = header === null || !Number.isFinite(Number(header)) ? null : Number(header);
    if (Array.isArray(replayed)) keepChanges(replayed);
    // Nothing was applied again, so what was sent is the whole file, at the revision a restarted server gives it.
    else if (!replace && holds !== null && rev !== null && rev !== holds) renumbered = { from: holds, to: rev };
    if (baseline) {
      unanswered = null;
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

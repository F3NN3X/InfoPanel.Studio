/**
 * The first-run setup's data checks (SPEC §4–§5, §8): eight checks of the link from the data source (InfoPanel or Rust
 * Panel) to the screens, run one after another, each to a status, a one-line result and, when it failed or warned, why and how to fix it. Pure: the
 * probes (InfoPanel on this PC, the Data API, the server) come in as functions, so the order, the skip rules and the
 * copy are tested with fakes. `runChecks` yields each check as it starts and as it ends; aborting its signal drops the
 * rest. Copy marks UI names `**bold**` and values `` `code` ``.
 *
 * Which app it is (the backend) is chosen, or found: the run asks the address set, then InfoPanel's and Rust Panel's
 * defaults, what answers (`GET /api`). Checks 1 to 4 then read that app on this PC; checks 5 to 8 are the same for both,
 * since both serve the same Data API.
 */
import type { ApiSources } from "@/lib/catalog";
import { normalizeApiBase } from "@/lib/data-api";
import { BACKEND_IDS, BACKENDS, detect, hostPort, identityLabel, type Backend, type Detected, type Identity, type IdentityProbe } from "@/lib/data-source";
import type { SensorMap } from "@/modules/types";

export { hostPort };

export const CHECK_IDS = ["installed", "running", "version", "switch", "reachable", "sensors", "live", "server"] as const;
export type CheckId = (typeof CHECK_IDS)[number];

/** Checks 1 to 4 read the data source's app on this PC. */
export const LOCAL_CHECKS: readonly CheckId[] = ["installed", "running", "version", "switch"];

export const CHECK_TITLES: Record<CheckId, string> = {
  installed: "InfoPanel installed",
  running: "InfoPanel running",
  version: "InfoPanel has the Data API",
  switch: "Data API turned on",
  reachable: "Data API answering",
  sensors: "Sensors found",
  live: "Readings are live",
  server: "Studio server and kiosk",
};

/** A check's title for the backend; null while it isn't known yet. */
export function checkTitle(id: CheckId, backend: Backend | null): string {
  if (!LOCAL_CHECKS.includes(id) || backend === "infopanel") return CHECK_TITLES[id];
  if (id === "switch") return CHECK_TITLES.switch;
  const app = backend ? BACKENDS[backend].label : "Data source";
  return id === "installed" ? `${app} installed` : id === "running" ? `${app} running` : backend ? `${app} has the Data API` : "Has the Data API";
}

/** Which app the checks look at: found from what answers, or the one chosen. */
export type BackendChoice = "auto" | Backend;

export type Mode = "local" | "remote";
export type CheckStatus = "waiting" | "checking" | "ok" | "warn" | "fail" | "skip";

/** InfoPanel's default Data API address, and the one the copy uses for another PC. */
export const DEFAULT_ADDRESS = BACKENDS.infopanel.url;
export const EXAMPLE_REMOTE = "http://192.168.1.40:3921";
const exampleRemote = (b: Backend) => `http://192.168.1.40:${BACKENDS[b].port}`;


/** A profile in InfoPanel's data folder (`infopanel_local`). */
export interface ProfileFile {
  guid: string;
  name: string;
  file: string;
  bytes: number;
  /** ms since the epoch; 0 when unknown. */
  modified: number;
}

/** What the desktop app reads of InfoPanel on this PC (`infopanel_local`). */
export interface LocalInfo {
  dataDir: string;
  settings: boolean;
  /** The Data API switch in settings.xml; null when settings.xml has none. */
  dataApi: { enabled: boolean; address: string; port: number } | null;
  profiles: ProfileFile[];
  process: { pid: number; exe: string | null } | null;
  /** The exe (or shortcut) Start launches; null when Studio can't find one. */
  exe: string | null;
  version: string | null;
  /** A setup session the shell opened: Studio may start and restart InfoPanel (else the steps say how). */
  setup: boolean;
}

/** What the desktop app reads of Rust Panel on this PC (`rust_panel_local`): config.toml's `[api]` and the process. */
export interface RustPanelInfo {
  configPath: string;
  /** config.toml is there. */
  config: boolean;
  /** Its `[api]` table; a key that isn't set is null (Rust Panel's default). Null when there is no `[api]` table. */
  api: { enabled: boolean | null; address: string | null; port: number | null } | null;
  process: { pid: number; exe: string | null } | null;
}

/** Rust Panel's `[api]` with its defaults filled in (a missing `enabled` is on). */
export function rustApi(info: RustPanelInfo): { enabled: boolean; address: string; port: number } {
  return { enabled: info.api?.enabled ?? true, address: info.api?.address || "127.0.0.1", port: info.api?.port ?? BACKENDS["rust-panel"].port };
}

/** Which backend the checks looked at, and how Studio knows. */
export interface SourceInfo {
  backend: Backend;
  /** chosen: picked in the setup; answered: its Data API said so; address: the port is its default; guessed: from what's on this PC. */
  how: "chosen" | "answered" | "address" | "guessed";
  /** What answered, at the address set or a default; null when nothing did. */
  detected: Detected | null;
}

/** Studio can start InfoPanel itself: it found the exe, and the shell opened a setup session. */
const canStart = (local: LocalInfo): boolean => local.exe !== null && local.setup;

/** A Data API's `/api/sources`, with the counts of hardware readings the plugins don't list. */
export interface SourcesAnswer extends ApiSources {
  hardware?: Record<string, number>;
}

export type SourcesProbe = { ok: true; ms: number; sources: SourcesAnswer } | { ok: false; timedOut: boolean };

/** Studio's own server, as the status bar knows it. */
export interface ServerInfo {
  state: "running" | "starting" | "stopped" | "failed" | "port_in_use";
  port: number;
  /** The kiosk on this PC, and on the network when the server listens there. */
  local: string;
  network: string | null;
  /** Who holds the port, when the server couldn't take it. */
  owner?: string | null;
}

export interface Probes {
  /** InfoPanel on this PC; null where Studio can't look (a browser). */
  local: () => Promise<LocalInfo | null>;
  /** Rust Panel on this PC; null where Studio can't look (a browser). */
  rustPanel: () => Promise<RustPanelInfo | null>;
  /** What answers at an address (`GET /api`). */
  identify: (base: string, signal: AbortSignal) => Promise<IdentityProbe>;
  sources: (base: string, signal: AbortSignal) => Promise<SourcesProbe>;
  sensors: (base: string, signal: AbortSignal) => Promise<SensorMap | null>;
  /** The program listening on a port, by name. */
  portOwner: (port: number) => Promise<string | null>;
  server: (signal: AbortSignal) => Promise<ServerInfo>;
  /** Waits; rejects when the signal aborts. */
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** A fix the setup can carry out, or a page it opens. */
export type ActionKind = "start" | "restart" | "show" | "address" | "default";
export interface CheckAction {
  kind: ActionKind;
  label: string;
  /** The address `address` sets. */
  address?: string;
}

export interface Chip {
  name: string;
  /** Which icon it gets (SPEC §6): hwinfo, system, network, media, or a plugin's. */
  icon: "hwinfo" | "system" | "network" | "media" | "plugin";
  count: number;
}

export interface SensorSummary {
  count: number;
  sources: { name: string; count: number }[];
  /** HWiNFO's readings, and LibreHardwareMonitor's; null when the Data API doesn't say. */
  hwinfo: number | null;
  libre: number | null;
}

export interface CheckResult {
  status: CheckStatus;
  result: string;
  why?: string;
  steps?: string[];
  tip?: string;
  details?: [string, string][];
  actions?: CheckAction[];
  /** The Help article or heading the row links to. */
  help?: { label: string; article: string; heading?: string };
  chips?: Chip[];
  sample?: string;
  /** What other steps read: InfoPanel on this PC, the sensors found, the server. */
  local?: LocalInfo | null;
  /** Which backend the run looked at (on check 1, and on check 5 with what answered there). */
  source?: SourceInfo;
  /** What answered at the address set (check 5). */
  identity?: Identity;
  summary?: SensorSummary;
  server?: ServerInfo;
  /** The live check's last snapshot: what the Start step's top picks are drawn and matched with. */
  sensors?: SensorMap;
}

export type Results = Partial<Record<CheckId, CheckResult>>;

export interface RunInput {
  mode: Mode;
  address: string;
  /** Which app to check; "auto" (the default) finds it. */
  backend?: BackendChoice;
  /** The templates read hardware sensors (from HWiNFO or LibreHardwareMonitor): none of them is a warning. */
  hardwareNeeded: boolean;
}

/** Timeouts (SPEC §4): the Data API's answer, and the local probes (probe.rs `PROBE_TIMEOUT`). */
export const REACH_TIMEOUT_MS = 5000;
export const LOCAL_TIMEOUT_MS = 1500;
/** From this long on, the Data API check says it's still trying. */
export const STILL_TRYING_MS = 3000;

export const CHECKING: Record<CheckId, string> = {
  installed: "Looking for InfoPanel’s data folder…",
  running: "Looking for InfoPanel.exe…",
  version: "Reading InfoPanel’s settings…",
  switch: "Reading the Data API switch and address…",
  reachable: "Asking the Data API for its sources…",
  sensors: "Counting sensors per plugin…",
  live: "Watching readings for 3 s…",
  server: "Starting Studio’s server…",
};

const RUST_CHECKING: Partial<Record<CheckId, string>> = {
  installed: "Looking for Rust Panel’s config.toml…",
  running: "Looking for rust-panel.exe…",
  version: "Reading what Rust Panel’s Data API says…",
  switch: "Reading config.toml’s [api] switch and address…",
};
const ANY_CHECKING: Partial<Record<CheckId, string>> = {
  installed: "Looking for InfoPanel or Rust Panel…",
  running: "Looking for the data source’s app…",
  version: "Reading the data source’s settings…",
};

/** The checking line, with the address check 5 is asking and, after 3 s, that it's still trying. */
export function checkingLine(id: CheckId, address: string, elapsedMs: number, backend: Backend | null = "infopanel"): string {
  if (id !== "reachable") return (backend === "rust-panel" ? RUST_CHECKING[id] : backend === null ? ANY_CHECKING[id] : undefined) ?? CHECKING[id];
  const asking = `Asking ${address.trim() || "the address"} for its sources…`;
  return elapsedMs >= STILL_TRYING_MS ? `${asking} Still trying. You can keep typing or move on.` : asking;
}

function skipAfter(id: CheckId, backend: Backend): string | undefined {
  const app = BACKENDS[backend].label;
  const texts: Partial<Record<CheckId, string>> = {
    installed: `Skipped: ${app} isn’t installed`,
    running: `Skipped until ${app} is running`,
    version: `Skipped: this ${app} has no Data API`,
    switch: "Skipped: the Data API is off",
    reachable: "Skipped: the Data API isn’t answering",
  };
  return texts[id];
}
export const SKIP_REMOTE = "Skipped: the data source runs on another PC. Studio can only look at apps on this PC.";
export const SKIP_BROWSER = "Skipped: Studio can only look at the data source’s app from its desktop app.";
export const SKIP_RUST_VERSION = "Skipped: Rust Panel always has the Data API";

const skip = (result: string): CheckResult => ({ status: "skip", result });

/** The backend a run looked at, from its results; null before check 1 has said. */
export const backendOf = (results: Results): Backend | null => results.installed?.source?.backend ?? results.reachable?.source?.backend ?? null;

/** Why a check doesn't run, from the results before it (SPEC §5); null when it runs. */
export function skipReason(id: CheckId, mode: Mode, results: Results): string | null {
  if (LOCAL_CHECKS.includes(id) && mode === "remote") return SKIP_REMOTE;
  const backend = backendOf(results) ?? "infopanel";
  const at = CHECK_IDS.indexOf(id);
  if (at <= CHECK_IDS.indexOf("reachable")) {
    const failed = CHECK_IDS.slice(0, at).find((k) => results[k]?.status === "fail");
    if (failed) return skipAfter(failed, backend) ?? null;
  }
  if (id === "sensors" || id === "live") {
    const reach = results.reachable?.status;
    if (reach !== "ok") return reach === "skip" ? "Skipped: needs the Data API to answer" : (skipAfter("reachable", backend) ?? null);
  }
  if (id === "live" && results.sensors?.status === "fail") return "Skipped: no sensors to watch";
  return null;
}

/**
 * Which backend to check: the one chosen; else the one whose Data API answered; else the one whose default port the
 * address uses; else Rust Panel when it, not InfoPanel, is on this PC; else InfoPanel.
 */
export function chooseBackend(choice: BackendChoice, detected: Detected | null, address: string, local: LocalInfo | null, rust: RustPanelInfo | null): SourceInfo {
  if (choice !== "auto") return { backend: choice, how: "chosen", detected };
  const answered = detected?.identity.backend;
  if (answered) return { backend: answered, how: "answered", detected };
  const port = hostPort(address)?.split(":").at(-1);
  const byPort = BACKEND_IDS.find((b) => String(BACKENDS[b].port) === port);
  if (byPort) return { backend: byPort, how: "address", detected };
  const rustHere = !!rust && (rust.process !== null || rust.config);
  const infopanelHere = !!local && (local.process !== null || local.settings);
  return { backend: rustHere && !infopanelHere ? "rust-panel" : "infopanel", how: "guessed", detected };
}

/** Where InfoPanel's settings say the Data API is, as this PC reaches it (all addresses: loopback). */
export function settingsAddress(api: { address: string; port: number }): string {
  const host = api.address === "0.0.0.0" || api.address === "" ? "127.0.0.1" : api.address;
  return `${host}:${api.port}`;
}

const SIDE_PROCESS = /^(infopanel|rust-panel)(\.exe)?$/i;

// ---- copy (SPEC §8) ----

export function installedResult(local: LocalInfo | null): CheckResult {
  if (local === null) return { ...skip(SKIP_BROWSER), local };
  if (!local.settings)
    return {
      status: "fail",
      result: "Not found on this PC",
      why: `Studio needs InfoPanel with the Data API installed on this PC. It looks for InfoPanel’s data folder, ${local.dataDir}, with its settings.xml, and it isn’t there.`,
      steps: [
        "Install a version of InfoPanel that has the Data API.",
        "Start **InfoPanel** once so it creates its data folder.",
        "Come back here and choose **Check again**.",
      ],
      tip: "InfoPanel runs on another PC? Choose **Another PC** above.",
      help: { label: "Installing InfoPanel", article: "sensors", heading: "installing-infopanel" },
      local,
    };
  const n = local.profiles.length;
  return {
    status: "ok",
    result: "Found · data folder and settings.xml",
    details: [
      ["Data folder", local.dataDir],
      ["Settings", "settings.xml"],
      ["Profiles", n === 0 ? "None yet" : `${n} found · you can import ${n === 1 ? "it" : "them"} in Start`],
    ],
    local,
  };
}

export function runningResult(local: LocalInfo): CheckResult {
  if (local.process)
    return { status: "ok", result: "Running", details: [["Process", `InfoPanel.exe · PID ${local.process.pid}`]], local };
  return {
    status: "fail",
    result: "Installed, but not running",
    why: "InfoPanel serves the readings, so it has to be running while you use Studio and your panels.",
    steps: [
      canStart(local) ? "Start InfoPanel. Studio can start it for you: Windows asks first, since InfoPanel runs as administrator." : "Start **InfoPanel** from the Start menu.",
      "In InfoPanel, open **Settings** and turn on **Run on startup**, so readings are there every time you sign in.",
    ],
    actions: canStart(local) ? [{ kind: "start", label: "Start InfoPanel" }] : undefined,
    local,
  };
}

export function versionResult(local: LocalInfo): CheckResult {
  if (local.dataApi) return { status: "ok", result: "Has the Data API", local };
  return {
    status: "fail",
    result: "This InfoPanel doesn’t have the Data API yet",
    why: "Studio needs InfoPanel with the Data API. This InfoPanel’s settings.xml has no switch for it.",
    steps: [
      "Install a version of InfoPanel that has the Data API, over this one. Your profiles and settings are kept.",
      "Start InfoPanel again, then choose **Check again**.",
    ],
    tip: "Already on a version with the Data API? Turn on **Enable Data API** in its **Settings** once: InfoPanel only writes the switch to settings.xml when a setting changes.",
    help: { label: "Updating InfoPanel", article: "sensors", heading: "updating-infopanel" },
    local,
  };
}

export function switchResult(local: LocalInfo, address: string): CheckResult {
  const api = local.dataApi;
  if (!api) return skip(skipAfter("version", "infopanel") ?? "");
  if (!api.enabled)
    return {
      status: "fail",
      result: "Off · InfoPanel ships with it off",
      steps: [
        "In InfoPanel, open **Settings**.",
        "Under **Data API**, turn on **Enable Data API**. InfoPanel starts it at once and saves the setting.",
        `Keep **Listen IP** \`${api.address}\` and **Listen Port** \`${api.port}\`, unless another app uses that port. InfoPanel lets you change them only while the switch is off.`,
        "Choose **Check again**.",
      ],
      actions: canStart(local) ? [{ kind: "show", label: "Open InfoPanel" }] : undefined,
      local,
    };
  const found = settingsAddress(api);
  const asked = hostPort(address);
  if (asked !== null && asked !== found) {
    const samePlace = asked.split(":")[0] === found.split(":")[0];
    return {
      status: "warn",
      result: samePlace ? `On, at port ${api.port} · Studio is set to ${asked.split(":")[1]}` : `On, at ${found} · Studio is set to ${asked}`,
      why: samePlace ? "InfoPanel’s settings use a different port from the one Studio is asking." : "InfoPanel’s settings use a different address from the one Studio is asking.",
      actions: [{ kind: "address", label: `Use ${found}`, address: `http://${found}` }],
      local,
    };
  }
  return {
    status: "ok",
    result: `On · ${found}`,
    details: [
      ["Read from", "settings.xml"],
      ["Address", api.address],
      ["Port", String(api.port)],
    ],
    local,
  };
}

// ---- Rust Panel's checks 1 to 4: config.toml and rust-panel.exe ----

const RUST_HELP = { label: "Using Rust Panel", article: "sensors", heading: "rust-panel" };

export function rustInstalledResult(info: RustPanelInfo | null): CheckResult {
  if (info === null) return skip(SKIP_BROWSER);
  const profiles: [string, string] = ["Profiles", "None: Rust Panel has no InfoPanel profiles to import"];
  if (info.config) return { status: "ok", result: "Found · config.toml", details: [["Config", info.configPath], profiles] };
  if (info.process) return { status: "ok", result: "Running with its defaults · no config.toml yet", details: [["Config", `${info.configPath} (not there yet)`], profiles] };
  return {
    status: "fail",
    result: "Not found on this PC",
    why: `Studio looks for Rust Panel’s config.toml, ${info.configPath}, or a running rust-panel.exe, and found neither.`,
    steps: ["Install Rust Panel and start it once.", "Come back here and choose **Check again**."],
    tip: "Using InfoPanel instead? Choose **InfoPanel** as the data source above.",
    help: RUST_HELP,
  };
}

export function rustRunningResult(info: RustPanelInfo): CheckResult {
  if (info.process) return { status: "ok", result: "Running", details: [["Process", `rust-panel.exe · PID ${info.process.pid}`]] };
  return {
    status: "fail",
    result: "Installed, but not running",
    why: "Rust Panel serves the readings, so it has to be running while you use Studio and your panels.",
    steps: ["Start **Rust Panel** from the Start menu. It runs in the tray.", "Choose **Check again**."],
  };
}

export function rustSwitchResult(info: RustPanelInfo, address: string): CheckResult {
  const api = rustApi(info);
  const file = info.config ? "config.toml" : "Rust Panel’s defaults (no config.toml)";
  if (!api.enabled)
    return {
      status: "fail",
      result: "Off · config.toml has `enabled = false`",
      steps: [
        `Open ${info.configPath}.`,
        "Under `[api]`, set `enabled = true`.",
        `Keep \`address = "${api.address}"\` and \`port = ${api.port}\`, unless another app uses that port.`,
        "Restart Rust Panel, then choose **Check again**.",
      ],
      help: RUST_HELP,
    };
  const found = settingsAddress(api);
  const asked = hostPort(address);
  if (asked !== null && asked !== found) {
    const samePlace = asked.split(":")[0] === found.split(":")[0];
    return {
      status: "warn",
      result: samePlace ? `On, at port ${api.port} · Studio is set to ${asked.split(":")[1]}` : `On, at ${found} · Studio is set to ${asked}`,
      why: samePlace ? "Rust Panel’s config.toml uses a different port from the one Studio is asking." : "Rust Panel’s config.toml uses a different address from the one Studio is asking.",
      actions: [{ kind: "address", label: `Use ${found}`, address: `http://${found}` }],
    };
  }
  return {
    status: "ok",
    result: `On · ${found}`,
    details: [
      ["Read from", file],
      ["Address", api.address],
      ["Port", String(api.port)],
    ],
  };
}

const REMOTE_STEPS = [
  "On that PC, check that InfoPanel is running and **Enable Data API** is on.",
  "In its **Settings**, under **Data API**, set **Listen IP** to that PC’s network address instead of `127.0.0.1`, so other PCs can connect. InfoPanel lets you change it only while **Enable Data API** is off.",
  "Allow InfoPanel through the firewall on that PC: **Windows Security** → **Firewall & network protection** → **Allow an app through firewall**, tick **InfoPanel** for **Private** networks.",
  "Use that address here, with port `3921` unless you changed it. On that PC, `ipconfig` shows the address as its IPv4 address.",
];

const RUST_REMOTE_STEPS = [
  "On that PC, check that Rust Panel is running and its config.toml has `enabled = true` under `[api]`.",
  "Under `[api]`, set `address` to that PC’s network address (or `\"0.0.0.0\"`) instead of `\"127.0.0.1\"`, so other PCs can connect, then restart Rust Panel.",
  "Allow **rust-panel.exe** through the firewall on that PC: **Windows Security** → **Firewall & network protection** → **Allow an app through firewall**, for **Private** networks.",
  "Use that address here, with port `39210` unless you changed it. On that PC, `ipconfig` shows the address as its IPv4 address.",
];

interface ReachInput {
  mode: Mode;
  address: string;
  probe: SourcesProbe | null;
  /** The backend the run looked at (InfoPanel when not given). */
  backend?: Backend;
  /** What answered `GET /api`, here or at a default. */
  detected?: Detected | null;
  /** Rust Panel on this PC, when it is the backend. */
  rust?: RustPanelInfo | null;
  local: LocalInfo | null;
  /** The program on the port, when the Data API doesn't answer though the switch is on. */
  owner?: string | null;
}

export function reachableResult({ mode, address, probe, local, owner, backend = "infopanel", detected = null, rust = null }: ReachInput): CheckResult {
  const app = BACKENDS[backend].label;
  const fallback = BACKENDS[backend].url;
  const useDefault: CheckAction = { kind: "default", label: "Use default", address: fallback };
  if (!address.trim())
    return mode === "remote"
      ? { status: "fail", result: `Enter the address of the PC that runs ${app}`, why: `Use http://, the PC’s IP address and the port, for example ${exampleRemote(backend)}.` }
      : { status: "fail", result: "Enter the Data API’s address", why: `Use http://host:port, for example ${fallback}.`, actions: [useDefault] };
  const where = hostPort(address);
  if (!where || !probe)
    return { status: "fail", result: "That isn’t an address Studio can use", why: `Use http://host:port, for example ${fallback}.`, actions: [useDefault] };
  const here = detected && hostPort(detected.base) === where ? detected.identity : undefined;
  if (probe.ok) {
    const plugins = probe.sources.plugins.length;
    const who = here ? identityLabel(here) : null;
    const answered = `${who ? `${who} answered` : "Answered"}${mode === "remote" ? ` from ${where}` : ""} in ${probe.ms} ms · ${plugins} ${plugins === 1 ? "plugin" : "plugins"}`;
    const details: [string, string][] = [["Address", address.trim()], ["Request", "`GET /api/sources` · 200"]];
    if (here) details.push(["Data source", here.version ? `${here.name} · ${here.version}` : here.name]);
    return { status: "ok", result: answered, details, identity: here };
  }
  if (mode === "remote")
    return {
      status: "fail",
      result: probe.timedOut ? `No answer from ${where} after 5 s` : `No answer from ${where}`,
      steps: backend === "rust-panel" ? RUST_REMOTE_STEPS : REMOTE_STEPS,
      help: { label: "Using a Data API on another PC", article: "sensors", heading: "a-data-api-on-another-pc" },
    };
  // Nothing at the address set, but a data source answers at its default.
  if (detected && hostPort(detected.base) !== where) {
    const label = identityLabel(detected.identity);
    const at = hostPort(detected.base) ?? detected.base;
    return {
      status: "fail",
      result: `No answer at ${where} · ${label} answers at ${at}`,
      why: `Studio asked ${where} and got no answer, then found ${label}’s Data API at ${at}.`,
      actions: [{ kind: "address", label: `Use ${at}`, address: detected.base }],
    };
  }
  if (backend === "rust-panel") {
    const api = rust ? rustApi(rust) : null;
    if (api && settingsAddress(api) !== where)
      return {
        status: "fail",
        result: `No answer at ${where}`,
        why: `Rust Panel’s config.toml says the Data API is at ${settingsAddress(api)}.`,
        actions: [{ kind: "address", label: `Use ${settingsAddress(api)}`, address: `http://${settingsAddress(api)}` }],
      };
    const other = api?.enabled && rust?.process && owner && !SIDE_PROCESS.test(owner) ? ` ${owner} is using port ${api.port}.` : "";
    return {
      status: "fail",
      result: probe.timedOut ? `No answer at ${where} after 5 s` : `No answer at ${where}`,
      why: `Studio asked the Data API for its sources and got no answer.${other}`,
      steps: [
        "Check that Rust Panel is running and that its config.toml has `enabled = true` under `[api]`.",
        "Changed config.toml? Restart Rust Panel so it reads it, then choose **Check again**.",
      ],
      help: RUST_HELP,
    };
  }
  const api = local?.dataApi;
  if (api && settingsAddress(api) !== where)
    return {
      status: "fail",
      result: `No answer at ${where}`,
      why: `InfoPanel’s settings say the Data API is at ${settingsAddress(api)}.`,
      actions: [{ kind: "address", label: `Use ${settingsAddress(api)}`, address: `http://${settingsAddress(api)}` }],
    };
  if (local && api?.enabled && local.process) {
    const port = api.port;
    const other = owner && !SIDE_PROCESS.test(owner) ? ` ${owner} is using port ${port}.` : "";
    return {
      status: "fail",
      result: "No answer, though the switch is on",
      why: `InfoPanel opens the Data API when it starts or when the switch is turned on. If it couldn’t open its port then, it doesn’t answer until it tries again.${other}`,
      steps: [
        canStart(local) ? "Restart InfoPanel. Studio can do it for you." : "Restart InfoPanel: in its tray icon’s menu choose **Exit**, then start it again.",
        `Still no answer? Another app may be using port \`${port}\`. In InfoPanel’s **Settings**, under **Data API**, turn **Enable Data API** off, pick another **Listen Port**, turn it on again, then choose **Check again**: Studio reads the new port.`,
      ],
      actions: canStart(local) ? [{ kind: "restart", label: "Restart InfoPanel" }] : undefined,
    };
  }
  return {
    status: "fail",
    result: probe.timedOut ? `No answer at ${where} after 5 s` : `No answer at ${where}`,
    why: "Studio asked the Data API for its sources and got no answer.",
    steps: ["Check that InfoPanel is running and that **Enable Data API** is on in its **Settings**.", "Choose **Check again**."],
  };
}

const HARDWARE_ICON: Record<string, Chip["icon"]> = { system: "system", network: "network", media: "media" };

/** The sensors a Data API offers: per plugin (sensor entries), and HWiNFO's and LibreHardwareMonitor's counts. */
export function summariseSources(sources: SourcesAnswer): SensorSummary {
  const list = sources.plugins.map((p) => ({ name: p.name, count: p.containers.reduce((sum, c) => sum + c.entries.filter((e) => e.type === "sensor").length, 0) }));
  const hwinfoDevices = sources.hwinfo?.reduce((sum, d) => sum + d.entries.length, 0);
  const hwinfo = typeof sources.hardware?.hwinfo === "number" ? sources.hardware.hwinfo : (hwinfoDevices ?? null);
  const libre = typeof sources.hardware?.libre === "number" ? sources.hardware.libre : null;
  const count = list.reduce((sum, p) => sum + p.count, 0) + (hwinfo ?? 0) + (libre ?? 0);
  return { count, sources: list, hwinfo, libre };
}

/** The plugin chips: HWiNFO and LibreHardwareMonitor first (HWiNFO at 0 when neither has readings), then the plugins with sensors. */
export function sensorChips(s: SensorSummary): Chip[] {
  const hardware: Chip[] = [];
  if ((s.hwinfo ?? 0) > 0 || (s.libre ?? 0) === 0) hardware.push({ name: "HWiNFO", icon: "hwinfo", count: s.hwinfo ?? 0 });
  if ((s.libre ?? 0) > 0) hardware.push({ name: "LibreHardwareMonitor", icon: "hwinfo", count: s.libre ?? 0 });
  const iconOf = (name: string): Chip["icon"] => HARDWARE_ICON[Object.keys(HARDWARE_ICON).find((k) => name.toLowerCase().includes(k)) ?? ""] ?? "plugin";
  const plugins = s.sources
    .filter((p) => p.count > 0)
    .sort((a, b) => b.count - a.count)
    .map((p) => ({ name: p.name, icon: iconOf(p.name), count: p.count }));
  return [...hardware, ...plugins];
}

/** How many readings came from how many sources ("1408 sensors from 16 sources"). */
export function sensorsLine(s: SensorSummary): string {
  const sources = s.sources.filter((p) => p.count > 0).length + ((s.hwinfo ?? 0) > 0 ? 1 : 0) + ((s.libre ?? 0) > 0 ? 1 : 0);
  return `${s.count} ${s.count === 1 ? "sensor" : "sensors"} from ${sources} ${sources === 1 ? "source" : "sources"}`;
}

/** HWiNFO's setup is the data source's to explain: the checks only say it has to run. */
const hwinfoLine = (backend: Backend) => {
  const app = BACKENDS[backend].label;
  return `HWiNFO must be running with ${app}. Follow ${app}’s own HWiNFO setup instructions.`;
};

export function sensorsResult(s: SensorSummary, hardwareNeeded: boolean, backend: Backend = "infopanel"): CheckResult {
  const chips = sensorChips(s);
  const app = BACKENDS[backend].label;
  const HWINFO_LINE = hwinfoLine(backend);
  if (s.count === 0)
    return {
      status: "fail",
      result: "The Data API answered, but has no sensors",
      chips,
      steps: [
        backend === "infopanel" ? "In InfoPanel, open **Plugins** and check that the plugins are enabled." : "In Rust Panel, check that its sensor sources are turned on.",
        HWINFO_LINE,
        `Restart ${app}, then choose **Check again**.`,
      ],
      summary: s,
    };
  if (hardwareNeeded && (s.hwinfo ?? 0) === 0 && (s.libre ?? 0) === 0)
    return {
      status: "warn",
      result: "HWiNFO: no sensors · the other plugins are fine",
      chips,
      why: "Temperatures, fans, clocks and power come from HWiNFO. Templates that use them show placeholders for those readings.",
      steps: [HWINFO_LINE, "Choose **Check again**."],
      summary: s,
    };
  return { status: "ok", result: sensorsLine(s), chips, summary: s };
}

// ---- liveness ----

const VOLATILE = /load|usage|util|temp|power|clock|fan|rpm|speed|rate|fps|current|volt/i;
/** How many readings the live check watches. */
export const SAMPLED = 40;

const numeric = (map: SensorMap, key: string): number | null => {
  const v = map[key]?.value;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};

/** The readings the live check watches: numeric ones, the kinds that move first, up to 40. */
export function sampledKeys(first: SensorMap): string[] {
  const keys = Object.keys(first).filter((k) => numeric(first, k) !== null).sort();
  return [...keys.filter((k) => VOLATILE.test(k)), ...keys.filter((k) => !VOLATILE.test(k))].slice(0, SAMPLED);
}

const isCpuLoad = (key: string, map: SensorMap) => /cpu/i.test(key) && /load|usage|util/i.test(key) && (map[key]?.unit ?? "").trim() === "%";

/** How many of the watched readings changed across the samples, and a CPU load reading's values to show. */
export function liveness(samples: readonly SensorMap[]): { changed: number; total: number; sample: string } {
  if (samples.length === 0) return { changed: 0, total: 0, sample: "" };
  const keys = sampledKeys(samples[0]);
  const moved = (key: string) => samples.some((s) => numeric(s, key) !== numeric(samples[0], key));
  const changed = keys.filter(moved).length;
  const cpu = Object.keys(samples[0]).filter((k) => isCpuLoad(k, samples[0]) && numeric(samples[0], k) !== null);
  const shown = cpu.find(moved) ?? cpu[0];
  const sample = shown ? `CPU load ${samples.slice(0, 3).map((s) => `${Math.round(numeric(s, shown) ?? 0)} %`).join(" → ")}` : "";
  return { changed, total: keys.length, sample };
}

export function liveResult(samples: readonly SensorMap[], backend: Backend = "infopanel"): CheckResult {
  const { changed, total, sample } = liveness(samples);
  const HWINFO_LINE = hwinfoLine(backend);
  if (changed > 0) return { status: "ok", result: `${changed} of ${total} sampled readings changed in 3 s`, sample: sample || undefined };
  return {
    status: "warn",
    result: total === 0 ? "No readings came back in 5 s" : "Frozen · no reading changed in 5 s",
    sample: sample || undefined,
    why: "The Data API answers, but with the same values each time. Usually HWiNFO has stopped updating.",
    steps: [
      HWINFO_LINE,
      `If that doesn’t help, restart ${BACKENDS[backend].label}, then choose **Check again**.`,
    ],
  };
}

export function serverResult(server: ServerInfo): CheckResult {
  if (server.state === "running")
    return {
      status: "ok",
      result: server.network ? `Serving on port ${server.port} · reachable on your network` : `Serving on port ${server.port} · on this PC only`,
      details: [
        ["Local", server.local],
        ["Network", server.network ?? "Off: Settings → Server → Who can connect → Local network"],
      ],
      server,
    };
  if (server.state === "port_in_use")
    return {
      status: "fail",
      result: `Port ${server.port} is in use by ${server.owner ?? "another app"}`,
      steps: [`Close ${server.owner ?? "that app"}, or change Studio’s port in **Settings** → **Server**.`, "Choose **Check again**."],
      server,
    };
  if (server.state === "starting") return { status: "warn", result: "Studio’s server is still starting", server };
  return {
    status: "fail",
    result: "Studio’s server isn’t running",
    steps: ["Open **Settings** → **Server** and choose **Start server**.", "Choose **Check again**."],
    server,
  };
}

// ---- the run ----

export interface CheckEvent {
  id: CheckId;
  result: CheckResult;
}

/** A promise that gives up after `ms` with `fallback`. */
function within<T>(promise: Promise<T>, ms: number, fallback: T, sleep: Probes["sleep"], signal: AbortSignal): Promise<T> {
  const late = () => fallback;
  return Promise.race([promise.catch(late), sleep(ms, signal).then(late, late)]);
}

/**
 * Runs the checks from `from` to the end, one after another, yielding each as it starts (`checking`) and with its
 * result. `prior` holds the results before `from`, which the skip rules read. Stops quietly when `signal` aborts.
 */
export async function* runChecks(input: RunInput, probes: Probes, from: CheckId, prior: Results, signal: AbortSignal): AsyncGenerator<CheckEvent> {
  const results: Results = {};
  const choice = input.backend ?? "auto";
  // Checks 1 to 4 and check 5's copy read the app on this PC: read once per run.
  let local: LocalInfo | null | undefined;
  const readLocal = async () => {
    if (local === undefined) local = await within(probes.local(), LOCAL_TIMEOUT_MS, null, probes.sleep, signal);
    return local;
  };
  let rust: RustPanelInfo | null | undefined;
  const readRust = async () => {
    if (rust === undefined) rust = await within(probes.rustPanel(), LOCAL_TIMEOUT_MS, null, probes.sleep, signal);
    return rust;
  };
  // Which app answers, and so which app checks 1 to 4 read: found once per run. Another PC: only its address is asked,
  // and nothing on this PC says which app it is.
  let source: SourceInfo | undefined;
  const readSource = async (): Promise<SourceInfo> => {
    if (source) return source;
    // Another PC: no defaults to try, and check 5 asks its address what it is once it answers.
    if (input.mode === "remote") return (source = chooseBackend(choice, null, input.address, null, null));
    const detected = await detect(input.address, (b) => probes.identify(b, signal));
    source = chooseBackend(choice, detected, input.address, await readLocal(), await readRust());
    return source;
  };
  const base = normalizeApiBase(input.address.trim());
  // A run from a later check (an edited address) starts again from check 1 when a different app answers now.
  let start = from;
  if (from !== "installed" && input.mode === "local") {
    const now = await readSource().catch(() => undefined);
    if (signal.aborted) return;
    const before = prior.installed?.source?.backend;
    if (now && before && now.backend !== before) start = "installed";
  }
  for (const id of CHECK_IDS.slice(0, CHECK_IDS.indexOf(start))) results[id] = prior[id];
  for (const id of CHECK_IDS.slice(CHECK_IDS.indexOf(start))) {
    if (signal.aborted) return;
    const reason = skipReason(id, input.mode, results);
    if (reason) {
      results[id] = skip(reason);
      yield { id, result: results[id] };
      continue;
    }
    yield { id, result: { status: "checking", result: checkingLine(id, input.address, 0, backendOf(results) ?? (choice === "auto" ? null : choice)) } };
    let result: CheckResult;
    try {
      result = await run(id);
    } catch (err) {
      if (signal.aborted) return;
      result = { status: "fail", result: "Studio couldn’t run this check", why: err instanceof Error ? err.message : String(err) };
    }
    if (signal.aborted) return;
    results[id] = result;
    yield { id, result };
  }

  async function run(id: CheckId): Promise<CheckResult> {
    switch (id) {
      case "installed": {
        const src = await readSource();
        // InfoPanel's reading rides along either way: the Finish step's switches read its setup session.
        const found = await readLocal();
        if (src.backend === "rust-panel") return { ...rustInstalledResult(await readRust()), local: found, source: src };
        return { ...installedResult(found), source: src };
      }
      case "running":
      case "version":
      case "switch": {
        const src = await readSource();
        if (src.backend === "rust-panel") {
          if (id === "version") return skip(SKIP_RUST_VERSION);
          const info = await readRust();
          if (info === null) return skip(SKIP_BROWSER);
          return id === "running" ? rustRunningResult(info) : rustSwitchResult(info, input.address);
        }
        const found = await readLocal();
        if (found === null) return skip(SKIP_BROWSER);
        return id === "running" ? runningResult(found) : id === "version" ? versionResult(found) : switchResult(found, input.address);
      }
      case "reachable": {
        const src = await readSource();
        const rustPanel = src.backend === "rust-panel";
        const found = input.mode === "local" && !rustPanel ? await readLocal() : null;
        const info = input.mode === "local" && rustPanel ? await readRust() : null;
        const probe = base ? await probes.sources(base, signal) : null;
        // What answered here: from the run's detection, else asked now (the sources answered, so /api will).
        let detected = src.detected;
        if (probe?.ok && base && (!detected || hostPort(detected.base) !== hostPort(base))) {
          const asked = await probes.identify(base, signal);
          if (asked.ok) detected = { base, identity: asked.identity, ms: asked.ms };
        }
        const api = rustPanel ? (info ? rustApi(info) : null) : found?.dataApi;
        const running = rustPanel ? info?.process : found?.process;
        const owner =
          probe && !probe.ok && input.mode === "local" && api?.enabled && running ? await within(probes.portOwner(api.port), LOCAL_TIMEOUT_MS, null, probes.sleep, signal) : null;
        const result = reachableResult({ mode: input.mode, address: input.address, probe, local: found, owner, backend: src.backend, detected, rust: info });
        return { ...(probe?.ok ? { ...result, summary: summariseSources(probe.sources) } : result), source: src };
      }
      case "sensors": {
        const summary = results.reachable?.summary;
        return summary ? sensorsResult(summary, input.hardwareNeeded, backendOf(results) ?? "infopanel") : skip(skipAfter("reachable", backendOf(results) ?? "infopanel") ?? "");
      }
      case "live": {
        const samples: SensorMap[] = [];
        const take = async () => {
          const s = base ? await probes.sensors(base, signal) : null;
          if (s) samples.push(s);
        };
        await take();
        for (let i = 0; i < 2; i++) {
          await probes.sleep(1500, signal);
          await take();
        }
        // Nothing moved in 3 s: one more look at 5 s before calling it frozen.
        if (liveness(samples).changed === 0) {
          await probes.sleep(2000, signal);
          await take();
        }
        return { ...liveResult(samples, backendOf(results) ?? "infopanel"), sensors: samples.at(-1) };
      }
      case "server":
        return serverResult(await probes.server(signal));
    }
  }
}

/** The checks' tallies for the progress label, the rail and the footer. */
export function tally(results: Results): { done: number; running: boolean; fails: number; warns: number; api: boolean } {
  const statuses = CHECK_IDS.map((id) => results[id]?.status ?? "waiting");
  const settled = statuses.filter((s) => s !== "waiting" && s !== "checking");
  return {
    done: settled.length,
    running: settled.length < CHECK_IDS.length,
    fails: statuses.filter((s) => s === "fail").length,
    warns: statuses.filter((s) => s === "warn").length,
    api: results.reachable?.status === "ok",
  };
}

/** The progress label beside Check again (SPEC §6). */
export function progressLabel(results: Results): string {
  const t = tally(results);
  if (t.running) return `Checking ${Math.min(t.done + 1, CHECK_IDS.length)} of ${CHECK_IDS.length}…`;
  if (t.fails > 0) return `${t.fails} failed · carry on without live data, or fix and check again`;
  if (t.warns > 0) return `${t.warns} ${t.warns === 1 ? "warning" : "warnings"}`;
  return "All checks passed";
}

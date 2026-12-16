// The installed and unpacked packages, as the server lists them (`GET /api/packages`, ips-server's packages.rs), and a widget
// package's sources. The server has checked each package with ips-package and worked out its trust on this very read; nothing
// here decides either.
//
// An unpacked folder is the author's edit-and-look loop: while a placement of one is on screen the list is read again every
// `UNPACKED_POLL_MS`, and a package whose signed manifest changed reloads in place (host.ts `load`).

/** A package as the list gives it: checked (with its trust), or refused (with its problems). */
export interface PackageInfo {
  id: string;
  kind?: "widget" | "theme";
  title?: string;
  version?: string;
  origin: "import" | "unpacked";
  manifestSha256?: string;
  grants?: string[];
  trust?: { state: "verified" | "checked" | "signed" | "unverified" | "modified" | "revoked"; signer: string | null; reason: string | null };
  // biome-ignore lint/suspicious/noExplicitAny: the manifest as written, read through `widgetManifest`
  manifest?: any;
  problems?: string[];
  /** Every file's path in the package (packages.rs `view`): what a reader may ask for without a 404. */
  files?: string[];
}

/** The parts of a widget manifest the app draws with (docs/package-format.md, widget.json). */
export interface WidgetManifest {
  title: string;
  category?: string;
  description?: string;
  size: { default: [number, number]; min: [number, number] };
  reads: string[];
  view: { script?: string; css?: string; recipe?: string };
  settings: PackageSetting[];
  /** The connection it asks for (its auth form and the connection form's texts), when it reads a user's server. */
  sources?: PackageSources;
  /** The routes the server polls on that connection, and the actions it may send. */
  data: { id: string; path: string; every: number }[];
  actions: { id: string; method: string; path: string }[];
  /** The route patterns its `source:` pictures may come from (the `images` permission). */
  images: string[];
  /** Its server-side JavaScript (connector.rs), when it has one: its commands are what `widget.command` names. */
  connector?: { entry: string; hosts?: string[]; commands?: string[] };
}

/** A manifest's `sources` (docs/package-format.md, Sources), read for the connection form. */
export interface PackageSources {
  min?: number;
  max?: number;
  auth?: unknown;
  address?: "path" | "origin";
  /** `snmp`: the connections are SNMP agents (`host[:port]`), with the `snmp-community` or `snmp-usm` auth. */
  protocol?: "http" | "snmp";
  types?: { id: string; label: string; auth?: unknown; setup?: SourceSetup }[];
  setup?: SourceSetup;
}

export interface SourceSetup {
  intro?: string;
  steps?: string[];
  link?: { label: string; url: string };
  address?: SetupField;
  username?: SetupField;
  credential?: SetupField;
  /** An SNMPv3 (`snmp-usm`) connection's privacy passphrase field. */
  privacy?: SetupField;
  name?: SetupField;
}
export interface SetupField {
  label?: string;
  placeholder?: string;
  hint?: string;
}

/** A manifest setting (docs/package-format.md, Settings; ips-package `manifest.rs` checks each field). */
export interface PackageSetting {
  id: string;
  label?: string;
  type?: "text" | "number" | "toggle" | "choice" | "multi" | "color" | "sensor";
  default?: string | number | boolean | string[];
  help?: string;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  step?: number;
  maxLength?: number;
  placeholder?: string;
  prefix?: string;
  role?: "place" | "host";
  /** A `choice` or `multi` whose options the widget offers itself (`widget.offer`). */
  dynamic?: boolean;
}

export const UNPACKED_POLL_MS = 2000;

/** A widget package's manifest, read defensively (the server checked it; this only types it). */
export function widgetManifest(info: PackageInfo): WidgetManifest | undefined {
  const m = info.manifest;
  if (info.kind !== "widget" || !m || typeof m !== "object") return undefined;
  const size = m.size && Array.isArray(m.size.default) && Array.isArray(m.size.min) ? m.size : { default: [3, 2], min: [1, 1] };
  return {
    title: String(m.title ?? info.id),
    category: typeof m.category === "string" ? m.category : undefined,
    description: typeof m.description === "string" ? m.description : undefined,
    size,
    reads: Array.isArray(m.reads) ? m.reads.filter((r: unknown): r is string => typeof r === "string") : [],
    view: m.view && typeof m.view === "object" ? m.view : {},
    settings: Array.isArray(m.settings) ? m.settings : [],
    ...(m.sources && typeof m.sources === "object" ? { sources: m.sources } : null),
    data: Array.isArray(m.data) ? m.data : [],
    actions: Array.isArray(m.actions) ? m.actions : [],
    images: Array.isArray(m.images) ? m.images.filter((x: unknown): x is string => typeof x === "string") : [],
    ...(m.connector && typeof m.connector === "object" ? { connector: m.connector } : null),
  };
}

export const packageBase = (id: string) => `/api/packages/${encodeURIComponent(id)}/`;

let listed: Promise<PackageInfo[]> | undefined;
let last: PackageInfo[] = [];
const listeners = new Set<() => void>();
let polling: ReturnType<typeof setInterval> | undefined;
let watchers = 0;

async function fetchList(): Promise<PackageInfo[]> {
  const res = await fetch("/api/packages", { cache: "no-store" });
  // no such route (a server without packages): there are none. Any other error says nothing about what is installed.
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`packages: HTTP ${res.status}`);
  const list = (await res.json()) as unknown;
  if (!Array.isArray(list)) throw new Error("packages: not a list");
  return list as PackageInfo[];
}

let unread = false;

/** The package list: read once, then again on `refreshPackages` (and every couple of seconds while an unpacked one is watched). */
export function packages(): Promise<PackageInfo[]> {
  listed ??= fetchList()
    .then((list) => {
      last = list;
      unread = false;
      return list;
    })
    .catch(() => {
      listed = undefined;
      unread = true;
      return last;
    });
  return listed;
}

/** Whether the last read failed: `packages` then gives the list from before it. */
export const packagesUnread = (): boolean => unread;

/** Reads the list again; listeners hear whether anything changed. */
export async function refreshPackages(): Promise<void> {
  listed = undefined;
  const before = JSON.stringify(last.map((p) => [p.id, p.manifestSha256, p.trust?.state, p.problems]));
  const list = await packages();
  if (JSON.stringify(list.map((p) => [p.id, p.manifestSha256, p.trust?.state, p.problems])) !== before) for (const l of listeners) l();
}

export function subscribePackages(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** While an unpacked package is on screen: read the list every `UNPACKED_POLL_MS`. Returns the stop. */
export function watchUnpacked(): () => void {
  watchers++;
  polling ??= setInterval(() => void refreshPackages(), UNPACKED_POLL_MS);
  return () => {
    watchers--;
    if (watchers === 0 && polling !== undefined) {
      clearInterval(polling);
      polling = undefined;
    }
  };
}

const sources = new Map<string, Promise<{ source: string; css?: string }>>();

/** A widget package's script and stylesheet at its current signed manifest (a changed manifest reads them again). */
export function widgetSources(info: PackageInfo, m: WidgetManifest): Promise<{ source: string; css?: string }> {
  const key = `${info.id}@${info.manifestSha256}`;
  let got = sources.get(key);
  if (!got) {
    const read = async (file: string) => {
      const res = await fetch(packageBase(info.id) + file.split("/").map(encodeURIComponent).join("/"), { cache: "no-store" });
      if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
      return res.text();
    };
    got = Promise.all([read(m.view.script ?? ""), m.view.css ? read(m.view.css) : Promise.resolve(undefined)]).then(([source, css]) => ({ source, css }));
    got.catch(() => sources.delete(key));
    sources.set(key, got);
  }
  return got;
}

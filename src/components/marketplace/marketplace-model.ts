// The Marketplace page's wording and sorting, apart from React: what a grant lets a package do, where a listing stands for this app,
// and the search and filters. The server decided every fact here (marketplace.rs); this only words and orders them.
import type { StatusTone } from "@/components/ui/status-chip";
import type { PackageInfo } from "@/widgets/scripted/packages";
import type { Listing, ListingVersion, WaitingCopy } from "./marketplace-api";

/** Whether a listing is of a kind this app installs. The server already skips the rest (Rust Panel plugins); this holds if one slips through. */
export const isKnownKind = (l: { kind: unknown }): boolean => l.kind === "widget" || l.kind === "theme";

/** What a grant (docs/package-format.md, Grants) lets a package do, in a sentence. */
export function grantText(grant: string): string {
  const [head, ...rest] = grant.split(":");
  const arg = rest.join(":");
  switch (head) {
    case "sensors":
      return arg ? `Read sensors starting with ${arg}` : "Read every sensor";
    case "permission":
      return PERMISSIONS[arg] ?? `Use ${arg}`;
    case "fast":
      return "Update more often than once a second";
    case "connection": {
      if (arg === "none") return "Fetch data from the web";
      if (arg === "snmp-community") return "Read SNMP devices with your v2c community";
      if (arg === "snmp-usm") return "Read SNMP devices with your SNMPv3 user";
      const file = /^file:(.+)@(https:\/\/[^@]+)$/.exec(arg);
      if (file) return `Read your sign-in in ${file[1]} and send it to ${file[2]} only`;
      if (arg.startsWith("headers:")) return `Fetch data with your credentials in the ${arg.slice(8).split(",").join(" and ")} headers`;
      return `Fetch data from the web with your ${arg.replace(/^(header|query|login):/, "$1 ")} credentials`;
    }
    case "stream":
      return `Play the live stream at ${arg} on a connection`;
    case "media":
      return `Play files from ${arg}`;
    case "action":
      return `Send ${arg} to a connection`;
    case "host":
      return `Reach ${arg} from the app's server`;
    case "connector":
      return "Run its own code on the app's server";
    case "snmp":
      return `Read the SNMP subtree ${arg} from a device`;
    case "image":
      return `Show images from ${arg}`;
    default:
      return grant;
  }
}

const PERMISSIONS: Record<string, string> = {
  storage: "Keep a little data of its own",
  fonts: "Use its own fonts",
  script: "Run a script on the page",
  clipboard: "Copy to the clipboard",
  images: "Show pictures from a connection or its hosts",
  stream: "Play live video from a connection",
  media: "Play video and audio files from a connection or its hosts",
  snmp: "Read SNMP devices on your network (never change them)",
};

/** Grants that reach past this computer or run code on the server: shown with a warning. */
export const isWideGrant = (grant: string): boolean => /^(connection|host|connector|action|stream|media|snmp):/.test(grant) || grant === "connector";

/** Where a listing stands for this app, as one word the page acts on. */
export type ListingState =
  | "available" // installable now
  | "installed" // the newest version this app runs is installed
  | "update" // a newer version installs without asking
  | "approve" // a newer version asks for more: the user approves it
  | "pulled" // Themely pulled the installed version: it is off
  | "local" // a local folder with this id shadows it (a developer's copy)
  | "unreadable" // the installed copy can't be read right now
  | "too_old" // no version runs on this app
  | "gone"; // every version is pulled, and nothing of it is installed

export function listingState(l: Listing): ListingState {
  if (l.origin === "unpacked") return "local";
  if (l.unreadable) return "unreadable";
  if (l.installed && (l.state === "revoked" || l.pulled.some((p) => p.version === l.installed))) return "pulled";
  if (l.installed && l.update) return l.newGrants.length ? "approve" : "update";
  if (l.installed) return "installed";
  if (!l.versions.length) return "gone";
  return l.offered ? "available" : "too_old";
}

export const STATE_LABEL: Record<ListingState, string> = {
  available: "Not installed",
  installed: "Installed",
  update: "Update ready",
  approve: "Update asks for more",
  pulled: "Pulled by Themely",
  local: "Local copy",
  unreadable: "Can't be read",
  too_old: "Needs a newer app",
  gone: "Withdrawn",
};

/** The version a listing offers, and its details. */
export const offeredVersion = (l: Listing): ListingVersion | undefined => l.versions.find((v) => v.version === l.offered);

export const reviewText = (level: string): string =>
  level === "reviewed" ? "Reviewed by Themely" : level === "automated" ? "Checked automatically" : level;

export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function priceText(price: number | null | undefined, isFree: boolean | null | undefined): string | undefined {
  if (isFree || price === 0) return "Free";
  if (typeof price === "number" && price > 0) return `$${price.toFixed(2)}`;
  return undefined;
}

export type ShowFilter = "all" | "installed" | "updates";
export type KindFilter = "all" | "widget" | "theme";

const HAS_UPDATE: ReadonlySet<ListingState> = new Set(["update", "approve"]);
const IS_INSTALLED: ReadonlySet<ListingState> = new Set(["installed", "update", "approve", "pulled", "local", "unreadable"]);

/** How the list is ordered. `recommended`: what needs you first (updates, pulled), then the most downloaded, then by name. */
export type SortBy = "recommended" | "downloads" | "rating" | "newest" | "name";

export const SORT_LABEL: Record<SortBy, string> = {
  recommended: "Recommended",
  downloads: "Most downloaded",
  rating: "Top rated",
  newest: "Newest",
  name: "Name",
};

const downloads = (l: Listing) => l.stats?.downloads ?? -1;
/** A rating that counts for little until a few people gave it (a mean pulled toward 3 by 3 phantom votes); -1 for none. */
export function ratingScore(l: Listing): number {
  const r = l.stats?.rating;
  if (!r?.count || r.average === null || r.average === undefined) return -1;
  return (r.average * r.count + 3 * 3) / (r.count + 3);
}
const released = (l: Listing) => {
  const t = l.stats?.releasedAt ? Date.parse(l.stats.releasedAt) : Number.NaN;
  return Number.isNaN(t) ? -1 : t;
};

function compare(by: SortBy): (a: Listing, b: Listing) => number {
  const name = (a: Listing, b: Listing) => a.title.localeCompare(b.title);
  const needs = (l: Listing) => (HAS_UPDATE.has(listingState(l)) ? 0 : listingState(l) === "pulled" ? 1 : 2);
  switch (by) {
    case "downloads":
      return (a, b) => downloads(b) - downloads(a) || name(a, b);
    case "rating":
      return (a, b) => ratingScore(b) - ratingScore(a) || downloads(b) - downloads(a) || name(a, b);
    case "newest":
      return (a, b) => released(b) - released(a) || name(a, b);
    case "name":
      return name;
    default:
      return (a, b) => needs(a) - needs(b) || downloads(b) - downloads(a) || name(a, b);
  }
}

/** The listings to show: matching the search (title, id, author, description), the kind and the show filter, in `sort`'s order. */
export function filterListings(list: readonly Listing[], opts: { query: string; kind: KindFilter; show: ShowFilter; sort?: SortBy }): Listing[] {
  const q = opts.query.trim().toLowerCase();
  return list
    .filter((l) => isKnownKind(l) && (opts.kind === "all" || l.kind === opts.kind))
    .filter((l) => {
      const s = listingState(l);
      if (opts.show === "installed") return IS_INSTALLED.has(s);
      if (opts.show === "updates") return HAS_UPDATE.has(s);
      return s !== "gone";
    })
    .filter((l) => !q || `${l.title} ${l.id} ${l.author.login} ${l.stats?.shortDescription ?? ""}`.toLowerCase().includes(q))
    .sort(compare(opts.sort ?? "recommended"));
}

/** The most downloaded listings (at most `n`, each downloaded at least `min` times): the Popular row and its badge. */
export function popularIds(list: readonly Listing[], n = 4, min = 1): Set<string> {
  return new Set(
    list
      .filter((l) => l.versions.length && downloads(l) >= min)
      .sort(compare("downloads"))
      .slice(0, n)
      .map((l) => l.id),
  );
}

/** "1.2k", for downloads on a card. */
export function countText(n: number | null | undefined): string | undefined {
  if (typeof n !== "number" || n < 0) return undefined;
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, "")}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

export const updateCount = (list: readonly Listing[]): number => list.filter((l) => HAS_UPDATE.has(listingState(l))).length;

/** "3 minutes ago", for the last update check. */
export function agoText(at: string | undefined, now = Date.now()): string | undefined {
  const t = at ? Date.parse(at) : Number.NaN;
  if (Number.isNaN(t)) return undefined;
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.round(h / 24);
  return `${d} days ago`;
}

const TRUST: Record<string, { label: string; tone: StatusTone }> = {
  verified: { label: "Verified", tone: "ok" },
  checked: { label: "Checked", tone: "ok" },
  signed: { label: "Signed by a publisher you trust", tone: "ok" },
  unverified: { label: "Unsigned", tone: "neutral" },
  modified: { label: "Changed since signed", tone: "danger" },
  revoked: { label: "Revoked", tone: "danger" },
};

const UNREADABLE = { label: "Can't be read right now", tone: "warn" } as const;

/** The trust line of a local package: an unsigned folder runs here (it is yours); a signed one that was edited does not. */
export function localTrust(p: PackageInfo): { label: string; tone: StatusTone; note?: string } {
  if (p.unreadable) return UNREADABLE;
  if (p.problems?.length) return { label: "Refused", tone: "danger" };
  const t = TRUST[p.trust?.state ?? "unverified"] ?? TRUST.unverified;
  if (p.trust?.state === "modified")
    return { ...t, note: "A file changed after package.minisig was written: sign it again (tools/packages/sign.mjs), or delete package.minisig while you work." };
  return { ...t, note: p.trust?.reason ?? undefined };
}

/** Where an installed package comes from and how far it is trusted, as one label (the Installed section's badge). */
export function originOf(p: PackageInfo): { label: string; tone: StatusTone } {
  if (p.unreadable) return UNREADABLE;
  if (p.problems?.length) return { label: "Refused", tone: "danger" };
  if (p.origin === "unpacked") return { label: "Local folder", tone: "neutral" };
  switch (p.trust?.state) {
    case "verified":
      return { label: "From Themely, reviewed", tone: "ok" };
    case "checked":
      return { label: "From Themely", tone: "ok" };
    case "signed":
      return { label: `Signed by ${p.trust.signer ?? "a publisher"}`, tone: "neutral" };
    case "modified":
      return { label: "Changed since signed", tone: "danger" };
    case "revoked":
      return { label: "Pulled", tone: "danger" };
    default:
      return { label: "Unsigned file", tone: "warn" };
  }
}

/** Whether a copy that waits can be put back: an install of its files would be taken. */
export const canPutBack = (c: WaitingCopy) => !!c.manifestSha256 && !c.problems.length && c.trust?.state !== "modified" && c.trust?.state !== "revoked";

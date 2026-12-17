// The studio's side of the Themely marketplace (sidegrid-server's marketplace.rs, docs/themely-contract.md): the catalog as the server
// verified it, installs and updates, the device sign-in for paid packages, and the local package folders a developer tests
// (`/api/packages/unpacked`). The server checks and decides everything; this module only asks and types the answers.
import { packagesUnread, pendingPackages, refreshPackages, type PackageInfo } from "@/widgets/scripted/packages";
import { isKnownKind } from "./marketplace-model";
import { listUserWidgets, removeWidget, type UserWidgetInfo } from "@/widgets/recipe/store";
import { reloadRecipes } from "@/widgets/recipe/use-recipes";

/** Every write to the package store and the marketplace carries this header (packages.rs `write_refusal`). */
const WRITE = { "Content-Type": "application/json", "X-Dashboard-Package": "1" } as const;

export type ReviewLevel = "reviewed" | "automated" | string;

export interface ListingVersion {
  version: string;
  minAppVersion: string | null;
  reviewLevel: ReviewLevel;
  grants: string[];
  size: number;
}

/** One package in Themely's catalog, with what this app has of it. */
export interface Listing {
  id: string;
  kind: "widget" | "theme";
  title: string;
  author: { login: string; verified: boolean };
  latest: string;
  /** The newest version this app can run, if any. */
  offered: string | null;
  /** The installed version (installed, not a local folder), if any. */
  installed: string | null;
  /** Where the app's copy comes from: `import` (installed) or `unpacked` (a local folder shadows it). */
  origin: "import" | "unpacked" | null;
  /** The installed copy's trust (`revoked` once Themely pulled it). */
  state: string | null;
  /** That copy's signed manifest, when it passes its checks: with `origin`, the copy a removal means. */
  manifestSha256?: string | null;
  /** The installed copy can't be read right now: it is neither gone nor refused. */
  unreadable?: boolean;
  fromMarketplace: boolean;
  /** `verified`: installed from Themely and still those bytes. `held`: the same, with a test folder loaded in its place. `unverified`: a record the app can't tie to these bytes, so no automatic update. */
  ownership?: "verified" | "held" | "unverified" | "unreadable" | "none";
  update: boolean;
  /** What the offered update asks for that the installed version doesn't: it needs the user's approval. */
  newGrants: string[];
  versions: ListingVersion[];
  pulled: { version: string; reason: string }[];
  /** From Themely's display data (unsigned), kept an hour by the server; null until it has been fetched. */
  stats?: ListingStats | null;
}

export interface ListingStats {
  downloads: number | null;
  rating: { average: number | null; count: number | null } | null;
  price: number | null;
  isFree: boolean | null;
  shortDescription: string | null;
  releasedAt: string | null;
}

export interface UpdateResult {
  id: string;
  title: string;
  from: string;
  to: string;
  /** `current`: nothing newer. `skipped`: not checked, with `code` and `reason` (a test folder in its place, no longer listed, …). */
  status: "updated" | "available" | "needs_approval" | "failed" | "current" | "skipped";
  newGrants?: string[];
  error?: string;
  reason?: string;
  code?: string;
}

/** The totals of a check (`complete`: Themely's catalog was read and current, and nothing failed). */
export interface UpdateSummary {
  checked: number;
  current: number;
  available: number;
  needsApproval: number;
  updated: number;
  failed: number;
  skipped: number;
  complete: boolean;
}

export interface UpdateCheck {
  at: string;
  error?: string;
  results: UpdateResult[];
  /** Absent from an answer by an older server: then nothing can be said about what is current. */
  summary?: UpdateSummary;
}

export interface MarketplaceView {
  configured: boolean;
  appVersion?: string;
  /** False when the catalog has expired: it still pulls versions, but offers no installs. */
  current?: boolean;
  sequence?: number;
  expiresAt?: string;
  autoUpdate?: boolean;
  /** The last attempt, whatever it found. */
  lastCheck?: UpdateCheck | null;
  /** The last check that was complete: the catalog read, nothing failed. */
  lastGoodCheck?: { at: string; summary?: UpdateSummary } | null;
  signedIn?: boolean;
  /** Why there is no catalog now (the network, a signature that doesn't verify). */
  error?: string;
  /** The record of what came from Themely is damaged, so nothing installs or updates until the user starts a new one (`newRecord`). */
  recordDamaged?: boolean;
  packages: Listing[];
}

export interface Details {
  id: string;
  description: string | null;
  shortDescription: string | null;
  url: string | null;
  price: number | null;
  isFree: boolean | null;
  rating: { average: number | null; count: number | null } | null;
  downloads: number | null;
  author: { name: string | null; url: string | null };
  versions: { version: string | null; changelog: string | null; releasedAt: string | null }[];
}

export interface Account {
  configured: boolean;
  signedIn: boolean;
  expiresAt: string | null;
  pending: { userCode: string; verificationUri: string; verificationUriComplete: string | null; expiresAt: string; interval: number } | null;
}

/** A refusal as the server words it: `code` says what the studio can do about it (`sign_in`, `not_purchased`, …). */
export class MarketplaceError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
    /** Every problem a refused package has (a local folder's check), the first being `message`. */
    readonly problems: string[] = [message],
  ) {
    super(message);
  }
}

async function failure(res: Response): Promise<MarketplaceError> {
  const text = await res.text().catch(() => "");
  let message = text || `HTTP ${res.status}`;
  let code = "http";
  let problems: string[] | undefined;
  try {
    const body = JSON.parse(text) as { error?: unknown; code?: unknown; problems?: unknown };
    if (typeof body.error === "string" && body.error) message = body.error;
    if (typeof body.code === "string") code = body.code;
    if (Array.isArray(body.problems)) problems = body.problems.filter((p): p is string => typeof p === "string");
  } catch {
    // a plain-text refusal (a missing header, packages off)
  }
  return new MarketplaceError(message, code, res.status, problems?.length ? problems : [message]);
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { cache: "no-store", ...init });
  } catch {
    throw new MarketplaceError("The app's server can't be reached", "network", 0);
  }
  if (!res.ok) throw await failure(res);
  return (await res.json()) as T;
}

const post = <T>(path: string, body?: unknown) => call<T>(path, { method: "POST", headers: WRITE, body: JSON.stringify(body ?? {}) });

/** The installed packages and the Add panel's rows are read again after anything that changes the store. */
export async function storeChanged(): Promise<void> {
  reloadRecipes();
  await refreshPackages();
}

/** The catalog view, without a listing of a kind this app doesn't install. */
export async function marketplace(refresh = false): Promise<MarketplaceView> {
  const view = await call<MarketplaceView>(refresh ? "/api/marketplace?refresh=1" : "/api/marketplace");
  return Array.isArray(view.packages) ? { ...view, packages: view.packages.filter(isKnownKind) } : view;
}

export const details = (id: string) => call<Details>(`/api/marketplace/details?id=${encodeURIComponent(id)}`);

export async function install(id: string, version?: string): Promise<{ id: string; version: string }> {
  const done = await post<{ id: string; version: string }>("/api/marketplace/install", version ? { id, version } : { id });
  await storeChanged();
  return done;
}

export async function checkUpdates(apply?: boolean): Promise<UpdateCheck> {
  const done = await post<UpdateCheck>("/api/marketplace/updates", apply === undefined ? {} : { apply });
  if (Array.isArray(done.results) && done.results.some((r) => r.status === "updated")) await storeChanged();
  return done;
}

export const setAutoUpdate = (autoUpdate: boolean) => post<{ autoUpdate: boolean }>("/api/marketplace/settings", { autoUpdate });

/**
 * Starts a new record of what came from Themely in the place of a damaged one, which is kept. The server takes the pulled versions from
 * Themely's current catalog and from what the damaged one still names, and turns automatic updates off.
 */
export async function newRecord(): Promise<void> {
  const res = await fetch("/api/marketplace/record", { method: "POST", headers: WRITE }).catch(() => null);
  if (!res) throw new MarketplaceError("The app's server can't be reached", "network", 0);
  if (!res.ok) throw await failure(res);
}

export const account = () => call<Account>("/api/marketplace/account");
export const startSignIn = () => post<Account>("/api/marketplace/account/signin");
export const pollSignIn = () => post<Account>("/api/marketplace/account/poll");
export const signOut = () => call<Account>("/api/marketplace/account", { method: "DELETE", headers: WRITE });

/** The copy of a package a list showed: the server removes that one or none (packages.rs `means`). `pending`: one with only copies that wait. */
export interface ShownPackage {
  id: string;
  origin: PackageInfo["origin"] | "pending" | null;
  manifestSha256?: string | null;
}

/**
 * Removes an installed package, or forgets a local folder (the folder itself stays). Refused with `package_changed` when another copy is
 * under that id by now (another window's change): the list is read again either way.
 */
export async function removePackage({ id, origin, manifestSha256 }: ShownPackage): Promise<void> {
  const shown = new URLSearchParams({ origin: origin ?? "", manifestSha256: manifestSha256 ?? "none" });
  let res: Response;
  try {
    res = await fetch(`/api/packages/${encodeURIComponent(id)}?${shown}`, { method: "DELETE", headers: WRITE });
  } catch {
    throw new MarketplaceError("The app's server can't be reached", "network", 0);
  }
  const refused = res.ok || res.status === 404 ? null : await failure(res);
  await storeChanged();
  if (refused) throw refused;
}

/** A copy of a package that a change cut short left, kept until the user puts it back or removes it (`GET /api/packages/<id>/copies`). */
export interface WaitingCopy {
  /** Null for a copy that doesn't pass its checks. */
  manifestSha256: string | null;
  /** Every file of the copy: two can share a manifest and differ in who signed it. */
  copySha256: string | null;
  name: string | null;
  version: string | null;
  grants?: string[];
  trust: PackageInfo["trust"] | null;
  problems: string[];
  /** It can't be read right now, so nothing is known of it: it may be whole. */
  unreadable?: boolean;
  installedAt: string | null;
}

export interface WaitingPackage {
  id: string;
  /** Undefined when they couldn't be read now. */
  copies?: WaitingCopy[];
}

/** A stored widget (`/api/widgets`) with copies that wait, and the one in its place that isn't used, when there is one. */
export interface WaitingWidget {
  id: string;
  inPlace?: UserWidgetInfo;
}

/** The stored widgets with copies that wait, which only removing them or a new import settles; undefined when the list couldn't be read. */
export async function waitingWidgets(): Promise<WaitingWidget[] | undefined> {
  const { list, pending, unread } = await listUserWidgets();
  return unread ? undefined : pending.map((id) => ({ id, inPlace: list.find((w) => w.id === id) }));
}

/** Removes every copy kept of a stored widget. */
export async function removeWaitingWidget(id: string): Promise<void> {
  if (!(await removeWidget(id))) throw new Error("the app's server didn't take it");
  reloadRecipes();
}

/** The copies of each of `ids`, the packages the list names as waiting (`pendingPackages`). */
export const waitingPackages = (ids: readonly string[]): Promise<WaitingPackage[]> =>
  Promise.all(ids.map(async (id) => ({ id, copies: await call<WaitingCopy[]>(`/api/packages/${encodeURIComponent(id)}/copies`).catch(() => undefined) })));

/** The copies of a package that an install of it deletes. Not `sure`: what waits couldn't be read, so there may be some. */
export interface KeptCopies extends WaitingPackage {
  sure: boolean;
}

/** Asks the server now what an install of `id` would delete; undefined for nothing. */
export async function keptCopies(id: string): Promise<KeptCopies | undefined> {
  await refreshPackages();
  if (packagesUnread()) return { id, sure: false };
  if (!pendingPackages().includes(id)) return undefined;
  const [waiting] = await waitingPackages([id]);
  return { ...waiting, sure: true };
}

/** Puts a copy that waits back in its place, under an install's rules. The list is read again either way. */
export async function putBack(id: string, copy: WaitingCopy): Promise<void> {
  const which = new URLSearchParams({ manifestSha256: copy.manifestSha256 ?? "", copySha256: copy.copySha256 ?? "" });
  try {
    await post(`/api/packages/${encodeURIComponent(id)}/restore?${which}`);
  } finally {
    await storeChanged();
  }
}

/** Loads a package folder on this computer in place: checked now, and again on every read, so edits show without a reinstall. */
export async function loadUnpacked(path: string): Promise<PackageInfo> {
  let res: Response;
  try {
    res = await fetch("/api/packages/unpacked", { method: "POST", headers: WRITE, body: JSON.stringify({ path }) });
  } catch {
    throw new MarketplaceError("The app's server can't be reached", "network", 0);
  }
  if (!res.ok) throw await failure(res);
  const info = (await res.json()) as PackageInfo;
  await storeChanged();
  return info;
}

/** What the install sheet shows for a package file: the server's check of it, nothing installed (`POST /api/packages?check=1`). */
export interface FileCheck extends PackageInfo {
  checkOnly: true;
  /** What is installed under the same id now, if anything: an install replaces it. */
  installed: { origin: PackageInfo["origin"]; version: string; grants: string[] } | null;
}

/** A file's bytes as base64, in chunks (a package is at most a few megabytes). */
export function base64Of(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

async function postPackage<T>(path: string, zip: Uint8Array): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { method: "POST", headers: WRITE, body: JSON.stringify({ zip: base64Of(zip) }) });
  } catch {
    throw new MarketplaceError("The app's server can't be reached", "network", 0);
  }
  if (!res.ok) throw await failure(res);
  return (await res.json()) as T;
}

/** The server's check of a package ZIP, for the install sheet: nothing is written. */
export const checkFile = (zip: Uint8Array) => postPackage<FileCheck>("/api/packages?check=1", zip);

/** Installs a package ZIP (after the install sheet). */
export async function installFile(zip: Uint8Array): Promise<PackageInfo> {
  const done = await postPackage<PackageInfo>("/api/packages", zip);
  await storeChanged();
  return done;
}


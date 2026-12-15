#!/usr/bin/env node
// Release feed guard: the shared updater-beta feed (latest.json) must never move to an older version, and must
// never be replaced because it could not be read. The decision is a pure function of the evidence (`decideFeed`);
// tools/ci/feed-sync.mjs gathers the evidence and acts on it.
//   node tools/ci/feed-newer.mjs --version <X.Y.Z[-pre]> [--feed <current latest.json>]
// Offline helper: prints `write` or `skip` for a feed file on disk (a missing file is a first publish only when the
// path does not exist; unreadable or malformed content aborts with exit 1). Exit 0, 1 (abort) or 2 (usage).
// Node built-ins only.
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/** A version split into `{ core: [major, minor, patch], pre: string[] }`, or null when it is not semver. */
export function parseVersion(text) {
  const m = SEMVER.exec(String(text).trim());
  return m ? { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split(".") : [] } : null;
}

const numeric = (id) => /^\d+$/.test(id);

/** Semver precedence: -1, 0 or 1. A release outranks its prereleases; prerelease identifiers compare one by one. */
export function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) throw new Error(`not a semver version: ${x ? b : a}`);
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] < y.core[i] ? -1 : 1;
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    if (numeric(p) && numeric(q)) return Number(p) < Number(q) ? -1 : 1;
    if (numeric(p) !== numeric(q)) return numeric(p) ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

/**
 * A feed's version from the bytes of its `latest.json`: `{ ok: true, version }`, or `{ ok: false, error }` when the text is
 * not a JSON object with a semver string `version`. Nothing is guessed: a bad feed is an error, never "no feed".
 */
export function parseFeed(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { ok: false, error: `the feed is not valid JSON (${e.message})` };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return { ok: false, error: "the feed is not a JSON object" };
  if (typeof data.version !== "string" || !parseVersion(data.version)) return { ok: false, error: `the feed's version is not semver: ${JSON.stringify(data.version)}` };
  return { ok: true, version: data.version };
}

export const FEED_ASSET = "latest.json";

/**
 * What to do with the feed, from the evidence only.
 *   listing: `{ ok: true, assets: string[] }` (a successful listing of the updater-beta release)
 *          | `{ ok: false, missingRelease: boolean, error }`
 *   read:    `{ ok: true, text }` | `{ ok: false, error }` | undefined (not attempted)
 * Returns `{ action: "write" | "skip" | "abort", reason, feedVersion? }`. A write needs either a confirmed absence (no release,
 * or a successful listing without the asset) or a feed that was read, parsed and is not newer than `version`. Everything
 * else aborts: a read error is not absence.
 */
export function decideFeed({ version, listing, read }) {
  if (typeof version !== "string" || !parseVersion(version)) return { action: "abort", reason: `this release's version is not semver: ${JSON.stringify(version)}` };
  if (!listing) return { action: "abort", reason: "the updater-beta release was not looked up" };
  if (!listing.ok) {
    return listing.missingRelease
      ? { action: "write", reason: "first publish: the updater-beta release does not exist" }
      : { action: "abort", reason: `could not list the updater-beta release: ${listing.error}` };
  }
  if (!listing.assets.includes(FEED_ASSET)) return { action: "write", reason: `the updater-beta release has no ${FEED_ASSET} (confirmed by a successful listing)` };
  if (!read) return { action: "abort", reason: `${FEED_ASSET} is listed but was not read` };
  if (!read.ok) return { action: "abort", reason: `${FEED_ASSET} is listed but could not be read: ${read.error}` };
  const feed = parseFeed(read.text);
  if (!feed.ok) return { action: "abort", reason: feed.error };
  if (compareVersions(feed.version, version) > 0) return { action: "skip", reason: `the feed already holds ${feed.version}, newer than ${version}`, feedVersion: feed.version };
  return { action: "write", reason: `${version} is not older than the feed's ${feed.version}`, feedVersion: feed.version };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
  const version = arg("--version");
  if (!version || !parseVersion(version)) {
    console.error("usage: feed-newer.mjs --version <X.Y.Z[-pre]> [--feed <latest.json>]");
    process.exit(2);
  }
  const feedPath = arg("--feed");
  const exists = feedPath !== undefined && fs.existsSync(feedPath);
  let read;
  if (exists) {
    try {
      read = { ok: true, text: fs.readFileSync(feedPath, "utf8") };
    } catch (e) {
      read = { ok: false, error: e.message };
    }
  }
  const { action, reason } = decideFeed({ version, listing: { ok: true, assets: exists ? [FEED_ASSET] : [] }, read });
  console.error(`feed guard: ${reason}`);
  if (action === "abort") process.exit(1);
  console.log(action);
}

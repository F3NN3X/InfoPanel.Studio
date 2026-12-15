#!/usr/bin/env node
// Updates the shared updater-beta feed (latest.json) from the release workflow's `feed` job, and only when it is sure:
//   node tools/ci/feed-sync.mjs --version <X.Y.Z[-pre]> --file release/latest.json [--keep current/latest.json]
// 1. Lists the updater-beta release and, when latest.json is listed, reads it (each lookup retried a bounded number of
//    times). A missing release or a listing without the asset is the only "no feed"; a failed lookup is not.
// 2. decideFeed (feed-newer.mjs) answers write, skip or abort. Abort exits 1 and changes nothing.
// 3. Before it writes it keeps the feed it replaces at --keep (the workflow uploads that as an artifact), looks again
//    (the recheck, a newer feed may have landed since step 2), uploads with --clobber, then reads the feed back and
//    requires it to hold this version.
//
// Restore a bad feed by hand from the saved copy: gh release upload updater-beta <saved latest.json> --clobber
// (--clobber deletes the asset before it uploads, so a failure in between leaves no feed; the next job writes one again,
// because a successful listing without latest.json is a write).
// Node built-ins only. The `gh` binary is injected so tests run against a fake.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { retried } from "./gh.mjs";
import { decideFeed, FEED_ASSET, parseFeed, parseVersion, compareVersions } from "./feed-newer.mjs";

const RELEASE = "updater-beta";
const DELAYS = [2000, 5000];
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** `gh` as a function: `{ status, stdout, stderr }`, never throwing for a non-zero exit. */
export function realGh(args) {
  try {
    const stdout = execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000, maxBuffer: 1 << 24 });
    return { status: 0, stdout, stderr: "" };
  } catch (e) {
    return { status: typeof e.status === "number" ? e.status : 1, stdout: String(e.stdout ?? ""), stderr: String(e.stderr ?? e.message) };
  }
}

/**
 * Brings the feed to `version`, or leaves it alone. Returns `{ code, action, reason }`: code 0 for a write that read back
 * right or a skip, 1 for anything uncertain or failed. Every step is logged through `log`.
 */
export function syncFeed({ version, file, keepPath, gh = realGh, sleep = sleepSync, log = () => {} }) {
  const fail = (reason) => {
    log(`::error::${reason}`);
    return { code: 1, action: "abort", reason };
  };
  let manifest;
  try {
    manifest = parseFeed(fs.readFileSync(file, "utf8"));
  } catch (e) {
    return fail(`cannot read ${file}: ${e.message}`);
  }
  if (!manifest.ok) return fail(`${file}: ${manifest.error}`);
  if (!parseVersion(version) || compareVersions(manifest.version, version) !== 0) return fail(`${file} holds ${manifest.version}, not ${version}`);

  const listRelease = () => {
    try {
      return retried(
        () => {
          const r = gh(["release", "view", RELEASE, "--json", "assets"]);
          if (r.status === 0) return { ok: true, assets: (JSON.parse(r.stdout).assets ?? []).map((a) => a.name) };
          if (/release not found/i.test(r.stderr)) return { ok: false, missingRelease: true, error: r.stderr.trim() };
          throw new Error(r.stderr.trim() || `gh exited ${r.status}`);
        },
        DELAYS,
        sleep,
      );
    } catch (e) {
      return { ok: false, missingRelease: false, error: e.message };
    }
  };
  const readAsset = () => {
    try {
      return retried(
        () => {
          const r = gh(["release", "download", RELEASE, "--pattern", FEED_ASSET, "--output", "-"]);
          if (r.status !== 0) throw new Error(r.stderr.trim() || `gh exited ${r.status}`);
          return { ok: true, text: r.stdout };
        },
        DELAYS,
        sleep,
      );
    } catch (e) {
      return { ok: false, error: e.message };
    }
  };
  /** The evidence now: the listing, and the feed when it is listed. */
  const look = () => {
    const listing = listRelease();
    return { listing, read: listing.ok && listing.assets.includes(FEED_ASSET) ? readAsset() : undefined };
  };
  const decide = (e) => decideFeed({ version, ...e });
  const settle = (d) => {
    log(`feed guard: ${d.action}: ${d.reason}`);
    return d.action === "skip" ? { code: 0, action: "skip", reason: d.reason } : d.action === "abort" ? fail(d.reason) : null;
  };

  const first = look();
  const early = settle(decide(first));
  if (early) return early;

  if (first.listing.missingRelease) {
    const r = gh([
      "release", "create", RELEASE, "--prerelease", "--target", process.env.GITHUB_SHA ?? "HEAD", "--title", "Beta update feed",
      "--notes", "Holds the beta channel's update feed (latest.json) for InfoPanel Studio's updater. Not a release to install: the installers are on the version releases.",
    ]);
    if (r.status !== 0) return fail(`could not create the ${RELEASE} release: ${r.stderr.trim()}`);
  }

  // The recheck: what the feed holds now, immediately before it is replaced.
  const again = look();
  const late = settle(decide(again));
  if (late) return late;
  if (keepPath && again.read?.ok) {
    fs.mkdirSync(path.dirname(keepPath), { recursive: true });
    fs.writeFileSync(keepPath, again.read.text);
  }

  const up = gh(["release", "upload", RELEASE, file, "--clobber"]);
  if (up.status !== 0) return fail(`could not upload ${FEED_ASSET}: ${up.stderr.trim()}`);
  const back = readAsset();
  const parsed = back.ok ? parseFeed(back.text) : { ok: false, error: back.error };
  if (!parsed.ok || compareVersions(parsed.version, version) !== 0) {
    return fail(`the feed does not hold ${version} after the upload: ${parsed.ok ? `it holds ${parsed.version}` : parsed.error}`);
  }
  log(`The update feed now holds ${version}.`);
  return { code: 0, action: "write", reason: `the feed holds ${version}` };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
  const version = arg("--version");
  const file = arg("--file");
  if (!version || !file) {
    console.error("usage: feed-sync.mjs --version <X.Y.Z[-pre]> --file <latest.json> [--keep <path>]");
    process.exit(2);
  }
  process.exit(syncFeed({ version, file, keepPath: arg("--keep"), log: (m) => console.log(m) }).code);
}

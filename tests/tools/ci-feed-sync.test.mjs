import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { syncFeed } from "../../tools/ci/feed-sync.mjs";

// The updater-beta feed workflow against a fake `gh`: no network, no release, no sleep. Each scripted reply is used once
// and the last one repeats. A reply is `{ status, stdout, stderr }`.
const dirs = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const feed = (version) => JSON.stringify({ version, platforms: { "windows-x86_64": { url: "u", signature: "s" } } });
const listed = (...assets) => ({ status: 0, stdout: JSON.stringify({ assets: assets.map((name) => ({ name })) }), stderr: "" });
const fail = (stderr) => ({ status: 1, stdout: "", stderr });
const text = (t) => ({ status: 0, stdout: t, stderr: "" });
const notFound = fail("release not found");

function run({ version, view = [listed("latest.json")], download = [text(feed("1.0.0"))], upload = [text("")], create = [text("")] }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feed-sync-"));
  dirs.push(dir);
  const file = path.join(dir, "latest.json");
  fs.writeFileSync(file, feed(version));
  const script = { view, download, upload, create };
  const calls = [];
  const gh = (args) => {
    const kind = args[1];
    calls.push(kind);
    const queue = script[kind];
    if (!queue) throw new Error(`unexpected gh ${args.join(" ")}`);
    return queue.length > 1 ? queue.shift() : queue[0];
  };
  const keep = path.join(dir, "keep", "latest.json");
  const result = syncFeed({ version, file, keepPath: keep, gh, sleep: () => {} });
  return { ...result, calls, count: (k) => calls.filter((c) => c === k).length, keep };
}

describe("syncFeed", () => {
  it("first publish: no release yet, so it is created and the feed uploaded", () => {
    const r = run({ version: "1.3.1", view: [notFound, listed()], download: [text(feed("1.3.1"))] });
    expect(r.code).toBe(0);
    expect(r.count("create")).toBe(1);
    expect(r.count("upload")).toBe(1);
  });

  it("a successful listing without latest.json writes, and only the read-back reads", () => {
    const r = run({ version: "1.3.1", view: [listed("other.zip")], download: [text(feed("1.3.1"))] });
    expect([r.code, r.count("upload"), r.count("download")]).toEqual([0, 1, 1]);
  });

  it("a failed listing aborts and uploads nothing", () => {
    const r = run({ version: "1.3.1", view: [fail("HTTP 502: Bad Gateway")] });
    expect(r.code).toBe(1);
    expect(r.count("upload")).toBe(0);
    expect(r.count("create")).toBe(0);
  });

  it("a malformed feed aborts and the prior feed is kept", () => {
    for (const bad of ["not json", '{"version":5}', '{"version":"garbage"}']) {
      const r = run({ version: "1.3.1", download: [text(bad)] });
      expect([r.code, r.count("upload")], bad).toEqual([1, 0]);
    }
  });

  it("a transient read failure recovers within the retries, then writes", () => {
    const r = run({ version: "1.3.1-beta.2", download: [fail("HTTP 503"), fail("HTTP 503"), text(feed("1.3.1-beta.1")), text(feed("1.3.1-beta.1")), text(feed("1.3.1-beta.2"))] });
    expect(r.code).toBe(0);
    expect(r.count("upload")).toBe(1);
  });

  it("a read that keeps failing aborts without writing", () => {
    const r = run({ version: "9.9.9", download: [fail("HTTP 503")] });
    expect(r.code).toBe(1);
    expect(r.count("upload")).toBe(0);
  });

  it("equal versions write again (an idempotent re-run)", () => {
    const r = run({ version: "1.3.1", download: [text(feed("1.3.1"))] });
    expect([r.code, r.count("upload")]).toEqual([0, 1]);
  });

  it("a delayed older job after a newer release leaves the feed alone", () => {
    const r = run({ version: "1.3.1-beta.4", download: [text(feed("1.3.1-beta.5"))] });
    expect([r.code, r.count("upload")]).toEqual([0, 0]);
  });

  it("a newer feed that lands between the decision and the upload wins (the recheck)", () => {
    const r = run({ version: "1.3.1-beta.4", download: [text(feed("1.3.1-beta.3")), text(feed("1.3.1-beta.5"))] });
    expect([r.code, r.count("upload")]).toEqual([0, 0]);
  });

  it("a feed that cannot be read at the recheck aborts", () => {
    const r = run({ version: "1.3.1-beta.4", download: [text(feed("1.3.1-beta.3")), fail("HTTP 502")] });
    expect([r.code, r.count("upload")]).toEqual([1, 0]);
  });

  it("keeps the known-good copy before it uploads", () => {
    const r = run({ version: "1.3.1", download: [text(feed("1.2.0"))] });
    expect(JSON.parse(fs.readFileSync(r.keep, "utf8")).version).toBe("1.2.0");
  });

  it("fails when the upload errors, and when the read-back does not hold our version", () => {
    expect(run({ version: "1.3.1", upload: [fail("HTTP 500")] }).code).toBe(1);
    // reads: decide 1.2.0, recheck 1.2.0, read-back still 1.2.0
    expect(run({ version: "1.3.1", download: [text(feed("1.2.0"))] }).code).toBe(1);
  });

  it("refuses to publish a manifest whose version is not this release's", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "feed-sync-"));
    dirs.push(dir);
    const file = path.join(dir, "latest.json");
    fs.writeFileSync(file, feed("1.0.0"));
    const calls = [];
    const r = syncFeed({ version: "1.3.1", file, gh: (a) => (calls.push(a), listed()), sleep: () => {} });
    expect(r.code).toBe(1);
    expect(calls).toEqual([]);
  });
});

describe("the release workflow's feed job", () => {
  const workflow = fs.readFileSync(path.join(import.meta.dirname, "../../.github/workflows/release.yml"), "utf8");
  const step = workflow.slice(workflow.indexOf("- name: Keep the replaced feed"));

  it("keeps the replaced feed even when the job is cancelled or times out, under a name per attempt", () => {
    expect(step).toMatch(/if: \$\{\{ always\(\) && hashFiles\('known-good\/latest.json'\) != '' \}\}/);
    expect(step).toContain("known-good-feed-${{ github.run_attempt }}");
    expect(step).not.toContain("!cancelled()");
  });
});

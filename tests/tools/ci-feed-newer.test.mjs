import { describe, expect, it } from "vitest";
import { compareVersions, decideFeed, parseFeed, parseVersion } from "../../tools/ci/feed-newer.mjs";

describe("compareVersions", () => {
  it("orders prerelease numbers numerically, not as text", () => {
    expect(compareVersions("1.3.1-beta.10", "1.3.1-beta.9")).toBe(1);
    expect(compareVersions("1.3.1-beta.9", "1.3.1-beta.10")).toBe(-1);
  });
  it("ranks a release above its prereleases and a higher core above any prerelease of a lower one", () => {
    expect(compareVersions("1.3.1", "1.3.1-beta.99")).toBe(1);
    expect(compareVersions("1.3.2-beta.1", "1.3.1")).toBe(1);
    expect(compareVersions("1.10.0", "1.9.0")).toBe(1);
  });
  it("treats equal versions, a leading v and build metadata as equal", () => {
    expect(compareVersions("v1.3.1-beta.1", "1.3.1-beta.1+abc")).toBe(0);
  });
  it("ranks a longer prerelease and an alphanumeric id higher", () => {
    expect(compareVersions("1.0.0-beta", "1.0.0-beta.1")).toBe(-1);
    expect(compareVersions("1.0.0-alpha", "1.0.0-1")).toBe(1);
    expect(compareVersions("1.0.0-alpha", "1.0.0-beta")).toBe(-1);
  });
  it("throws on a version that is not semver", () => {
    expect(() => compareVersions("1.3", "1.3.1")).toThrow(/not a semver/);
    expect(parseVersion("latest")).toBeNull();
  });
});

const ok = (assets) => ({ ok: true, assets });
const feedText = (version) => JSON.stringify({ version, platforms: {} });
const read = (text) => ({ ok: true, text });

describe("parseFeed", () => {
  it("accepts a JSON object with a semver version", () => {
    expect(parseFeed(feedText("1.3.1-beta.9"))).toEqual({ ok: true, version: "1.3.1-beta.9" });
  });
  it("rejects bad JSON, a non-object, a missing, numeric or non-semver version", () => {
    for (const text of ["{", "[]", "null", "{}", '{"version":3}', '{"version":"latest"}', '{"version":""}']) expect(parseFeed(text).ok, text).toBe(false);
  });
});

describe("decideFeed", () => {
  it("first publish: the release does not exist", () => {
    expect(decideFeed({ version: "1.3.1", listing: { ok: false, missingRelease: true, error: "release not found" } }).action).toBe("write");
  });
  it("missing asset: a successful listing without latest.json writes", () => {
    expect(decideFeed({ version: "1.3.1", listing: ok(["other.txt"]) }).action).toBe("write");
    expect(decideFeed({ version: "1.3.1", listing: ok([]) }).action).toBe("write");
  });
  it("a failed listing that is not 'release not found' aborts", () => {
    expect(decideFeed({ version: "1.3.1", listing: { ok: false, missingRelease: false, error: "HTTP 502" } }).action).toBe("abort");
    expect(decideFeed({ version: "1.3.1" }).action).toBe("abort");
  });
  it("a listed feed that could not be read aborts, whatever the version", () => {
    const listing = ok(["latest.json"]);
    expect(decideFeed({ version: "9.9.9", listing }).action).toBe("abort");
    expect(decideFeed({ version: "9.9.9", listing, read: { ok: false, error: "HTTP 502" } }).action).toBe("abort");
  });
  it("a malformed feed aborts", () => {
    const listing = ok(["latest.json"]);
    for (const text of ["", "{", '{"version":7}', '{"version":"garbage"}']) expect(decideFeed({ version: "1.3.1", listing, read: read(text) }).action, text).toBe("abort");
  });
  it("skips when the feed is newer, writes when older or equal", () => {
    const listing = ok(["latest.json"]);
    expect(decideFeed({ version: "1.3.1-beta.9", listing, read: read(feedText("1.3.1-beta.10")) }).action).toBe("skip");
    expect(decideFeed({ version: "1.3.1-beta.10", listing, read: read(feedText("1.3.1-beta.9")) }).action).toBe("write");
    expect(decideFeed({ version: "1.3.1", listing, read: read(feedText("1.3.1")) }).action).toBe("write");
  });
  it("aborts on a version of this release that is not semver", () => {
    expect(decideFeed({ version: "1.3", listing: ok([]) }).action).toBe("abort");
  });
});

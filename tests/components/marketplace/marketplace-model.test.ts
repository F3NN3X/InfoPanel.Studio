import { describe, expect, it } from "vitest";
import type { Listing } from "@/components/marketplace/marketplace-api";
import { agoText, countText, filterListings, isKnownKind, originOf, grantText, isWideGrant, listingState, localTrust, popularIds, priceText, ratingScore, sizeText, updateCount } from "@/components/marketplace/marketplace-model";
import { packageItem } from "@/components/studio/recipe-item";
import type { PackageInfo } from "@/widgets/scripted/packages";

const v = (version: string, grants: string[] = ["sensors:libre."]) => ({ version, minAppVersion: null, reviewLevel: "reviewed", grants, size: 13982 });

function listing(over: Partial<Listing> = {}): Listing {
  return {
    id: "plugin.alice.gpu",
    kind: "widget",
    title: "GPU",
    author: { login: "alice", verified: true },
    latest: "1.0.0",
    offered: "1.0.0",
    installed: null,
    origin: null,
    state: null,
    fromMarketplace: false,
    update: false,
    newGrants: [],
    versions: [v("1.0.0")],
    pulled: [],
    ...over,
  };
}

describe("where a listing stands", () => {
  it("follows the server's facts", () => {
    expect(listingState(listing())).toBe("available");
    expect(listingState(listing({ installed: "1.0.0", origin: "import", state: "verified" }))).toBe("installed");
    expect(listingState(listing({ installed: "0.9.0", origin: "import", update: true }))).toBe("update");
    expect(listingState(listing({ installed: "0.9.0", origin: "import", update: true, newGrants: ["permission:storage"] }))).toBe("approve");
    expect(listingState(listing({ installed: "1.0.0", origin: "import", state: "revoked" }))).toBe("pulled");
    expect(listingState(listing({ origin: "unpacked" }))).toBe("local");
    expect(listingState(listing({ origin: "import", unreadable: true }))).toBe("unreadable");
    expect(listingState(listing({ offered: null }))).toBe("too_old");
    expect(listingState(listing({ offered: null, latest: "", versions: [] }))).toBe("gone");
  });

  it("filters, searches and puts updates first", () => {
    const list = [
      listing({ id: "plugin.a.zeta", title: "Zeta" }),
      listing({ id: "plugin.a.alpha", title: "Alpha", installed: "1.0.0", origin: "import" }),
      listing({ id: "plugin.b.mid", title: "Mid", installed: "0.1.0", origin: "import", update: true }),
      listing({ id: "theme.a.night", kind: "theme", title: "Night" }),
      listing({ id: "plugin.a.gone", title: "Gone", offered: null, versions: [] }),
    ];
    const ids = (q: Parameters<typeof filterListings>[1]) => filterListings(list, q).map((l) => l.title);
    expect(ids({ query: "", kind: "all", show: "all" })).toEqual(["Mid", "Alpha", "Night", "Zeta"]);
    expect(ids({ query: "", kind: "theme", show: "all" })).toEqual(["Night"]);
    expect(ids({ query: "", kind: "all", show: "installed" })).toEqual(["Mid", "Alpha"]);
    expect(ids({ query: "", kind: "all", show: "updates" })).toEqual(["Mid"]);
    expect(ids({ query: "plugin.b", kind: "all", show: "all" })).toEqual(["Mid"]);
    expect(updateCount(list)).toBe(1);
  });

  it("never shows a kind it doesn't install, not even under All", () => {
    // A Rust Panel plugin as Themely lists it; the server skips these, so one here means something slipped through.
    const plugin = { ...listing({ id: "f3nn3x.themely.fps", title: "FPS" }), kind: "plugin" } as unknown as Listing;
    const list = [listing({ title: "GPU" }), plugin, listing({ id: "theme.a.night", kind: "theme", title: "Night" })];
    expect(filterListings(list, { query: "", kind: "all", show: "all", sort: "name" }).map((l) => l.title)).toEqual(["GPU", "Night"]);
    expect(filterListings(list, { query: "fps", kind: "all", show: "all" })).toEqual([]);
    expect([plugin, ...list].map(isKnownKind)).toEqual([false, true, false, true]);
  });
});

describe("sorting and popular", () => {
  const stats = (downloads: number | null, average?: number, count?: number, releasedAt?: string) => ({
    downloads,
    rating: average === undefined ? null : { average, count: count ?? 1 },
    price: 0,
    isFree: true,
    shortDescription: null,
    releasedAt: releasedAt ?? null,
  });
  const list = [
    listing({ id: "plugin.a.few", title: "Few", stats: stats(3, 5, 1, "2026-11-01T00:00:00Z") }),
    listing({ id: "plugin.a.many", title: "Many", stats: stats(900, 4.2, 40, "2026-10-01T00:00:00Z") }),
    listing({ id: "plugin.a.none", title: "None", stats: null }),
    listing({ id: "plugin.a.mid", title: "Mid", stats: stats(50, 4.8, 12, "2026-11-20T00:00:00Z") }),
  ];
  const order = (sort: Parameters<typeof filterListings>[1]["sort"]) => filterListings(list, { query: "", kind: "all", show: "all", sort }).map((l) => l.title);

  it("sorts by downloads, rating, release and name", () => {
    expect(order("downloads")).toEqual(["Many", "Mid", "Few", "None"]);
    expect(order("rating")).toEqual(["Mid", "Many", "Few", "None"]);
    expect(order("newest")).toEqual(["Mid", "Few", "Many", "None"]);
    expect(order("name")).toEqual(["Few", "Many", "Mid", "None"]);
    expect(order("recommended")).toEqual(["Many", "Mid", "Few", "None"]);
  });

  it("weighs a rating by how many gave it", () => {
    expect(ratingScore(list[0])).toBeLessThan(ratingScore(list[3]));
    expect(ratingScore(list[2])).toBe(-1);
  });

  it("names the most downloaded as popular", () => {
    expect([...popularIds(list, 2)]).toEqual(["plugin.a.many", "plugin.a.mid"]);
    expect(popularIds(list, 4, 100).size).toBe(1);
    expect(popularIds([listing({ stats: stats(0) })]).size).toBe(0);
  });

  it("shortens counts", () => {
    expect(countText(999)).toBe("999");
    expect(countText(1200)).toBe("1.2k");
    expect(countText(45_000)).toBe("45k");
    expect(countText(2_000_000)).toBe("2M");
    expect(countText(null)).toBeUndefined();
  });
});

describe("wording", () => {
  it("says what each grant lets a package do", () => {
    expect(grantText("sensors:libre.gpu.")).toBe("Read sensors starting with libre.gpu.");
    expect(grantText("permission:storage")).toBe("Keep a little data of its own");
    expect(grantText("connection:none")).toBe("Fetch data from the web");
    expect(grantText("connection:snmp-usm")).toBe("Read SNMP devices with your SNMPv3 user");
    expect(grantText("snmp:1.3.6.1.2.1.25")).toBe("Read the SNMP subtree 1.3.6.1.2.1.25 from a device");
    expect(grantText("permission:snmp")).toBe("Read SNMP devices on your network (never change them)");
    expect(isWideGrant("snmp:1.3.6.1.2.1.1")).toBe(true);
    expect(grantText("host:https://api.example.com")).toBe("Reach https://api.example.com from the app's server");
    expect(grantText("connection:file:~/.claude/.credentials.json@https://api.anthropic.com")).toBe("Read your sign-in in ~/.claude/.credentials.json and send it to https://api.anthropic.com only");
    expect(grantText("connection:headers:APCA-API-KEY-ID,APCA-API-SECRET-KEY")).toBe("Fetch data with your credentials in the APCA-API-KEY-ID and APCA-API-SECRET-KEY headers");
    expect(grantText("stream:api/{camera}")).toBe("Play the live stream at api/{camera} on a connection");
    expect(grantText("permission:stream")).toBe("Play live video from a connection");
    expect(isWideGrant("media:clips/*.mp4")).toBe(true);
    expect(grantText("something:new")).toBe("something:new");
    expect(isWideGrant("connector")).toBe(true);
    expect(isWideGrant("host:https://x.example")).toBe(true);
    expect(isWideGrant("sensors:libre.")).toBe(false);
  });

  it("words sizes, prices and times", () => {
    expect(sizeText(900)).toBe("900 B");
    expect(sizeText(13982)).toBe("14 KB");
    expect(sizeText(3 * 1024 * 1024)).toBe("3.0 MB");
    expect(priceText(0, true)).toBe("Free");
    expect(priceText(2.5, false)).toBe("$2.50");
    expect(priceText(null, null)).toBeUndefined();
    const now = Date.parse("2026-11-30T12:00:00Z");
    expect(agoText("2026-11-30T11:59:30Z", now)).toBe("just now");
    expect(agoText("2026-11-30T11:57:00Z", now)).toBe("3 minutes ago");
    expect(agoText("2026-11-30T06:00:00Z", now)).toBe("6 hours ago");
    expect(agoText(undefined, now)).toBeUndefined();
  });
});

const pkg = (over: Partial<PackageInfo> = {}): PackageInfo => ({
  id: "plugin.alice.gpu",
  kind: "widget",
  title: "GPU",
  version: "1.0.0",
  origin: "unpacked",
  trust: { state: "unverified", signer: null, reason: null },
  manifest: { title: "GPU temperatures", category: "System", description: "Temps.", size: { default: [3, 2], min: [1, 1] }, reads: ["libre."], view: { script: "widget.js" }, settings: [] },
  ...over,
});

describe("local packages", () => {
  it("says whether a folder runs, and why not", () => {
    expect(localTrust(pkg()).label).toBe("Unsigned");
    expect(localTrust(pkg({ problems: ["widget.json: id is missing"] })).tone).toBe("danger");
    expect(localTrust(pkg({ trust: { state: "modified", signer: null, reason: null } })).note).toMatch(/sign it again/);
  });

  it("are offered in the Add panel at their manifest's size, unless refused", () => {
    const row = packageItem(pkg());
    expect(row).toMatchObject({ id: "plugin.alice.gpu", name: "GPU temperatures", category: "System", w: 3, h: 2, mw: 1, mh: 1 });
    expect(packageItem(pkg({ trust: { state: "revoked", signer: "themely", reason: "pulled" } }))).toBeUndefined();
    expect(packageItem(pkg({ problems: ["bad"] }))).toBeUndefined();
    expect(packageItem(pkg({ kind: "theme" }))).toBeUndefined();
  });
});

describe("where an installed package comes from", () => {
  it("says it in one label", () => {
    const p = (trust: string, origin: "import" | "unpacked" = "import", signer: string | null = null) => ({ id: "plugin.a.b", origin, trust: { state: trust, signer, reason: null } }) as PackageInfo;
    expect(originOf(p("verified")).label).toBe("From Themely, reviewed");
    expect(originOf(p("checked")).label).toBe("From Themely");
    expect(originOf(p("signed", "import", "alice")).label).toBe("Signed by alice");
    expect(originOf(p("unverified")).label).toBe("Unsigned file");
    expect(originOf(p("unverified", "unpacked")).label).toBe("Local folder");
    expect(originOf(p("revoked")).tone).toBe("danger");
    expect(originOf({ ...p("verified"), problems: ["bad"] }).label).toBe("Refused");
  });
});


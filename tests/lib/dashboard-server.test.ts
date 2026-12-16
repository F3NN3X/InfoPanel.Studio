import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DashboardConfig } from "@/lib/layout";

// The module keeps its Settings revisions and its push queue as module state: every test gets a fresh copy, so the
// tests hold in any order.
let m: typeof import("@/lib/dashboard-server");
beforeEach(async () => {
  vi.resetModules();
  m = await import("@/lib/dashboard-server");
});

const respond = (status: number, body?: unknown) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status }))
  );

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("fetchConfig", () => {
  it("returns the saved config", async () => {
    respond(200, { profiles: [{ id: "a" }] });
    expect(await m.fetchConfig()).toEqual({ profiles: [{ id: "a" }] });
  });

  it("returns null when nothing is saved or the file has no profiles", async () => {
    respond(404);
    expect(await m.fetchConfig()).toBeNull();
    respond(200, { theme: {} });
    expect(await m.fetchConfig()).toBeNull();
  });

  it("throws when the server answers with an error, so nothing gets pushed over it", async () => {
    respond(502);
    await expect(m.fetchConfig()).rejects.toThrow("502");
  });
});

describe("a save refused for files deleted from the server", () => {
  const config = { profiles: [] } as unknown as DashboardConfig;

  it("names the files, and goes ahead without them only when told to, with what the refusal gave", async () => {
    respond(422, { error: "a file it uses was deleted from the server", missing: ["a"], accept: "t1" });
    const err = await m.pushConfig(config).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(m.MissingFilesError);
    expect(err).toMatchObject({ status: 422, missing: ["a"], accept: "t1" });
    // reached, and refused: not retried as an unreachable server is
    expect(m.isUnreachable(err)).toBe(false);
    const headers = () => (vi.mocked(fetch).mock.lastCall![1] as RequestInit).headers as Record<string, string>;
    expect(headers()).not.toHaveProperty("X-Accept-Missing");
    respond(200, { ok: true });
    await m.pushConfig(config, false, undefined, "t1");
    expect(headers()["X-Accept-Missing"]).toBe("t1");
  });

  it("says when the server could not check whether they were deleted", async () => {
    respond(422, { error: "can't check", missing: ["a"], accept: "t1", unchecked: true });
    expect(await m.pushConfig(config).catch((e: unknown) => e)).toMatchObject({ missing: ["a"], accept: "t1", unchecked: true });
    respond(422, { error: "deleted", missing: ["a"], accept: "t1" });
    expect(await m.pushConfig(config).catch((e: unknown) => e)).toMatchObject({ unchecked: false });
  });

  it("keeps the plain refusal of a canvas that is not in the store", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("canvas files missing from the store: cnv_1", { status: 422 })));
    const err = await m.pushConfig(config).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(m.MissingFilesError);
    expect((err as Error).message).toContain("cnv_1");
  });
});

describe("pushConfig", () => {
  it("posts JSON with the config header the server requires", async () => {
    respond(200, { ok: true });
    await m.pushConfig({ profiles: [] } as unknown as DashboardConfig);
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe("/api/config");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({ "Content-Type": "application/json", "X-Dashboard-Config": "1" });
  });

  it("throws on a refusal", async () => {
    respond(403);
    await expect(m.pushConfig({} as DashboardConfig)).rejects.toThrow("403");
  });
});

describe("patchSettings", () => {
  it("sends the patch as a PATCH with the config header the server requires", async () => {
    respond(200, { ok: true });
    await m.patchSettings({ general: { hideCursor: true } });
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe("/api/config/settings");
    expect(init?.method).toBe("PATCH");
    expect(init?.headers).toEqual({ "Content-Type": "application/json", "X-Dashboard-Config": "1" });
    expect(JSON.parse(String(init?.body))).toEqual({ general: { hideCursor: true } });
  });

  it("throws a refusal as m.ConfigRejectedError", async () => {
    respond(400);
    await expect(m.patchSettings({ general: { hideCursor: true } })).rejects.toBeInstanceOf(m.ConfigRejectedError);
  });
});

describe("isUnreachable", () => {
  it("is true for a network failure, false for any answer from the server", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))));
    expect(await m.pushConfig({} as DashboardConfig).catch(m.isUnreachable)).toBe(true);
    respond(422);
    const refused = await m.pushConfig({} as DashboardConfig).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(m.ConfigRejectedError);
    expect(m.isUnreachable(refused)).toBe(false);
    respond(409);
    const newer = await m.pushConfig({} as DashboardConfig).catch((e: unknown) => e);
    expect(newer).toBeInstanceOf(m.NewerConfigError);
    expect(m.isUnreachable(newer)).toBe(false);
  });
});

describe("the Settings revision sent with a push", () => {
  const sentHeaders = () => vi.mocked(fetch).mock.calls[0][1]?.headers as Record<string, string>;

  it("is sent once an adopted read or a Settings change has noted it, and only the newest counts", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ profiles: [{ id: "a" }] }), { status: 200, headers: { "X-Settings-Rev": "100" } })));
    // A read only reports its revision: the page notes it once it has adopted that copy.
    m.noteSettingsRev((await m.fetchConfigSnapshot()).rev ?? NaN);
    m.noteSettingsRev(90);
    respond(200, { ok: true });
    await m.pushConfig({} as DashboardConfig);
    expect(sentHeaders()["X-Settings-Rev"]).toBe("100");
    m.noteSettingsRev(105);
    respond(200, { ok: true });
    await m.pushConfig({} as DashboardConfig);
    expect(sentHeaders()["X-Settings-Rev"]).toBe("105");
  });

  it("is left off a push that replaces the saved config whole", async () => {
    m.noteSettingsRev(110);
    respond(200, { ok: true });
    await m.pushConfig({} as DashboardConfig, true);
    expect(sentHeaders()).not.toHaveProperty("X-Settings-Rev");
  });

  it("is what a Settings patch resolves to", async () => {
    respond(200, { ok: true, settingsRev: 120 });
    expect(await m.patchSettings({ general: { hideCursor: true } })).toEqual({ rev: 120, patch: { general: { hideCursor: true } } });
    respond(200, { ok: true, settingsRev: 121, from: "b1", to: "b2" });
    expect(await m.patchSettings({ general: { hideCursor: true } })).toMatchObject({ rev: 121, from: "b1", to: "b2" });
  });
});

// The revision contract (F-006), each test on a fresh copy of the module: its revisions are module state.
describe("the applied and the heard Settings revision", () => {
  const fresh = async () => {
    vi.resetModules();
    return import("@/lib/dashboard-server");
  };
  const answer = (status: number, headers: Record<string, string> = {}, body: unknown = { ok: true }) =>
    new Response(status === 404 ? null : JSON.stringify(body), { status, headers });

  it("a creating push takes the revision the server names, so the page is no longer revision-less", async () => {
    const m = await fresh();
    vi.stubGlobal("fetch", vi.fn(async () => answer(404)));
    expect((await m.fetchConfigSnapshot()).base).toBe("empty");
    expect(m.knownSettingsRev()).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => answer(200, { "X-Settings-Rev": "500", "X-Config-Base": "b1" })));
    await m.pushConfig({ profiles: [] } as unknown as DashboardConfig, false, { base: "empty" });
    expect(m.knownSettingsRev()).toBe(500);
  });

  it("a push that named a revision does not advance it from the answer: the server may have replayed patches this copy lacks", async () => {
    const m = await fresh();
    m.noteSettingsRev(100);
    vi.stubGlobal("fetch", vi.fn(async () => answer(200, { "X-Settings-Rev": "120" })));
    await m.pushConfig({ profiles: [] } as unknown as DashboardConfig);
    expect(m.knownSettingsRev()).toBe(100);
    expect(m.settingsBehind()).toBeNull();
  });

  it("a read is heard, not applied, until the page adopts it", async () => {
    const m = await fresh();
    vi.stubGlobal("fetch", vi.fn(async () => answer(200, { "X-Settings-Rev": "300", "X-Config-Base": "b" }, { profiles: [{ id: "a" }] })));
    const snap = await m.fetchConfigSnapshot();
    expect(snap.rev).toBe(300);
    expect(m.knownSettingsRev()).toBeNull();
    m.noteSettingsRev(snap.rev!);
    expect(m.knownSettingsRev()).toBe(300);
  });

  it("is behind while a newer revision has been heard than applied", async () => {
    const m = await fresh();
    m.hearSettingsRev(205);
    expect(m.settingsBehind()).toBeNull();
    m.noteSettingsRev(200);
    expect(m.settingsBehind()).toBe(200);
    m.noteSettingsRev(205);
    expect(m.settingsBehind()).toBeNull();
  });

  it("says when the patches it was sent leave a gap: evicted or lost with a restart", async () => {
    const m = await fresh();
    const feed = (settingsRev: number, revs: number[]) =>
      vi.stubGlobal("fetch", vi.fn(async () => answer(200, {}, { settingsRev, patches: revs.map((rev) => ({ rev, patch: {} })) })));
    feed(210, [205, 206, 207, 208, 209, 210]);
    expect((await m.missedSettings(200)).complete).toBe(false);
    feed(210, [201, 202, 203, 204, 205, 206, 207, 208, 209, 210]);
    expect(await m.missedSettings(200)).toMatchObject({ complete: true, settingsRev: 210 });
    feed(200, []);
    expect((await m.missedSettings(200)).complete).toBe(true);
    feed(250, []);
    expect((await m.missedSettings(200)).complete).toBe(false);
  });

  it("a queued push keeps the revision of its own snapshot while an earlier one is held", async () => {
    const m = await fresh();
    m.noteSettingsRev(100);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const sent: (string | undefined)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        sent.push((init?.headers as Record<string, string> | undefined)?.["X-Settings-Rev"]);
        if (sent.length === 1) await held;
        return answer(200);
      })
    );
    const first = m.pushConfig({ profiles: [] } as unknown as DashboardConfig);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    m.noteSettingsRev(105);
    const second = m.pushConfig({ profiles: [] } as unknown as DashboardConfig);
    release();
    await Promise.all([first, second]);
    expect(sent).toEqual(["100", "105"]);
  });

  it("a push queued behind the creating one holds the revision the creation was stored at, and takes none from its answer", async () => {
    const m = await fresh();
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const sent: (string | undefined)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        sent.push((init?.headers as Record<string, string> | undefined)?.["X-Settings-Rev"]);
        if (sent.length === 1) {
          await held;
          return answer(200, { "X-Settings-Rev": "500", "X-Config-Base": "b1" });
        }
        // The server applied a patch that landed between the two saves again, and names its revision.
        return answer(200, { "X-Settings-Rev": "501", "X-Config-Base": "b2" });
      })
    );
    const baseline = { base: "empty" };
    const creating = m.pushConfig({ profiles: [] } as unknown as DashboardConfig, false, baseline);
    const queued = m.pushConfig({ profiles: [] } as unknown as DashboardConfig, false, baseline);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    release();
    await Promise.all([creating, queued]);
    expect(sent).toEqual([undefined, "500"]);
    expect(m.knownSettingsRev()).toBe(500);
  });

  it("a read of an empty server forgets the revision a creation was stored at", async () => {
    const m = await fresh();
    vi.stubGlobal("fetch", vi.fn(async () => answer(200, { "X-Settings-Rev": "500", "X-Config-Base": "b1" })));
    await m.pushConfig({ profiles: [] } as unknown as DashboardConfig, false, { base: "empty" });
    m.adoptSettingsRev(null);
    const sent: (string | undefined)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        sent.push((init?.headers as Record<string, string> | undefined)?.["X-Settings-Rev"]);
        return answer(200, { "X-Settings-Rev": "600", "X-Config-Base": "b3" });
      })
    );
    await m.pushConfig({ profiles: [] } as unknown as DashboardConfig, false, { base: "empty" });
    expect(sent).toEqual([undefined]);
    expect(m.knownSettingsRev()).toBe(600);
  });

  it("a save the server applied changes to again says which, and what revision its new base holds", async () => {
    const m = await fresh();
    m.noteSettingsRev(100);
    const replayed = [{ rev: 101, patch: { general: { clock: "12" } } }];
    vi.stubGlobal("fetch", vi.fn(async () => answer(200, { "X-Settings-Rev": "101", "X-Config-Base": "b2" }, { ok: true, replayed })));
    const baseline: import("@/lib/dashboard-server").ConfigBaseline = { base: "b1", rev: 100 };
    expect(await m.pushConfig({ profiles: [] } as unknown as DashboardConfig, false, baseline)).toEqual({ replayed, rev: 101 });
    expect(baseline).toEqual({ base: "b2", rev: 101 });
    // the page has not taken them yet
    expect(m.knownSettingsRev()).toBe(100);
  });

  it("a save queued behind it carries those changes itself, with the revision they bring it to", async () => {
    const m = await fresh();
    m.noteSettingsRev(100);
    const sent: { rev?: string; clock?: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { general?: { clock?: string } };
        sent.push({ rev: (init?.headers as Record<string, string> | undefined)?.["X-Settings-Rev"], clock: body.general?.clock });
        return answer(200, { "X-Settings-Rev": "101", "X-Config-Base": "b2" }, sent.length === 1 ? { ok: true, replayed: [{ rev: 101, patch: { general: { clock: "12" } } }] } : { ok: true });
      })
    );
    const baseline = { base: "b1", rev: 100 };
    const copy = { profiles: [], general: { clock: "24" } } as unknown as DashboardConfig;
    await Promise.all([m.pushConfig(copy, false, baseline), m.pushConfig(copy, false, baseline)]);
    expect(sent).toEqual([{ rev: "100", clock: "24" }, { rev: "101", clock: "12" }]);
  });

  /** Answers each save in turn, and records what it was sent. */
  const saves = (answers: { rev: number; base: string; replayed?: unknown[] }[], before: (k: number) => void = () => {}) => {
    const sent: { rev?: string; base?: string; baseRev?: string; general?: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const headers = init?.headers as Record<string, string>;
        sent.push({ rev: headers["X-Settings-Rev"], base: headers["X-Config-Base"], baseRev: headers["X-Config-Base-Rev"], general: (JSON.parse(String(init?.body)) as { general?: unknown }).general });
        const { rev, base, replayed } = answers[sent.length - 1];
        before(sent.length - 1);
        return answer(200, { "X-Settings-Rev": String(rev), "X-Config-Base": base }, { ok: true, ...(replayed && { replayed }) });
      })
    );
    return sent;
  };
  const clock = (value: string) => ({ general: { clock: value } }) as import("@/lib/settings-patch").SettingsPatch;
  const seconds = { general: { showSeconds: true } };

  it("a third queued save carries the changes of every save before it, not only the last one's", async () => {
    const m = await fresh();
    m.noteSettingsRev(100);
    const sent = saves([
      { rev: 101, base: "b2", replayed: [{ rev: 101, patch: clock("12") }] },
      { rev: 102, base: "b3", replayed: [{ rev: 102, patch: seconds }] },
      { rev: 102, base: "b4" },
    ]);
    const baseline = { base: "b1", rev: 100 };
    const copy = { profiles: [], general: { clock: "24" } } as unknown as DashboardConfig;
    await Promise.all([1, 2, 3].map(() => m.pushConfig(copy, false, baseline)));
    expect(sent.map((s) => [s.rev, s.base, s.baseRev])).toEqual([["100", "b1", "100"], ["101", "b2", "101"], ["102", "b3", "102"]]);
    expect(sent[2].general).toEqual({ clock: "12", showSeconds: true });
  });

  it("the base follows each change the copy takes, and stays when a change was applied to another copy", async () => {
    const m = await fresh();
    m.noteSettingsRev(100);
    const baseline = { base: "b1", rev: 100 };
    m.takeSettingsChange({ rev: 101, patch: clock("12"), from: "b1", to: "b2" }, baseline);
    m.takeSettingsChange({ rev: 102, patch: clock("24"), from: "b2", to: "b1" }, baseline);
    expect(baseline).toEqual({ base: "b1", rev: 102 });
    // another editor saved in between: the next save has to be refused, so it keeps naming the copy it was built on
    m.takeSettingsChange({ rev: 103, patch: clock("12"), from: "theirs", to: "b9" }, baseline);
    expect(baseline).toEqual({ base: "b1", rev: 102 });
    expect(m.knownSettingsRev()).toBe(103);
  });

  it("a change heard before a save's answer moves the base that answer names", async () => {
    const m = await fresh();
    m.noteSettingsRev(100);
    const baseline = { base: "b1", rev: 100 };
    saves([{ rev: 100, base: "b2" }], () => m.takeSettingsChange({ rev: 101, patch: clock("12"), from: "b2", to: "b3" }, baseline));
    await m.pushConfig({ profiles: [] } as unknown as DashboardConfig, false, baseline);
    expect(baseline).toEqual({ base: "b3", rev: 101 });
  });

  it("a restart's new number is taken only by a copy that holds exactly its base, and by the saves queued before it", async () => {
    const m = await fresh();
    m.noteSettingsRev(100);
    const past = { base: "b1", rev: 99 };
    m.renumberSettings(past, 900);
    expect([past.rev, m.knownSettingsRev()]).toEqual([99, 100]);
    const baseline = { base: "b1", rev: 100 };
    const sent = saves([{ rev: 900, base: "b2" }, { rev: 900, base: "b3" }]);
    const copy = { profiles: [] } as unknown as DashboardConfig;
    await Promise.all([m.pushConfig(copy, false, baseline), m.pushConfig(copy, false, baseline)]);
    // the first was answered by the restarted server, so the second holds its number too
    expect(sent.map((s) => [s.rev, s.baseRev])).toEqual([["100", "100"], ["900", "900"]]);
  });
});

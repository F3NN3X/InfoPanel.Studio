import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ConfigBaseline } from "@/lib/dashboard-server";
import type { DashboardConfig } from "@/lib/layout";
import { type SettingsPatch, withSettingsPatch } from "@/lib/settings-patch";

// Saves whose answer never came (R8), against the rules sidegrid-server's config.rs decides a save by. After every refusal the
// stored file is checked: nothing newer than this window's own work is ever written over.

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const copy = (name: string, clock?: string) => ({ profiles: [{ id: "desk", name, pages: [] }], ...(clock && { general: { clock } }) }) as unknown as DashboardConfig;
const clock = (value: string) => ({ general: { clock: value } }) as SettingsPatch;

/** config.rs's POST, GET and Settings feed. `lose`: the next saves stored lose their answers (a refusal still arrives); `cut`: nothing gets through. */
function server(start: DashboardConfig | null, rev = 100) {
  const s = {
    text: start && JSON.stringify(start),
    rev,
    log: [] as { rev: number; patch: SettingsPatch; from: string; to: string; replaced: boolean }[],
    lose: 0,
    cut: (_method: string, _url: string) => false,
    refuse: 0,
    posts: 0,
    base: () => (s.text ? hash(s.text) : "empty"),
    name: () => (JSON.parse(s.text ?? "{}") as DashboardConfig).profiles?.[0].name,
    clock: () => (JSON.parse(s.text ?? "{}") as DashboardConfig).general?.clock as string | undefined,
    patch(patch: SettingsPatch) {
      const from = s.base();
      s.text = JSON.stringify(withSettingsPatch(JSON.parse(s.text!) as DashboardConfig, patch));
      const change = { rev: ++s.rev, patch, from, to: s.base() };
      s.log.push({ ...change, replaced: false });
      return change;
    },
    /** Another editor's save. */
    replace(config: DashboardConfig) {
      s.text = JSON.stringify(config);
      for (const c of s.log) c.replaced = true;
    },
    restart() {
      s.rev += 10_000;
      s.log = [];
    },
  };
  const post = (init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    const known = Number(headers["X-Settings-Rev"] ?? NaN);
    const baseRev = Number(headers["X-Config-Base-Rev"] ?? known);
    const base = headers["X-Config-Base"];
    const replayed = s.log.filter((c) => c.rev > known);
    const body = replayed.length ? JSON.stringify(replayed.reduce((c, p) => withSettingsPatch(c, p.patch), JSON.parse(String(init.body)) as DashboardConfig)) : String(init.body);
    const kept = known <= s.rev && known >= s.rev - s.log.length;
    const current = base === s.base() && (Number.isNaN(known) || baseRev === known || kept);
    const lineage = known <= s.rev && s.log.some((c) => !c.replaced && c.from === base && known >= c.rev - 1);
    if (!(current || lineage || s.text === body)) return new Response("another editor saved this config; reload before editing", { status: 412 });
    if (s.refuse) return new Response(JSON.stringify({ error: "gone", missing: ["f1"], accept: "t1" }), { status: s.refuse });
    s.replace(JSON.parse(body) as DashboardConfig);
    const answer = { ok: true, ...(replayed.length && { replayed: replayed.map(({ rev, patch }) => ({ rev, patch })) }) };
    return new Response(JSON.stringify(answer), { headers: { "X-Config-Base": s.base(), "X-Settings-Rev": String(s.rev) } });
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (s.cut(init?.method ?? "GET", url)) throw new TypeError("Failed to fetch");
      if (init?.method === "POST") {
        s.posts++;
        const answer = post(init);
        if (answer.ok && s.lose > 0 && s.lose--) throw new TypeError("Failed to fetch");
        return answer;
      }
      if (url.includes("settings?since=")) {
        const since = Number(url.split("since=")[1]);
        return new Response(JSON.stringify({ settingsRev: s.rev, patches: s.log.filter((c) => c.rev > since) }));
      }
      return new Response(s.text, { headers: { "X-Config-Base": s.base(), "X-Settings-Rev": String(s.rev) } });
    })
  );
  return s;
}

let m: typeof import("@/lib/dashboard-server");
beforeEach(async () => {
  vi.resetModules();
  m = await import("@/lib/dashboard-server");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** A window that read what `s` holds. */
function opened(s: ReturnType<typeof server>): ConfigBaseline {
  m.adoptSettingsRev(s.text ? s.rev : null);
  return { base: s.base(), rev: s.text ? s.rev : null };
}
const refusal = (push: Promise<unknown>) => push.then(() => undefined, (err: unknown) => err);

/** Saves `config`; the server stores it and the answer is lost. */
async function lost(s: ReturnType<typeof server>, config: DashboardConfig, baseline: ConfigBaseline) {
  s.lose = 1;
  expect(m.isUnreachable(await refusal(m.pushConfig(config, false, baseline)))).toBe(true);
  expect(s.text).toBe(JSON.stringify(config));
}

it("goes on from its own save when the answer to it was lost", async () => {
  const s = server(copy("Start"));
  const baseline = opened(s);
  await lost(s, copy("One"), baseline);
  await m.pushConfig(copy("Two"), false, baseline);
  expect(s.name()).toBe("Two");
  expect(baseline).toEqual({ base: s.base(), rev: 100 });
  // and the save after it goes straight through
  s.posts = 0;
  await m.pushConfig(copy("Three"), false, baseline);
  expect([s.name(), s.posts]).toEqual(["Three", 1]);
});

it("goes on when the answer to that next save is lost too, with the same copy or another edit", async () => {
  for (const next of ["Two", "Three"]) {
    const s = server(copy("Start"));
    const baseline = opened(s);
    await lost(s, copy("One"), baseline);
    await lost(s, copy("Two"), baseline);
    await m.pushConfig(copy(next), false, baseline);
    expect(s.name()).toBe(next);
  }
});

// Only the latest save sent: the bytes of an earlier one may be there because the later ones never arrived, or because
// another editor put them back over them.
it("never takes an earlier lost save's bytes for its own: another editor may have put them back", async () => {
  for (const next of ["Two", "Three"]) {
    const s = server(copy("Start"));
    const baseline = opened(s);
    await lost(s, copy("One"), baseline);
    await lost(s, copy("Two"), baseline);
    s.replace(copy("One"));
    expect(await refusal(m.pushConfig(copy(next), false, baseline))).toMatchObject({ status: 412, editor: false });
    expect(s.name()).toBe("One");
  }
});

it("nor with a Settings change on them, whether it was heard before the later save or not", async () => {
  for (const heard of [true, false]) {
    const s = server(copy("Start", "24"));
    const baseline = opened(s);
    await lost(s, copy("One", "24"), baseline);
    const change = s.patch(clock("12"));
    if (heard) m.takeSettingsChange(change, baseline);
    s.lose = 1;
    expect(m.isUnreachable(await refusal(m.pushConfig(copy("Two", heard ? "12" : "24"), false, baseline)))).toBe(true);
    expect([s.name(), s.clock()]).toEqual(["Two", "12"]);
    s.replace(copy("One", "12"));
    expect(await refusal(m.pushConfig(copy("Three", heard ? "12" : "24"), false, baseline))).toMatchObject({ status: 412, editor: false });
    expect([s.name(), s.clock()]).toEqual(["One", "12"]);
  }
});

it("is refused without blame when a later save never arrived, however many there were", async () => {
  for (const edits of [1, 60]) {
    const s = server(copy("Start"));
    const baseline = opened(s);
    await lost(s, copy("One"), baseline);
    s.cut = () => true;
    for (let k = 0; k < edits; k++) expect(m.isUnreachable(await refusal(m.pushConfig(copy(`Cut ${k}`), false, baseline)))).toBe(true);
    s.cut = () => false;
    expect(await refusal(m.pushConfig(copy("Last"), false, baseline))).toMatchObject({ status: 412, editor: false });
    expect(s.name()).toBe("One");
  }
});

it("goes on from a first save whose answer was lost, and never writes over a setting changed on it unheard", async () => {
  const s = server(null);
  const baseline = opened(s);
  await lost(s, copy("One"), baseline);
  await m.pushConfig(copy("Two"), false, baseline);
  expect(s.name()).toBe("Two");

  const t = server(null);
  const second = opened(t);
  await lost(t, copy("One", "24"), second);
  t.patch(clock("12"));
  const err = await refusal(m.pushConfig(copy("Two", "24"), false, second));
  expect([t.name(), t.clock()]).toEqual(["One", "12"]);
  expect(err).toMatchObject({ status: 412, editor: false });
});

it("keeps a Settings change made on top of it, heard or not", async () => {
  for (const heard of [true, false]) {
    const s = server(copy("Start", "24"));
    const baseline = opened(s);
    await lost(s, copy("One", "24"), baseline);
    const change = s.patch(clock("12"));
    if (heard) m.takeSettingsChange(change, baseline);
    await m.pushConfig(copy("Two", heard ? "12" : "24"), false, baseline);
    expect([s.name(), s.clock()]).toEqual(["Two", "12"]);
  }
});

it("after a restart takes it only from a copy that holds its settings: one changed and changed back is not overwritten", async () => {
  const s = server(copy("Start", "24"));
  const baseline = opened(s);
  await lost(s, copy("One", "24"), baseline);
  // the window hears the change, not the change back; the file is the lost save's bytes again
  m.takeSettingsChange({ ...s.patch(clock("12")), from: undefined, to: undefined }, baseline);
  s.patch(clock("24"));
  s.restart();
  const err = await refusal(m.pushConfig(copy("Two", "12"), false, baseline));
  expect([s.name(), s.clock()]).toEqual(["One", "24"]);
  expect(err).toMatchObject({ status: 412, editor: false });

  const t = server(copy("Start", "24"));
  const level = opened(t);
  await lost(t, copy("One", "24"), level);
  t.restart();
  await m.pushConfig(copy("Two", "24"), false, level);
  expect(t.name()).toBe("Two");
});

it("is refused, and says whose save it was, when another editor saved over it", async () => {
  const s = server(copy("Start"));
  const baseline = opened(s);
  await lost(s, copy("One"), baseline);
  s.replace(copy("Theirs"));
  const err = await refusal(m.pushConfig(copy("Two"), false, baseline));
  expect(err).toBeInstanceOf(m.ConfigConflictError);
  expect(err).toMatchObject({ status: 412, editor: true });
  expect(s.name()).toBe("Theirs");

  // the same with a Settings change under the other editor's save: the change names this window's save, the file is theirs
  const t = server(copy("Start"));
  const second = opened(t);
  await lost(t, copy("One"), second);
  t.patch(clock("12"));
  t.replace(copy("Theirs"));
  expect(await refusal(m.pushConfig(copy("Two"), false, second))).toMatchObject({ status: 412, editor: false });
  expect(t.name()).toBe("Theirs");
});

it("names another editor only when every Settings change since is accounted for", async () => {
  const s = server(copy("Start"));
  const baseline = opened(s);
  s.patch(clock("12"));
  s.replace(copy("Theirs"));
  expect(await refusal(m.pushConfig(copy("Mine"), false, baseline))).toMatchObject({ status: 412, editor: true });

  // a change missed over a restart: no other editor was there
  const t = server(copy("Start"));
  const second = opened(t);
  t.patch(clock("12"));
  t.restart();
  const err = await refusal(m.pushConfig(copy("Mine"), false, second));
  expect(err).toMatchObject({ status: 412, editor: false });
  expect(String(err)).not.toMatch(/another editor/);
  expect([t.name(), t.clock()]).toEqual(["Start", "12"]);
});

it("names another editor also when its own edit went out once before and once after a Settings change", async () => {
  const s = server(copy("Start", "24"));
  const baseline = opened(s);
  s.cut = () => true;
  await refusal(m.pushConfig(copy("Mine", "24"), false, baseline));
  s.cut = () => false;
  m.takeSettingsChange(s.patch(clock("12")), baseline);
  s.cut = () => true;
  await refusal(m.pushConfig(copy("Mine", "12"), false, baseline));
  s.cut = () => false;
  s.replace(copy("Theirs", "12"));
  expect(await refusal(m.pushConfig(copy("Mine", "12"), false, baseline))).toMatchObject({ status: 412, editor: true });
  expect(s.name()).toBe("Theirs");
});

it("nor is anyone blamed after a save that changed nothing, when the server applied a change to it and the answer was lost", async () => {
  const s = server(copy("Start", "24"));
  const baseline = opened(s);
  s.patch(clock("12"));
  s.lose = 1;
  await refusal(m.pushConfig(copy("Start", "24"), false, baseline));
  s.cut = () => true;
  await refusal(m.pushConfig(copy("Edit", "24"), false, baseline));
  s.cut = () => false;
  expect(await refusal(m.pushConfig(copy("Edit", "24"), false, baseline))).toMatchObject({ status: 412, editor: false });
  expect([s.name(), s.clock()]).toEqual(["Start", "12"]);
});

it("doesn't guess: a save it could not hash, or one the server merged a change into, is refused without blaming anyone", async () => {
  vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
  const s = server(copy("Start"));
  const baseline = opened(s);
  await lost(s, copy("One"), baseline);
  expect(await refusal(m.pushConfig(copy("Two"), false, baseline))).toMatchObject({ status: 412, editor: false });
  expect(s.name()).toBe("One");
  vi.unstubAllGlobals();

  const t = server(copy("Start"));
  const second = opened(t);
  t.patch(clock("12"));
  t.lose = 1;
  await refusal(m.pushConfig(copy("One"), false, second));
  expect([t.name(), t.clock()]).toEqual(["One", "12"]);
  expect(await refusal(m.pushConfig(copy("Two"), false, second))).toMatchObject({ status: 412, editor: false });
  expect(t.name()).toBe("One");
});

it("keeps trying, instead of stopping for good, when it can't find out whose save it was", async () => {
  const s = server(copy("Start"));
  const baseline = opened(s);
  await lost(s, copy("One"), baseline);
  s.cut = (method) => method === "GET";
  expect(m.isUnreachable(await refusal(m.pushConfig(copy("Two"), false, baseline)))).toBe(true);
  expect(s.name()).toBe("One");
  s.cut = () => false;
  await m.pushConfig(copy("Two"), false, baseline);
  expect(s.name()).toBe("Two");
});

it("a save refused for a deleted file after such a one is still told, and goes on from there", async () => {
  const s = server(copy("Start"));
  const baseline = opened(s);
  await lost(s, copy("One"), baseline);
  s.refuse = 422;
  expect(await refusal(m.pushConfig(copy("Two"), false, baseline))).toBeInstanceOf(m.MissingFilesError);
  s.refuse = 0;
  await lost(s, copy("Two"), baseline);
  // the save before it is no base to go back to either
  s.replace(copy("One"));
  expect(await refusal(m.pushConfig(copy("Two"), false, baseline, "t1"))).toMatchObject({ status: 412, editor: false });
  expect(s.name()).toBe("One");
  s.replace(copy("Two"));
  await m.pushConfig(copy("Three"), false, baseline);
  expect(s.name()).toBe("Three");
});

it("names the save without an answer before it is sent, until it is answered or another copy is taken; a draft's goes on with it", async () => {
  const s = server(copy("Start"));
  const baseline = opened(s);
  await lost(s, copy("One"), baseline);
  expect(m.unansweredSave()).toEqual({ base: s.base(), edits: await m.editsOf(copy("One")), rev: 100 });
  const told: unknown[] = [];
  s.posts = 0;
  await m.pushConfig(copy("Two"), false, baseline, undefined, () => told.push([m.unansweredSave(), s.posts]));
  // told before each of the two it takes: refused on the old base, then on the lost save's
  const two = { base: s.base(), edits: await m.editsOf(copy("Two")), rev: 100, more: true };
  expect(told).toEqual([[two, 0], [two, 1]]);
  expect(m.unansweredSave()).toBeNull();

  // the window closed instead, and another restores its draft
  const t = server(copy("Start"));
  const draft = opened(t);
  await lost(t, copy("One"), draft);
  const left = m.unansweredSave();
  m.adoptSettingsRev(100);
  expect(m.unansweredSave()).toBeNull();
  m.adoptSettingsRev(100, left);
  await m.pushConfig(copy("Two"), false, draft);
  expect(t.name()).toBe("Two");
});

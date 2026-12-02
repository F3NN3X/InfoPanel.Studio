import { describe, expect, it } from "vitest";
import {
  chooseBackend,
  liveness,
  progressLabel,
  runChecks,
  SKIP_REMOTE,
  summariseSources,
  type CheckId,
  type CheckResult,
  type LocalInfo,
  type Probes,
  type Results,
  type RunInput,
  type RustPanelInfo,
  type ServerInfo,
  type SourcesAnswer,
  type SourcesProbe,
} from "@/components/studio/first-run/checks";
import { identify, type IdentityProbe } from "@/lib/data-source";
import type { SensorMap } from "@/modules/types";

const entry = (type: string) => ({ id: "e", name: "e", type, key: "k" });
const plugin = (name: string, sensors: number, other = 0) => ({
  id: name,
  name,
  containers: [{ id: "c", name: "c", entries: [...Array.from({ length: sensors }, () => entry("sensor")), ...Array.from({ length: other }, () => entry("text"))] }],
});
const SOURCES: SourcesAnswer = { plugins: [plugin("System Info", 7), plugin("Network Info", 8, 2)], hardware: { hwinfo: 562, libre: 0 } };

const LOCAL: LocalInfo = {
  dataDir: "C:\\Users\\me\\AppData\\Local\\InfoPanel",
  settings: true,
  dataApi: { enabled: true, address: "127.0.0.1", port: 3921 },
  profiles: [{ guid: "g", name: "Desk", file: "g.xml", bytes: 2048, modified: 1 }],
  process: { pid: 8412, exe: "C:\\Program Files\\InfoPanel\\InfoPanel.exe" },
  exe: "C:\\Program Files\\InfoPanel\\InfoPanel.exe",
  version: "1.4.0",
  setup: true,
};
const SERVER: ServerInfo = { state: "running", port: 3922, local: "http://127.0.0.1:3922/?kiosk=1", network: "http://192.168.1.24:3922/?kiosk=1" };

/** A moving snapshot: CPU load 18 → 23 → 21, one frozen reading. */
const snapshot = (load: number): SensorMap => ({
  "system.cpu.load": { value: load, unit: "%", name: "CPU Load" },
  "hwinfo.gpu_core_load": { value: 12, unit: "%", name: "GPU Core Load" },
});

const RUST_INDEX = { name: "Rust Panel Data API", app: "rust-panel", version: "0.3.1", endpoints: [] };
const INFOPANEL_INDEX = { name: "InfoPanel Data API", endpoints: [] };
const RUST_LOCAL: RustPanelInfo = {
  configPath: "C:\\Users\\me\\AppData\\Local\\RustPanel\\config.toml",
  config: true,
  api: { enabled: true, address: "127.0.0.1", port: 39210 },
  process: { pid: 5120, exe: "C:\\Program Files\\Rust Panel\\rust-panel.exe" },
};

interface Fakes {
  local?: LocalInfo | null;
  rust?: RustPanelInfo | null;
  /** What `GET /api` answers per address; by default InfoPanel's index wherever the sources answer. */
  index?: Record<string, unknown>;
  sources?: SourcesProbe | ((base: string) => SourcesProbe | Promise<SourcesProbe>);
  sensors?: SensorMap[];
  owner?: string | null;
  server?: ServerInfo;
}

function fake({ local = LOCAL, rust = null, index, sources = { ok: true, ms: 12, sources: SOURCES }, sensors = [snapshot(18), snapshot(23), snapshot(21)], owner = null, server = SERVER }: Fakes = {}) {
  const asked: string[] = [];
  const identified: string[] = [];
  let taken = 0;
  const sourcesAt = async (base: string) => (typeof sources === "function" ? sources(base) : sources);
  const probes: Probes = {
    local: async () => local,
    rustPanel: async () => rust,
    identify: async (base): Promise<IdentityProbe> => {
      identified.push(base);
      const answer = index ? index[base] : (await sourcesAt(base)).ok ? INFOPANEL_INDEX : undefined;
      const id = identify(answer);
      return id ? { ok: true, ms: 2, identity: id } : { ok: false, timedOut: false };
    },
    sources: async (base) => {
      asked.push(base);
      return sourcesAt(base);
    },
    sensors: async () => sensors[Math.min(taken++, sensors.length - 1)] ?? null,
    portOwner: async () => owner,
    server: async () => server,
    sleep: async () => {},
  };
  return { probes, asked, identified };
}

const LOCAL_INPUT: RunInput = { mode: "local", address: "http://127.0.0.1:3921", hardwareNeeded: true };

async function run(probes: Probes, input: RunInput = LOCAL_INPUT, from: CheckId = "installed", prior: Results = {}, signal = new AbortController().signal) {
  const results: Results = {};
  const order: string[] = [];
  for await (const { id, result } of runChecks(input, probes, from, prior, signal)) {
    order.push(`${id}:${result.status}`);
    results[id] = result;
  }
  return { results, order };
}

const statuses = (r: Results) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, (v as CheckResult).status]));

describe("runChecks", () => {
  it("runs every check in order, each from checking to its result", async () => {
    const { results, order } = await run(fake().probes);
    expect(order).toEqual([
      "installed:checking", "installed:ok", "running:checking", "running:ok", "version:checking", "version:ok", "switch:checking", "switch:ok",
      "reachable:checking", "reachable:ok", "sensors:checking", "sensors:ok", "live:checking", "live:ok", "server:checking", "server:ok",
    ]);
    expect(results.reachable?.result).toBe("InfoPanel answered in 12 ms · 2 plugins");
    expect(results.installed?.source).toMatchObject({ backend: "infopanel", how: "answered" });
    expect(results.version?.result).toBe("Has the Data API");
    expect(results.installed?.details?.[2]).toEqual(["Profiles", "1 found · you can import it in Start"]);
  });

  it("skips 3 and 4 until InfoPanel runs, then 5 to 7, and still checks the server", async () => {
    const { results } = await run(fake({ local: { ...LOCAL, process: null } }).probes);
    expect(statuses(results)).toMatchObject({ installed: "ok", running: "fail", version: "skip", switch: "skip", reachable: "skip", sensors: "skip", live: "skip", server: "ok" });
    expect(results.version?.result).toBe("Skipped until InfoPanel is running");
    expect(results.reachable?.result).toBe("Skipped until InfoPanel is running");
    expect(results.sensors?.result).toBe("Skipped: needs the Data API to answer");
    expect(results.running?.actions?.[0]).toMatchObject({ kind: "start", label: "Start InfoPanel" });
  });

  it("offers Start only in a setup session, and says how otherwise", async () => {
    const { results } = await run(fake({ local: { ...LOCAL, process: null, setup: false } }).probes);
    expect(results.running?.actions).toBeUndefined();
    expect(results.running?.steps?.[0]).toBe("Start **InfoPanel** from the Start menu.");
  });

  it("fails installed without settings.xml and skips the rest of InfoPanel's checks", async () => {
    const { results } = await run(fake({ local: { ...LOCAL, settings: false, dataApi: null, process: null } }).probes);
    expect(results.installed).toMatchObject({ status: "fail", result: "Not found on this PC" });
    expect(results.running?.result).toBe("Skipped: InfoPanel isn’t installed");
    expect(results.installed?.help?.heading).toBe("installing-infopanel");
  });

  it("in Another PC mode skips 1 to 4 and asks the typed address", async () => {
    const { probes, asked } = fake({ local: null });
    const { results } = await run(probes, { mode: "remote", address: "http://192.168.1.40:3921", hardwareNeeded: true });
    for (const id of ["installed", "running", "version", "switch"] as const) expect(results[id]).toMatchObject({ status: "skip", result: SKIP_REMOTE });
    expect(asked).toEqual(["http://192.168.1.40:3921"]);
    expect(results.reachable?.result).toBe("InfoPanel answered from 192.168.1.40:3921 in 12 ms · 2 plugins");
  });

  it("says why another PC doesn't answer, with InfoPanel's own names", async () => {
    const { results } = await run(fake({ sources: { ok: false, timedOut: true } }).probes, { mode: "remote", address: "http://192.168.1.40:3921", hardwareNeeded: true });
    expect(results.reachable?.result).toBe("No answer from 192.168.1.40:3921 after 5 s");
    expect(results.reachable?.steps?.[1]).toContain("**Listen IP**");
  });

  it("warns on a port mismatch, and Use sets InfoPanel's address so 4 and 5 pass", async () => {
    const local = { ...LOCAL, dataApi: { enabled: true, address: "127.0.0.1", port: 3930 } };
    const sources = (base: string): SourcesProbe => (base.endsWith(":3930") ? { ok: true, ms: 9, sources: SOURCES } : { ok: false, timedOut: false });
    const first = await run(fake({ local, sources }).probes);
    expect(first.results.switch).toMatchObject({ status: "warn", result: "On, at port 3930 · Studio is set to 3921" });
    const use = first.results.switch?.actions?.[0];
    expect(use).toMatchObject({ kind: "address", label: "Use 127.0.0.1:3930", address: "http://127.0.0.1:3930" });
    // A warning doesn't skip check 5, which then says where InfoPanel's settings put it.
    expect(first.results.reachable).toMatchObject({ status: "fail", result: "No answer at 127.0.0.1:3921" });
    const again = await run(fake({ local, sources }).probes, { ...LOCAL_INPUT, address: use?.address ?? "" }, "switch", first.results);
    expect(statuses(again.results)).toMatchObject({ switch: "ok", reachable: "ok" });
  });

  it("fails version when settings.xml has no Data API switch, and 4 says so", async () => {
    const { results } = await run(fake({ local: { ...LOCAL, dataApi: null } }).probes);
    expect(results.version).toMatchObject({ status: "fail", result: "This InfoPanel doesn’t have the Data API yet" });
    expect(results.version?.steps?.[0]).toBe("Install a version of InfoPanel that has the Data API, over this one. Your profiles and settings are kept.");
    expect(results.switch?.result).toBe("Skipped: this InfoPanel has no Data API");
  });

  it("fails a switch that's off with InfoPanel's own setting names", async () => {
    const { results } = await run(fake({ local: { ...LOCAL, dataApi: { enabled: false, address: "127.0.0.1", port: 3921 } } }).probes);
    expect(results.switch?.result).toBe("Off · InfoPanel ships with it off");
    expect(results.switch?.steps?.join(" ")).toContain("**Enable Data API**");
    expect(results.reachable?.result).toBe("Skipped: the Data API is off");
  });

  it("asks for a restart when the switch is on, InfoPanel runs and nothing answers, naming another app on the port", async () => {
    const { results } = await run(fake({ sources: { ok: false, timedOut: false }, owner: "nginx.exe" }).probes);
    expect(results.reachable).toMatchObject({ status: "fail", result: "No answer, though the switch is on" });
    expect(results.reachable?.actions?.[0]).toMatchObject({ kind: "restart", label: "Restart InfoPanel" });
    expect(results.reachable?.why).toContain("nginx.exe is using port 3921.");
    const own = await run(fake({ sources: { ok: false, timedOut: false }, owner: "InfoPanel.exe" }).probes);
    expect(own.results.reachable?.why).not.toContain("is using port");
  });

  it("fails sensors when there are none and skips live; warns when HWiNFO has none but plugins do", async () => {
    const none = await run(fake({ sources: { ok: true, ms: 5, sources: { plugins: [plugin("System Info", 0)], hardware: { hwinfo: 0, libre: 0 } } } }).probes);
    expect(none.results.sensors).toMatchObject({ status: "fail", result: "The Data API answered, but has no sensors" });
    expect(none.results.live?.result).toBe("Skipped: no sensors to watch");
    const noHw = await run(fake({ sources: { ok: true, ms: 5, sources: { ...SOURCES, hardware: { hwinfo: 0, libre: 0 } } } }).probes);
    expect(noHw.results.sensors).toMatchObject({ status: "warn", result: "HWiNFO: no sensors · the other plugins are fine" });
    expect(noHw.results.sensors?.chips?.[0]).toEqual({ name: "HWiNFO", icon: "hwinfo", count: 0 });
    expect(noHw.results.sensors?.steps?.[0]).toBe("HWiNFO must be running with InfoPanel. Follow InfoPanel’s own HWiNFO setup instructions.");
    expect(noHw.results.live?.status).toBe("ok");
  });

  it("warns that readings are frozen when nothing moves in 5 s", async () => {
    const { results } = await run(fake({ sensors: [snapshot(18)] }).probes);
    expect(results.live).toMatchObject({ status: "warn", result: "Frozen · no reading changed in 5 s", sample: "CPU load 18 % → 18 % → 18 %" });
  });

  it("drops what a cancelled run would have said", async () => {
    const controller = new AbortController();
    const { probes } = fake();
    const slow: Probes = { ...probes, sources: (base, signal) => { controller.abort(); return probes.sources(base, signal); } };
    const { results } = await run(slow, LOCAL_INPUT, "installed", {}, controller.signal);
    expect(results.reachable?.status).toBe("checking");
    expect(results.sensors).toBeUndefined();
    expect(results.server).toBeUndefined();
  });

  it("reruns from a row with the results before it, and reads an invalid address as one", async () => {
    const first = await run(fake({ sources: { ok: false, timedOut: false } }).probes);
    const again = await run(fake().probes, LOCAL_INPUT, "reachable", first.results);
    expect(Object.keys(again.results)).toEqual(["reachable", "sensors", "live", "server"]);
    expect(again.results.reachable?.status).toBe("ok");
    const bad = await run(fake().probes, { ...LOCAL_INPUT, address: "not an address" }, "reachable", first.results);
    expect(bad.results.reachable).toMatchObject({ status: "fail", result: "That isn’t an address Studio can use" });
  });

  it("skips InfoPanel's checks where Studio can't look (a browser), and still asks the Data API", async () => {
    const { results } = await run(fake({ local: null }).probes);
    expect(results.installed?.status).toBe("skip");
    expect(results.reachable?.status).toBe("ok");
  });

  it("reports a server that couldn't take its port", async () => {
    const { results } = await run(fake({ server: { ...SERVER, state: "port_in_use", owner: "node.exe" } }).probes);
    expect(results.server).toMatchObject({ status: "fail", result: "Port 3922 is in use by node.exe" });
  });
});

describe("runChecks with Rust Panel", () => {
  const RUST_URL = "http://127.0.0.1:39210";
  const rustInput: RunInput = { ...LOCAL_INPUT, address: RUST_URL };
  const onlyRust = (base: string): SourcesProbe => (base === RUST_URL ? { ok: true, ms: 8, sources: SOURCES } : { ok: false, timedOut: false });

  it("checks config.toml and rust-panel.exe when Rust Panel answers, and skips InfoPanel's version check", async () => {
    const { results } = await run(fake({ local: null, rust: RUST_LOCAL, index: { [RUST_URL]: RUST_INDEX }, sources: onlyRust }).probes, rustInput);
    expect(statuses(results)).toMatchObject({ installed: "ok", running: "ok", version: "skip", switch: "ok", reachable: "ok", sensors: "ok", live: "ok", server: "ok" });
    expect(results.installed?.source).toMatchObject({ backend: "rust-panel", how: "answered" });
    expect(results.installed?.result).toBe("Found · config.toml");
    expect(results.running?.details?.[0]).toEqual(["Process", "rust-panel.exe · PID 5120"]);
    expect(results.version?.result).toBe("Skipped: Rust Panel always has the Data API");
    expect(results.switch).toMatchObject({ result: "On · 127.0.0.1:39210", details: [["Read from", "config.toml"], ["Address", "127.0.0.1"], ["Port", "39210"]] });
    expect(results.reachable?.result).toBe("Rust Panel 0.3.1 answered in 8 ms · 2 plugins");
    expect(results.reachable?.identity).toMatchObject({ backend: "rust-panel", version: "0.3.1" });
  });

  it("finds Rust Panel at its default when the address set is InfoPanel's, and offers its address", async () => {
    const { probes, identified } = fake({ local: { ...LOCAL, settings: false, dataApi: null, process: null }, rust: RUST_LOCAL, index: { [RUST_URL]: RUST_INDEX }, sources: onlyRust });
    const first = await run(probes);
    expect(identified).toEqual(["http://127.0.0.1:3921", RUST_URL]);
    expect(first.results.installed?.source?.backend).toBe("rust-panel");
    // Rust Panel's own checks pass; only the address is wrong.
    expect(first.results.switch).toMatchObject({ status: "warn", result: "On, at port 39210 · Studio is set to 3921" });
    expect(first.results.reachable).toMatchObject({ status: "fail", result: "No answer at 127.0.0.1:3921 · Rust Panel 0.3.1 answers at 127.0.0.1:39210" });
    expect(first.results.reachable?.actions?.[0]).toMatchObject({ kind: "address", address: RUST_URL });
    const again = await run(probes, rustInput, "switch", first.results);
    expect(statuses(again.results)).toMatchObject({ switch: "ok", reachable: "ok" });
  });

  it("fails the switch when config.toml turns the API off, with its own key names, and skips 5", async () => {
    const rust = { ...RUST_LOCAL, api: { enabled: false, address: "127.0.0.1", port: 39210 } };
    const { results } = await run(fake({ rust, sources: { ok: false, timedOut: false } }).probes, { ...rustInput, backend: "rust-panel" });
    expect(results.switch).toMatchObject({ status: "fail", result: "Off · config.toml has `enabled = false`" });
    expect(results.switch?.steps?.[1]).toBe("Under `[api]`, set `enabled = true`.");
    expect(results.reachable?.result).toBe("Skipped: the Data API is off");
  });

  it("takes Rust Panel's defaults when config.toml leaves the keys out, or isn't there while it runs", async () => {
    const noKeys = { ...RUST_LOCAL, api: { enabled: null, address: null, port: null } };
    const keys = await run(fake({ rust: noKeys, sources: onlyRust }).probes, { ...rustInput, backend: "rust-panel" });
    expect(keys.results.switch?.result).toBe("On · 127.0.0.1:39210");
    const noFile = await run(fake({ rust: { ...RUST_LOCAL, config: false, api: null }, sources: onlyRust }).probes, { ...rustInput, backend: "rust-panel" });
    expect(noFile.results.installed?.result).toBe("Running with its defaults · no config.toml yet");
    expect(noFile.results.switch?.details?.[0]).toEqual(["Read from", "Rust Panel’s defaults (no config.toml)"]);
  });

  it("fails running when rust-panel.exe isn't, and says Rust Panel in what it skips", async () => {
    const { results } = await run(fake({ rust: { ...RUST_LOCAL, process: null }, sources: { ok: false, timedOut: false } }).probes, { ...rustInput, backend: "rust-panel" });
    expect(results.running).toMatchObject({ status: "fail", result: "Installed, but not running" });
    expect(results.running?.actions).toBeUndefined();
    expect(results.switch?.result).toBe("Skipped until Rust Panel is running");
  });

  it("fails installed when there's neither config.toml nor rust-panel.exe", async () => {
    const { results } = await run(fake({ rust: { ...RUST_LOCAL, config: false, api: null, process: null }, sources: { ok: false, timedOut: false } }).probes, { ...rustInput, backend: "rust-panel" });
    expect(results.installed).toMatchObject({ status: "fail", result: "Not found on this PC" });
    expect(results.running?.result).toBe("Skipped: Rust Panel isn’t installed");
  });

  it("names Rust Panel in the sensors and live copy", async () => {
    const noHw = await run(fake({ rust: RUST_LOCAL, index: { [RUST_URL]: RUST_INDEX }, sources: () => ({ ok: true, ms: 5, sources: { ...SOURCES, hardware: { hwinfo: 0, libre: 0 } } }) }).probes, rustInput);
    expect(noHw.results.sensors?.steps?.[0]).toBe("HWiNFO must be running with Rust Panel. Follow Rust Panel’s own HWiNFO setup instructions.");
  });

  it("gives Rust Panel's own steps for another PC on its port", async () => {
    const { results } = await run(fake({ local: null, sources: { ok: false, timedOut: true } }).probes, { mode: "remote", address: "http://192.168.1.40:39210", hardwareNeeded: true });
    expect(results.reachable?.result).toBe("No answer from 192.168.1.40:39210 after 5 s");
    expect(results.reachable?.steps?.[1]).toContain("`[api]`");
  });

  it("starts again from check 1 when an edited address answers as another app", async () => {
    const both = { "http://127.0.0.1:3921": INFOPANEL_INDEX, [RUST_URL]: RUST_INDEX };
    const sources = () => ({ ok: true, ms: 4, sources: SOURCES }) as SourcesProbe;
    const first = await run(fake({ rust: RUST_LOCAL, index: both, sources }).probes);
    expect(first.results.installed?.source?.backend).toBe("infopanel");
    const again = await run(fake({ rust: RUST_LOCAL, index: both, sources }).probes, rustInput, "reachable", first.results);
    expect(again.order[0]).toBe("installed:checking");
    expect(again.results.installed?.source?.backend).toBe("rust-panel");
    expect(again.results.version?.result).toBe("Skipped: Rust Panel always has the Data API");
  });
});

describe("chooseBackend", () => {
  const rustId = { base: "http://127.0.0.1:39210", ms: 1, identity: { backend: "rust-panel" as const, name: "Rust Panel Data API", version: "0.3.1", app: "rust-panel" } };
  const unknown = { ...rustId, identity: { backend: null, name: "Other", version: null, app: "other" } };
  it("takes the one chosen, then the one that answered, then the address's port, then what is on this PC", () => {
    expect(chooseBackend("infopanel", rustId, "", null, null)).toMatchObject({ backend: "infopanel", how: "chosen" });
    expect(chooseBackend("auto", rustId, "http://127.0.0.1:3921", LOCAL, null)).toMatchObject({ backend: "rust-panel", how: "answered" });
    expect(chooseBackend("auto", unknown, "http://10.0.0.2:39210", LOCAL, null)).toMatchObject({ backend: "rust-panel", how: "address" });
    expect(chooseBackend("auto", null, "http://127.0.0.1:4000", { ...LOCAL, settings: false, process: null }, RUST_LOCAL)).toMatchObject({ backend: "rust-panel", how: "guessed" });
    expect(chooseBackend("auto", null, "http://127.0.0.1:4000", LOCAL, RUST_LOCAL)).toMatchObject({ backend: "infopanel", how: "guessed" });
    expect(chooseBackend("auto", null, "http://127.0.0.1:4000", null, null)).toMatchObject({ backend: "infopanel", how: "guessed" });
  });
});

describe("summaries", () => {
  it("counts sensors per plugin plus HWiNFO's and LibreHardwareMonitor's", () => {
    expect(summariseSources(SOURCES)).toEqual({ count: 577, sources: [{ name: "System Info", count: 7 }, { name: "Network Info", count: 8 }], hwinfo: 562, libre: 0 });
    expect(summariseSources({ plugins: [] }).hwinfo).toBeNull();
  });

  it("counts what changed among the sampled readings, with a CPU load sample", () => {
    expect(liveness([snapshot(18), snapshot(23), snapshot(21)])).toEqual({ changed: 1, total: 2, sample: "CPU load 18 % → 23 % → 21 %" });
    expect(liveness([])).toEqual({ changed: 0, total: 0, sample: "" });
  });

  it("labels the progress", () => {
    expect(progressLabel({})).toBe("Checking 1 of 8…");
    const done = Object.fromEntries(["installed", "running", "version", "switch", "reachable", "sensors", "live", "server"].map((k) => [k, { status: "ok", result: "" }])) as Results;
    expect(progressLabel(done)).toBe("All checks passed");
    expect(progressLabel({ ...done, live: { status: "warn", result: "" } })).toBe("1 warning");
    expect(progressLabel({ ...done, reachable: { status: "fail", result: "" } })).toBe("1 failed · carry on without live data, or fix and check again");
  });
});

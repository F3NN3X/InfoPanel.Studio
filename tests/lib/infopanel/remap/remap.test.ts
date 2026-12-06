import { describe, expect, it } from "vitest";
import { parseDisplayItemsXml } from "@/lib/infopanel/parse.ts";
import { buildCatalog } from "@/lib/infopanel/sensors.ts";
import {
  candidateReason,
  confirmAll,
  filterCounts,
  groupBindings,
  inFilter,
  indexCatalog,
  leaveUnresolved,
  needsAttention,
  remapRows,
  resolveAll,
  resolveGroup,
  search,
  statusOf,
  suggest,
  withChoice,
} from "@/lib/infopanel/remap/remap.ts";

const item = (type: string, fields: Record<string, string | number> = {}) =>
  `<DisplayItem xsi:type="${type}DisplayItem">${Object.entries(fields)
    .map(([k, v]) => `<${k}>${v}</${k}>`)
    .join("")}</DisplayItem>`;
const parse = (body: string) =>
  parseDisplayItemsXml('<ArrayOfDisplayItem xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' + body + "</ArrayOfDisplayItem>").items;
const libre = (name: string, id: string) => ({ SensorType: "Libre", SensorName: name, LibreSensorId: id });
const plugin = (name: string, id: string) => ({ SensorType: "Plugin", SensorName: name, PluginSensorId: id });

// Shaped like the live Data API: Libre names are "<hardware> <sensor>".
const index = indexCatalog(
  buildCatalog({
    "libre.rtx_gpu_core": { value: 34, unit: "°C", name: "NVIDIA GeForce RTX 5090 GPU Core", ref: "libre:/gpu-nvidia/0/temperature/0" },
    "libre.rtx_gpu_core_load": { value: 14, unit: "%", name: "NVIDIA GeForce RTX 5090 GPU Core", ref: "libre:/gpu-nvidia/0/load/0" },
    "libre.rtx_gpu_hot_spot": { value: 40, unit: "°C", name: "NVIDIA GeForce RTX 5090 GPU Hot Spot", ref: "libre:/gpu-nvidia/0/temperature/2" },
    "libre.ryzen_cpu_total": { value: 19, unit: "%", name: "AMD Ryzen 9 9950X3D CPU Total", ref: "libre:/amdcpu/0/load/0" },
    "libre.nct_fan_1": { value: 900, unit: "RPM", name: "Nuvoton NCT6701D Fan #1", ref: "libre:/lpc/nct6701d/0/fan/0" },
    "libre.nct_fan_2": { value: 1200, unit: "RPM", name: "Nuvoton NCT6701D Fan #2", ref: "libre:/lpc/nct6701d/0/fan/1" },
    "plugins.network-info-plugin.{b}.ipv4-0": { text: "10.0.0.2", name: "Ethernet · IPv4", ref: "plugin:/network-info-plugin/{B}/ipv4-0" },
    "plugins.fps-plugin.fps.fps": { value: 144, unit: "FPS", ref: "plugin:/fps-plugin/fps/fps" },
  }),
);

describe("groupBindings", () => {
  it("groups items reading the same sensor, nested ones included, with tree paths", () => {
    const items = parse(
      item("Sensor", libre("GPU Core", "/gpu-amd/2/temperature/0")) +
        item("Group", {}).replace("</DisplayItem>", "<DisplayItems>" + item("Bar", libre("GPU Core", "/gpu-amd/2/temperature/0")) + "</DisplayItems></DisplayItem>") +
        item("Sensor", libre("GPU Core", "/gpu-amd/2/load/0")) +
        item("Text"),
    );
    const groups = groupBindings(items);
    expect(groups.map((g) => [g.ref, g.paths])).toEqual([
      ["libre:/gpu-amd/2/temperature/0", ["0", "1.0"]],
      ["libre:/gpu-amd/2/load/0", ["2"]],
    ]);
  });

  it("keeps HWiNFO items with different names apart even without ids", () => {
    const items = parse(item("Sensor", { SensorType: "HwInfo", SensorName: "A" }) + item("Sensor", { SensorType: "HwInfo", SensorName: "B" }));
    expect(groupBindings(items)).toHaveLength(2);
  });
});

describe("suggest", () => {
  const [gpuTemp, gpuLoad, fan, ipv4, cpuTotal] = groupBindings(
    parse(
      item("Sensor", libre("GPU Core", "/gpu-amd/2/temperature/0")) +
        item("Sensor", libre("GPU Core", "/gpu-amd/2/load/0")) +
        item("Sensor", libre("CPU Fan", "/lpc/nct6687dr/0/fan/0")) +
        item("Sensor", plugin("IPv4 Address", "/network-info-plugin/{25B4}/ipv4-0")) +
        item("Sensor", libre("CPU Total", "/intelcpu/0/load/0")),
    ),
  );

  it("only offers Libre readings of the same type, same hardware family and name first", () => {
    const s = suggest(gpuTemp, index);
    expect(s[0]).toMatchObject({ key: "libre.rtx_gpu_core", strong: true });
    expect(s.map((c) => c.key)).not.toContain("libre.rtx_gpu_core_load");
    expect(suggest(gpuLoad, index)[0]).toMatchObject({ key: "libre.rtx_gpu_core_load", strong: true });
    // An Intel CPU's load maps to an AMD CPU's: same family, same type, same name.
    expect(suggest(cpuTotal, index)[0]).toMatchObject({ key: "libre.ryzen_cpu_total", strong: true });
  });

  it("is weak when several candidates fit equally", () => {
    const s = suggest(fan, index);
    expect(s.map((c) => c.key).slice(0, 2)).toEqual(["libre.nct_fan_1", "libre.nct_fan_2"]);
    expect(s.every((c) => !c.strong)).toBe(true);
  });

  it("matches a plugin reading across instances (another network adapter)", () => {
    expect(suggest(ipv4, index)[0]).toMatchObject({ key: "plugins.network-info-plugin.{b}.ipv4-0", strong: true });
  });

  it("follows a renamed plugin by its reading id and name, and only then", () => {
    const renamed = indexCatalog(
      buildCatalog({
        "plugins.InfoPanel.RTSS.rtss.fps": { value: 144, name: "RTSS · Frames Per Second", ref: "plugin:/InfoPanel.RTSS/rtss/fps" },
        "plugins.InfoPanel.RTSS.rtss.1% low fps": { value: 90, name: "RTSS · 1% Low FPS", ref: "plugin:/InfoPanel.RTSS/rtss/1% low fps" },
        "plugins.clock-plugin.clock.second": { value: 12, name: "Clock · Second", ref: "plugin:/clock-plugin/clock/second" },
      }),
    );
    const [fps, low, title] = groupBindings(
      parse(
        item("Sensor", plugin("Frames Per Second", "/fps-plugin/fps/fps")) +
          item("Sensor", plugin("1% Low Frames Per Second", "/fps-plugin/fps/1% low fps")) +
          item("Sensor", plugin("Frames Per Second", "/fps-plugin/fps/average")),
      ),
    );
    const [best] = suggest(fps, renamed);
    expect(best).toMatchObject({ key: "plugins.InfoPanel.RTSS.rtss.fps", strong: true });
    expect(candidateReason(fps, best)).toBe("Strong · same reading and name");
    expect(resolveGroup(fps, renamed, new Map())).toEqual({ key: "plugins.InfoPanel.RTSS.rtss.fps", via: "suggested" });
    // Same reading id but another name, or the same name on another reading: offered, not pre-filled.
    expect(suggest(low, renamed)[0]).toMatchObject({ key: "plugins.InfoPanel.RTSS.rtss.1% low fps", strong: false });
    expect(resolveGroup(low, renamed, new Map())).toBeNull();
    expect(resolveGroup(title, renamed, new Map())).toBeNull();
  });

  it("prefers the plugin's own reading to the same reading of another plugin", () => {
    const both = indexCatalog(
      buildCatalog({
        "plugins.yr-weather-plugin.oslo-norway.weather": { text: "Rain", name: "Oslo, Norway · Weather", ref: "plugin:/yr-weather-plugin/oslo-norway/weather" },
        "plugins.weather-plugin.weather.weather": { text: "Sun", name: "Weather", ref: "plugin:/weather-plugin/weather/weather" },
      }),
    );
    const [weather] = groupBindings(parse(item("Sensor", plugin("Weather", "/yr-weather-plugin/oslo/weather"))));
    expect(suggest(weather, both).filter((c) => c.strong)).toHaveLength(2);
    expect(resolveGroup(weather, both, new Map())).toEqual({ key: "plugins.yr-weather-plugin.oslo-norway.weather", via: "suggested" });
  });
});

describe("resolve", () => {
  const groups = groupBindings(
    parse(
      item("Sensor", libre("GPU Core", "/gpu-nvidia/0/temperature/0")) +
        item("Sensor", libre("GPU Core", "/gpu-amd/2/temperature/0")) +
        item("Sensor", libre("CPU Fan", "/lpc/nct6687dr/0/fan/0")),
    ),
  );
  const [exact, other, fan] = groups;

  it("prefers the user's choice, then the exact ref, then a unique strong suggestion", () => {
    const none = new Map<string, string>();
    expect(resolveGroup(exact, index, none)).toEqual({ key: "libre.rtx_gpu_core", via: "ref" });
    expect(resolveGroup(other, index, none)).toEqual({ key: "libre.rtx_gpu_core", via: "suggested" });
    expect(resolveGroup(fan, index, none)).toBeNull();
    const chosen = new Map([[fan.id, "libre.nct_fan_2"], [other.id, ""]]);
    expect(resolveGroup(fan, index, chosen)).toEqual({ key: "libre.nct_fan_2", via: "chosen" });
    expect(resolveGroup(other, index, chosen)).toBeNull();
  });

  it("reports which groups still need a look", () => {
    const overrides = new Map([[exact.id, ""]]);
    const resolved = resolveAll(groups, index, overrides);
    const statuses = groups.map((g) => statusOf(g, resolved.get(g.id) ?? null, overrides));
    expect(statuses).toEqual(["unbound", "suggested", "unresolved"]);
    expect(statuses.map(needsAttention)).toEqual([false, true, true]);
  });
});

describe("search", () => {
  it("needs every word, in the key, name or ref", () => {
    expect(search(index, "gpu temperature/2")).toEqual(["libre.rtx_gpu_hot_spot"]);
    expect(search(index, "FAN nuvoton")).toEqual(["libre.nct_fan_1", "libre.nct_fan_2"]);
    expect(search(index, "nothing like this")).toEqual([]);
  });

  it("puts what suits the group first", () => {
    const [load] = groupBindings(parse(item("Sensor", libre("GPU Core", "/gpu-amd/0/load/0"))));
    expect(search(index, "gpu core")).toEqual(["libre.rtx_gpu_core", "libre.rtx_gpu_core_load"]);
    expect(search(index, "gpu core", 50, load)).toEqual(["libre.rtx_gpu_core_load", "libre.rtx_gpu_core"]);
  });
});

describe("an imported InfoPanel RTSS or PresentMon reading on Rust Panel's Data API", () => {
  const RP = "plugins.RustPanel.RTSS.rtss.";
  const RPF = "plugins.RustPanel.FPS.fps.";
  const rust = indexCatalog(
    buildCatalog({
      [`${RP}fps`]: { value: 144, name: "RTSS · FPS", ref: "plugin:/RustPanel.RTSS/rtss/fps" },
      [`${RP}fps-low-1`]: { value: 90, name: "RTSS · 1% Low FPS", ref: "plugin:/RustPanel.RTSS/rtss/fps-low-1" },
      [`${RP}frametime`]: { value: 7, unit: "ms", name: "RTSS · Frame Time", ref: "plugin:/RustPanel.RTSS/rtss/frametime" },
      [`${RP}fps-low-0.1`]: { value: 60, name: "RTSS · 0.1% Low FPS", ref: "plugin:/RustPanel.RTSS/rtss/fps-low-0.1" },
      [`${RPF}fps-low-0.1`]: { value: 50, name: "PresentMon · 0.1% Low FPS", ref: "plugin:/RustPanel.FPS/fps/fps-low-0.1" },
    }),
  );
  const [fps, low, frame, benchmark, pmLow] = groupBindings(
    parse(
      item("Sensor", plugin("Frames Per Second", "/InfoPanel.RTSS/rtss/fps")) +
        item("Sensor", plugin("1% Low FPS", "/InfoPanel.RTSS/rtss/1% low fps")) +
        item("Sensor", plugin("Current Frame Time", "/InfoPanel.RTSS/rtss/current frame time")) +
        item("Sensor", plugin("Benchmark Mode", "/InfoPanel.RTSS/rtss/benchmark-mode")) +
        item("Sensor", plugin("0.1% Low", "/fps-plugin/fps/0.1% low")),
    ),
  );

  it("maps to the same reading of Rust Panel's plugin of the same family, as an exact match", () => {
    expect(resolveGroup(fps, rust, new Map())).toEqual({ key: `${RP}fps`, via: "plugin-key" });
    expect(resolveGroup(low, rust, new Map())).toEqual({ key: `${RP}fps-low-1`, via: "plugin-key" });
    expect(resolveGroup(frame, rust, new Map())).toEqual({ key: `${RP}frametime`, via: "plugin-key" });
    expect(resolveGroup(pmLow, rust, new Map())).toEqual({ key: `${RPF}fps-low-0.1`, via: "plugin-key" });
    expect(statusOf(fps, resolveGroup(fps, rust, new Map()), new Map())).toBe("exact");
  });

  it("leaves a reading Rust Panel dropped unresolved", () => {
    expect(resolveGroup(benchmark, rust, new Map())).toBeNull();
  });

  it("keeps the InfoPanel key when the Data API has it", () => {
    const both = indexCatalog(buildCatalog({ ...rust.catalog.sensors, "plugins.InfoPanel.RTSS.rtss.fps": { value: 60, ref: "plugin:/InfoPanel.RTSS/rtss/fps" } }));
    expect(resolveGroup(fps, both, new Map())).toEqual({ key: "plugins.InfoPanel.RTSS.rtss.fps", via: "ref" });
  });
});

describe("the remap panel's rows", () => {
  const items = parse(
    item("Sensor", plugin("FPS", "/fps-plugin/fps/fps")) +
      item("Sensor", libre("GPU Core", "/gpu-amd/0/temperature/0")) +
      item("Sensor", libre("Nothing like it", "/nvme/0/data/9")) +
      item("Sensor", plugin("Gone", "/gone-plugin/x/y")),
  );
  const groups = groupBindings(items);
  const [fps, gpu, none, gone] = groups.map((g) => g.id);

  it("states each group: Matched, Check, Unresolved; Confirmed when the user accepts the automatic key", () => {
    const rows = remapRows(groups, index, resolveAll(groups, index, new Map()), new Map());
    expect(rows.map((r) => r.state)).toEqual(["matched", "check", "unresolved", "unresolved"]);
    const confirmed = confirmAll(rows, new Map());
    expect(confirmed).toEqual(new Map([[gpu, rows[1].match!.key]]));
    const after = remapRows(groups, index, resolveAll(groups, index, confirmed), confirmed);
    expect(after.map((r) => r.state)).toEqual(["matched", "confirmed", "unresolved", "unresolved"]);
  });

  it("a different key is Your choice, '' is Left unbound, and both count as done", () => {
    const overrides = withChoice(withChoice(new Map(), none, "libre.nct_fan_1"), gone, "");
    const rows = remapRows(groups, index, resolveAll(groups, index, overrides), overrides);
    expect(rows.map((r) => r.state)).toEqual(["matched", "check", "chosen", "unbound"]);
    expect(filterCounts(rows)).toEqual({ all: 4, check: 1, unresolved: 0, done: 3 });
    expect(rows.filter((r) => inFilter(r.state, "done")).map((r) => r.group.id)).toEqual([fps, none, gone]);
    expect(withChoice(overrides, none, null)).toEqual(new Map([[gone, ""]]));
  });

  it("leaves every Unresolved row unbound in one change, keeping the other choices", () => {
    const rows = remapRows(groups, index, resolveAll(groups, index, new Map()), new Map());
    const left = leaveUnresolved(rows, new Map([[gpu, "libre.rtx_gpu_core"]]));
    expect(left).toEqual(new Map([[gpu, "libre.rtx_gpu_core"], [none, ""], [gone, ""]]));
    const after = remapRows(groups, index, resolveAll(groups, index, left), left);
    expect(filterCounts(after)).toEqual({ all: 4, check: 0, unresolved: 0, done: 4 });
  });

  it("explains a candidate in a few words", () => {
    const g = groups[1];
    const [best] = suggest(g, index);
    expect(candidateReason(g, best)).toBe(best.strong ? "Strong · same reading type and name" : best.score >= 4 ? "Same reading type" : "Similar name");
    expect(candidateReason(groups[0], { key: "k", score: 1, strong: true })).toBe("Strong · same plugin and reading");
    expect(candidateReason(g, { key: "k", score: 1, strong: false })).toBe("Similar name");
  });
});

describe("an imported InfoPanel audio-level-meter reading on Rust Panel's Data API", () => {
  const RP = "plugins.RustPanel.AudioMeter.";
  const rust = indexCatalog(
    buildCatalog({
      [`${RP}default-output.level`]: { value: 50, unit: "%", name: "Default output · Level", ref: "plugin:/RustPanel.AudioMeter/default-output/level" },
      [`${RP}default-output.peak-db`]: { value: -20, unit: "dB", name: "Default output · Peak", ref: "plugin:/RustPanel.AudioMeter/default-output/peak-db" },
      [`${RP}out-1a2b3c4d.left`]: { value: 30, unit: "%", name: "Output · Left channel", ref: "plugin:/RustPanel.AudioMeter/out-1a2b3c4d/left" },
    }),
  );
  const [level, peak, left, other] = groupBindings(
    parse(
      item("Sensor", plugin("Level", "/audio-level-meter/default-audio/audio-level")) +
        item("Sensor", plugin("Peak", "/audio-level-meter/default-audio/peak-level")) +
        item("Sensor", plugin("Left", "/audio-level-meter/audio-meter-0-0-0-00000000-1a2b3c4d-62a0-43d7-98d5-8b227c5ac3ce/left-channel")) +
        item("Sensor", plugin("Left", "/audio-level-meter/audio-meter-0-0-0-00000000-ffffffff-62a0-43d7-98d5-8b227c5ac3ce/left-channel")),
    ),
  );

  it("maps to the same reading in the same unit, as an exact match", () => {
    expect(resolveGroup(level, rust, new Map())).toEqual({ key: `${RP}default-output.level`, via: "plugin-key" });
    expect(resolveGroup(peak, rust, new Map())).toEqual({ key: `${RP}default-output.peak-db`, via: "plugin-key" });
    expect(resolveGroup(left, rust, new Map())).toEqual({ key: `${RP}out-1a2b3c4d.left`, via: "plugin-key" });
    expect(statusOf(level, resolveGroup(level, rust, new Map()), new Map())).toBe("exact");
  });

  it("leaves a device the Data API doesn't have unresolved, and keeps the old key when it is there", () => {
    expect(resolveGroup(other, rust, new Map())).toBeNull();
    const both = indexCatalog(buildCatalog({ ...rust.catalog.sensors, "plugins.audio-level-meter.default-audio.audio-level": { value: 9, ref: "plugin:/audio-level-meter/default-audio/audio-level" } }));
    expect(resolveGroup(level, both, new Map())).toEqual({ key: "plugins.audio-level-meter.default-audio.audio-level", via: "ref" });
  });
});

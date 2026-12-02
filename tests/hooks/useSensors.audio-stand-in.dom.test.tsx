// @vitest-environment happy-dom
// An audio screen (bound to, or reading, the audio-level-meter) opens Rust Panel's AudioMeter stream too, on Rust Panel only:
// the slow stream of useSensors and the 100 ms stream of useFastSensors.
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useFastSensors, useSensors } from "@/hooks/useSensors";

const mocks = vi.hoisted(() => ({
  retain: vi.fn((_prefixes: readonly string[] | null) => () => {}),
  retainFast: vi.fn((_prefix: string) => () => {}),
  asked: vi.fn(),
  backend: "rust-panel" as "rust-panel" | "infopanel",
}));
vi.mock("@/lib/sensor-store", () => ({ sensorStore: { retain: mocks.retain, retainFast: mocks.retainFast, subscribe: () => () => {}, getValues: () => ({}) } }));
vi.mock("@/lib/use-data-source", () => ({
  useDataSource: (enabled: boolean) => {
    mocks.asked(enabled);
    return enabled ? { ok: true, ms: 1, identity: { backend: mocks.backend, name: "", version: null, app: null } } : undefined;
  },
}));

const RP = "plugins.RustPanel.AudioMeter.";
const IP = "plugins.audio-level-meter.";
const fastPrefixes = () => mocks.retainFast.mock.calls.map((c) => c[0]).sort();

afterEach(() => {
  mocks.retain.mockClear();
  mocks.retainFast.mockClear();
  mocks.asked.mockClear();
});

describe("useSensors with an audio-level-meter prefix", () => {
  it("on Rust Panel also keeps AudioMeter's stream open", () => {
    mocks.backend = "rust-panel";
    renderHook(() => useSensors([IP, "libre."]));
    expect(mocks.retain.mock.calls.at(-1)?.[0]).toEqual([IP, "libre.", RP]);
  });

  it("on InfoPanel opens nothing new", () => {
    mocks.backend = "infopanel";
    renderHook(() => useSensors([IP, "libre."]));
    expect(mocks.retain.mock.calls.at(-1)?.[0]).toEqual([IP, "libre."]);
  });
});

describe("useFastSensors", () => {
  it("on Rust Panel keeps two fast streams: the old prefix and AudioMeter's", () => {
    mocks.backend = "rust-panel";
    renderHook(() => useFastSensors(IP));
    expect(fastPrefixes()).toEqual([RP, IP]);
  });

  it("on InfoPanel keeps one", () => {
    mocks.backend = "infopanel";
    renderHook(() => useFastSensors(IP));
    expect(fastPrefixes()).toEqual([IP]);
  });

  it("asks nothing and opens nothing for none, and releases on unmount", () => {
    mocks.backend = "rust-panel";
    const release = vi.fn();
    mocks.retainFast.mockImplementation(() => release);
    const { unmount } = renderHook(() => useFastSensors(null));
    expect(mocks.asked).toHaveBeenLastCalledWith(false);
    expect(mocks.retainFast).not.toHaveBeenCalled();
    renderHook(() => useFastSensors(IP)).unmount();
    expect(release).toHaveBeenCalledTimes(2);
    unmount();
  });
});

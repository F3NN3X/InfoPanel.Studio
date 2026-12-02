// @vitest-environment happy-dom
// A screen bound to an InfoPanel RTSS or PresentMon key opens Rust Panel's RTSS stream too, on Rust Panel only.
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSensors } from "@/hooks/useSensors";

const mocks = vi.hoisted(() => ({
  retain: vi.fn((_prefixes: readonly string[] | null) => () => {}),
  asked: vi.fn(),
  backend: "rust-panel" as "rust-panel" | "infopanel",
}));
vi.mock("@/lib/sensor-store", () => ({ sensorStore: { retain: mocks.retain, subscribe: () => () => {}, getValues: () => ({}) } }));
vi.mock("@/lib/use-data-source", () => ({
  useDataSource: (enabled: boolean) => {
    mocks.asked(enabled);
    return enabled ? { ok: true, ms: 1, identity: { backend: mocks.backend, name: "", version: null, app: null } } : undefined;
  },
}));

const RP = "plugins.RustPanel.RTSS.rtss.";
const IP = "plugins.InfoPanel.RTSS.rtss.";
const lastRetained = () => mocks.retain.mock.calls.at(-1)?.[0];

afterEach(() => {
  mocks.retain.mockClear();
  mocks.asked.mockClear();
});

describe("useSensors with a key of InfoPanel's RTSS", () => {
  it("on Rust Panel also keeps its RTSS stream open", () => {
    mocks.backend = "rust-panel";
    renderHook(() => useSensors([`${IP}fps`, "libre."]));
    expect(lastRetained()).toEqual([`${IP}fps`, "libre.", RP]);
  });

  it("on InfoPanel opens nothing new", () => {
    mocks.backend = "infopanel";
    renderHook(() => useSensors([`${IP}fps`, "libre."]));
    expect(lastRetained()).toEqual([`${IP}fps`, "libre."]);
  });

  it("asks which app answers only for a list that names such a key", () => {
    mocks.backend = "rust-panel";
    renderHook(() => useSensors(["libre.", "system."]));
    expect(mocks.asked).toHaveBeenLastCalledWith(false);
    expect(lastRetained()).toEqual(["libre.", "system."]);
  });
});

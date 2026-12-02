import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_AUDIO, type AudioState, type WavelinkStatus } from "@/lib/audio-control";
import { wavelink } from "@/lib/wavelink";
import { modules } from "@/modules";
import { fixtureSensors } from "@/widgets/__fixtures__";
import { wavelinkAudio } from "@/widgets/__fixtures__/wavelink";
import { renderModule } from "@/widgets/test-render";

// Wave Link without its plugin: every widget below renders with no `plugins.wavelink-plugin.*` key anywhere in the sensors,
// from the dashboard server's own state alone.

let STATUS: WavelinkStatus = "absent";
vi.mock("@/lib/audio-control", async (orig) => {
  const real = await orig<typeof import("@/lib/audio-control")>();
  return { ...real, useAudio: (): AudioState => ({ ...real.EMPTY_AUDIO, wavelink: { ...real.EMPTY_AUDIO.wavelink, status: STATUS } }) };
});

const module = (id: string) => modules.find((m) => m.id === id)!;
// The widget fixtures' sensors, less anything the Wave Link plugin would have sent.
const NO_PLUGIN = Object.fromEntries(Object.entries(fixtureSensors()).filter(([key]) => !key.startsWith("plugins.wavelink-plugin.")));

describe("Service Health's Wave Link row", () => {
  const row = (status: WavelinkStatus) => {
    STATUS = status;
    return renderModule(module("ServiceHealth"), { healthLayout: "pills" }, NO_PLUGIN);
  };

  it("says what the server's own connection says, with no plugin key to read", () => {
    expect(row("up")).toMatch(/Wave Link<span[^>]*>up</);
    expect(row("connecting")).toContain("not answering");
    expect(row("absent")).toContain("not running");
  });

  it("counts Wave Link as online only when it is up", () => {
    const count = (html: string) => Number(/(\d+)\/(\d+)/.exec(html.replace(/<[^>]+>/g, " "))?.[1]);
    expect(count(row("up"))).toBe(count(row("absent")) + 1);
    expect(count(row("connecting"))).toBe(count(row("absent")));
  });
});

describe("Volume Mixer's Wave Link status", () => {
  it("follows the server's connection, not a plugin key", () => {
    STATUS = "up";
    const up = renderModule(module("VolumeMixer"), {}, NO_PLUGIN);
    STATUS = "connecting";
    const connecting = renderModule(module("VolumeMixer"), {}, NO_PLUGIN);
    STATUS = "absent";
    const absent = renderModule(module("VolumeMixer"), {}, NO_PLUGIN);
    expect(up).not.toBe(absent);
    expect(connecting).toBe(absent);
  });
});

describe("the Wave Link widget on the server's streams", () => {
  const sources: { url: string; onmessage: ((e: { data: string }) => void) | null }[] = [];
  beforeEach(() => {
    sources.length = 0;
    vi.stubGlobal(
      "EventSource",
      class {
        static CLOSED = 2;
        readyState = 1;
        onmessage: ((e: { data: string }) => void) | null = null;
        constructor(public url: string) {
          sources.push(this);
        }
        close() {}
      }
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("draws the channels and mixes from the audio state, and an empty state once Wave Link is gone", () => {
    const off = wavelink.subscribeState(() => {});
    const stream = sources.find((s) => s.url === "/events/audio")!;
    expect(renderModule(module("WaveLink"), {}, NO_PLUGIN)).not.toContain("Music");

    stream.onmessage?.({ data: JSON.stringify({ windows: { available: false }, wavelink: wavelinkAudio() }) });
    const html = renderModule(module("WaveLink"), {}, NO_PLUGIN);
    expect(html).toContain("Music");
    expect(html).toContain(`v${wavelinkAudio().appVersion}`);

    stream.onmessage?.({ data: JSON.stringify({ windows: { available: false }, wavelink: EMPTY_AUDIO.wavelink }) });
    expect(renderModule(module("WaveLink"), {}, NO_PLUGIN)).not.toContain("Music");
    off();
  });
});

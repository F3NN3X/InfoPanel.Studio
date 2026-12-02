import { describe, expect, it, vi } from "vitest";
import {
  BACKENDS,
  backendAt,
  candidates,
  detect,
  identify,
  identityLabel,
  joinAddress,
  presetOf,
  PRESETS,
  presetUrl,
  probeIdentity,
  splitAddress,
  validPort,
  type IdentityProbe,
} from "@/lib/data-source";

const RUST = { name: "Rust Panel Data API", app: "rust-panel", version: "0.3.1", endpoints: ["/api", "/api/sensors"] };
const INFOPANEL = { name: "InfoPanel Data API", endpoints: ["/api", "/api/sensors"] };

describe("identify", () => {
  it("reads Rust Panel's answer with its version", () => {
    const id = identify(RUST);
    expect(id).toEqual({ backend: "rust-panel", name: "Rust Panel Data API", version: "0.3.1", app: "rust-panel" });
    expect(id && identityLabel(id)).toBe("Rust Panel 0.3.1");
  });

  it("reads InfoPanel's answer", () => {
    const id = identify(INFOPANEL);
    expect(id).toEqual({ backend: "infopanel", name: "InfoPanel Data API", version: null, app: null });
    expect(id && identityLabel(id)).toBe("InfoPanel");
  });

  it("takes a missing app field as InfoPanel, whatever the name", () => {
    expect(identify({ name: "Something", endpoints: [] })?.backend).toBe("infopanel");
    expect(identify({ endpoints: [] })).toMatchObject({ backend: "infopanel", name: "InfoPanel Data API" });
    expect(identify({ name: "X", app: "", endpoints: [] })?.backend).toBe("infopanel");
  });

  it("knows the app case-insensitively, and names one it doesn't know", () => {
    expect(identify({ ...RUST, app: "Rust-Panel" })?.backend).toBe("rust-panel");
    const other = identify({ name: "Other Data API", app: "other", version: "2.0" });
    expect(other).toMatchObject({ backend: null, app: "other" });
    expect(other && identityLabel(other)).toBe("Other Data API 2.0");
  });

  it("refuses what isn't a Data API's index", () => {
    for (const v of [null, undefined, "InfoPanel", 3921, [], {}, { hello: 1 }]) expect(identify(v)).toBeNull();
  });
});

const answer = (status: number, body: unknown) => vi.fn(async () => ({ status, json: async () => body }) as unknown as Response);

describe("probeIdentity", () => {
  it("asks {base}/api and reads Rust Panel", async () => {
    const fetchImpl = answer(200, RUST);
    let t = 0;
    const p = await probeIdentity("http://127.0.0.1:39210", { fetchImpl, now: () => (t += 7) });
    expect(p).toEqual({ ok: true, ms: 7, identity: expect.objectContaining({ backend: "rust-panel", version: "0.3.1" }) });
    expect(fetchImpl).toHaveBeenCalledWith("http://127.0.0.1:39210/api", expect.objectContaining({ cache: "no-store" }));
  });

  it("reads InfoPanel, with no app field", async () => {
    const p = await probeIdentity("http://127.0.0.1:3921", { fetchImpl: answer(200, INFOPANEL) });
    expect(p.ok && p.identity.backend).toBe("infopanel");
  });

  it("is no answer when unreachable, not 200, not JSON or not an index", async () => {
    const refused = vi.fn(async () => Promise.reject(new TypeError("Failed to fetch")));
    expect(await probeIdentity("http://x", { fetchImpl: refused as unknown as typeof fetch })).toEqual({ ok: false, timedOut: false });
    expect(await probeIdentity("http://x", { fetchImpl: answer(503, RUST) })).toEqual({ ok: false, timedOut: false });
    expect(await probeIdentity("http://x", { fetchImpl: answer(200, { hello: 1 }) })).toEqual({ ok: false, timedOut: false });
    const notJson = vi.fn(async () => ({ status: 200, json: async () => Promise.reject(new SyntaxError("x")) }) as unknown as Response);
    expect(await probeIdentity("http://x", { fetchImpl: notJson })).toEqual({ ok: false, timedOut: false });
  });

  it("says when it timed out, and rethrows a cancel", async () => {
    const timeout = vi.fn(async () => Promise.reject(new DOMException("t", "TimeoutError")));
    expect(await probeIdentity("http://x", { fetchImpl: timeout as unknown as typeof fetch })).toEqual({ ok: false, timedOut: true });
    const controller = new AbortController();
    controller.abort();
    const aborted = vi.fn(async () => Promise.reject(new DOMException("a", "AbortError")));
    await expect(probeIdentity("http://x", { signal: controller.signal, fetchImpl: aborted as unknown as typeof fetch })).rejects.toThrow();
  });
});

describe("detect", () => {
  const probeFrom = (answers: Record<string, unknown>) => {
    const asked: string[] = [];
    const probe = async (base: string): Promise<IdentityProbe> => {
      asked.push(base);
      const id = identify(answers[base]);
      return id ? { ok: true, ms: 3, identity: id } : { ok: false, timedOut: false };
    };
    return { probe, asked };
  };

  it("asks the address set, then InfoPanel's default, then Rust Panel's, each once", async () => {
    expect(candidates("http://192.168.1.40:3921/")).toEqual(["http://192.168.1.40:3921", BACKENDS.infopanel.url, BACKENDS["rust-panel"].url]);
    expect(candidates("http://localhost:39210")).toEqual(["http://localhost:39210", BACKENDS.infopanel.url]);
    expect(candidates("garbage")).toEqual([BACKENDS.infopanel.url, BACKENDS["rust-panel"].url]);
    const { probe, asked } = probeFrom({});
    expect(await detect("http://127.0.0.1:3930", probe)).toBeNull();
    expect(asked).toEqual(["http://127.0.0.1:3930", "http://127.0.0.1:3921", "http://127.0.0.1:39210"]);
  });

  it("stops at the first that answers: the address set wins over a default", async () => {
    const { probe, asked } = probeFrom({ "http://127.0.0.1:3930": INFOPANEL, "http://127.0.0.1:39210": RUST });
    expect(await detect("http://127.0.0.1:3930", probe)).toMatchObject({ base: "http://127.0.0.1:3930", identity: { backend: "infopanel" } });
    expect(asked).toHaveLength(1);
  });

  it("finds Rust Panel at its default when InfoPanel's address doesn't answer", async () => {
    const { probe } = probeFrom({ "http://127.0.0.1:39210": RUST });
    expect(await detect(BACKENDS.infopanel.url, probe)).toMatchObject({ base: "http://127.0.0.1:39210", identity: { backend: "rust-panel", version: "0.3.1" } });
  });

  it("asks only the address set for another PC", async () => {
    const { probe, asked } = probeFrom({ "http://127.0.0.1:39210": RUST });
    expect(await detect("http://192.168.1.40:3921", probe, { onlySet: true })).toBeNull();
    expect(asked).toEqual(["http://192.168.1.40:3921"]);
  });
});

describe("presets", () => {
  it("offers InfoPanel, Rust Panel and custom", () => {
    expect(PRESETS.map((p) => p.label)).toEqual(["InfoPanel (3921)", "Rust Panel (39210)", "Custom"]);
    expect(presetUrl("infopanel")).toBe("http://127.0.0.1:3921");
    expect(presetUrl("rust-panel")).toBe("http://127.0.0.1:39210");
    expect(presetUrl("custom")).toBeNull();
  });

  it("reads a default address as its preset, on any loopback spelling, and anything else as custom", () => {
    expect(presetOf("http://127.0.0.1:3921")).toBe("infopanel");
    expect(presetOf("http://localhost:3921/")).toBe("infopanel");
    expect(presetOf("http://127.0.0.1:39210")).toBe("rust-panel");
    expect(presetOf("http://127.0.0.1:3930")).toBe("custom");
    expect(presetOf("http://192.168.1.40:39210")).toBe("custom");
    expect(presetOf("nonsense")).toBe("custom");
    expect(backendAt("http://localhost:39210")).toBe("rust-panel");
  });

  it("splits an address into host and port and joins them back", () => {
    expect(splitAddress("http://127.0.0.1:39210/")).toEqual({ scheme: "http", host: "127.0.0.1", port: "39210", path: "" });
    expect(splitAddress("https://panel.lan/data")).toEqual({ scheme: "https", host: "panel.lan", port: "", path: "/data" });
    expect(splitAddress("ftp://x")).toBeNull();
    expect(joinAddress("192.168.1.40", "39210")).toBe("http://192.168.1.40:39210");
    expect(joinAddress(" panel.lan ", "", "https", "/data")).toBe("https://panel.lan/data");
    expect(joinAddress("::1", "3921")).toBe("http://[::1]:3921");
  });

  it("refuses an empty host and a port outside 1 to 65535", () => {
    expect(joinAddress("", "3921")).toBeNull();
    expect(joinAddress("a b", "3921")).toBeNull();
    expect(joinAddress("host", "0")).toBeNull();
    expect(joinAddress("host", "65536")).toBeNull();
    expect(joinAddress("host", "39a")).toBeNull();
    expect(validPort("65535") && validPort("1")).toBe(true);
    expect(validPort("") || validPort("-1")).toBe(false);
  });
});

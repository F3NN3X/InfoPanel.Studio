// Backend detection against real HTTP: the mock Data API (tools/mock-data-api.mjs) as Rust Panel, as InfoPanel, and a
// port where nothing listens.
import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { detect, probeIdentity } from "@/lib/data-source";
import { startMockDataApi } from "../../tools/mock-data-api.mjs";

let rust: { base: string; close: () => Promise<void> };
let infopanel: { base: string; close: () => Promise<void> };
let closed: string;

/** A port that was free a moment ago: nothing answers there. */
function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = http.createServer();
    s.listen(0, "127.0.0.1", () => {
      const at = s.address();
      s.close(() => resolve(typeof at === "object" && at ? at.port : 1));
    });
  });
}

beforeAll(async () => {
  rust = await startMockDataApi({ app: "rust-panel", version: "0.3.1" });
  infopanel = await startMockDataApi({ app: "infopanel" });
  closed = `http://127.0.0.1:${await freePort()}`;
});
afterAll(async () => {
  await rust.close();
  await infopanel.close();
});

describe("probeIdentity over HTTP", () => {
  it("knows the Rust Panel mock by its app field and version", async () => {
    const p = await probeIdentity(rust.base);
    expect(p).toMatchObject({ ok: true, identity: { backend: "rust-panel", name: "Rust Panel Data API", version: "0.3.1" } });
  });

  it("knows the InfoPanel mock without an app field", async () => {
    const p = await probeIdentity(infopanel.base);
    expect(p).toMatchObject({ ok: true, identity: { backend: "infopanel", app: null, version: null } });
  });

  it("is no answer where nothing listens", async () => {
    expect(await probeIdentity(closed, { timeoutMs: 2000 })).toEqual({ ok: false, timedOut: false });
  });

  it("serves the sources and sensors the checks read, with CORS", async () => {
    const res = await fetch(`${rust.base}/api/sources`);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(((await res.json()) as { plugins: unknown[] }).plugins).toHaveLength(1);
    const sensors = (await (await fetch(`${rust.base}/api/sensors`)).json()) as { sensors: Record<string, unknown> };
    expect(Object.keys(sensors.sensors)).toContain("system.cpu.load");
  });
});

describe("detect over HTTP", () => {
  it("skips an address that doesn't answer and finds the next", async () => {
    const asked: string[] = [];
    const found = await detect(closed, async (b) => {
      asked.push(b);
      // Stand the two defaults in for the mocks, so the test doesn't need 3921 or 39210 free.
      const at = b === "http://127.0.0.1:3921" ? `${closed}/nothing` : b === "http://127.0.0.1:39210" ? rust.base : b;
      return probeIdentity(at, { timeoutMs: 2000 });
    });
    expect(asked).toEqual([closed, "http://127.0.0.1:3921", "http://127.0.0.1:39210"]);
    expect(found).toMatchObject({ base: "http://127.0.0.1:39210", identity: { backend: "rust-panel" } });
  });
});

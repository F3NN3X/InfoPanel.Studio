// A stand-in Data API for trying backend detection: answers `GET /api` as Rust Panel (or as InfoPanel, which has no
// `app` field), plus `/api/sources` and `/api/sensors` with a few readings that move, so the setup's checks pass.
// Not the wire contract: only what detection and the first-run checks read. Studio's own tests use it
// (tests/lib/data-source.server.test.ts), and it runs on its own:
//
//   node tools/mock-data-api.mjs                       # Rust Panel at http://127.0.0.1:39210
//   node tools/mock-data-api.mjs --app infopanel --port 3921
//   node tools/mock-data-api.mjs --app other-app      # an `app` Studio doesn't know
import http from "node:http";
import { pathToFileURL } from "node:url";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

/** The `GET /api` index each kind of server answers. */
export function indexFor(app, version = "0.1.0") {
  const endpoints = ["/api", "/api/sensors", "/api/sources", "/events"];
  if (app === "infopanel") return { name: "InfoPanel Data API", endpoints };
  if (app === "rust-panel") return { name: "Rust Panel Data API", app: "rust-panel", version, endpoints };
  return { name: `${app} Data API`, app, version, endpoints };
}

/** Starts the mock on `host:port` (0 picks a free port). Resolves to its base URL and a `close`. */
export function startMockDataApi({ app = "rust-panel", version = "0.1.0", host = "127.0.0.1", port = 0 } = {}) {
  let tick = 0;
  const sensors = () => {
    tick++;
    return {
      "system.cpu.load": { value: 20 + (tick % 7), unit: "%", name: "CPU Load" },
      "system.memory.load": { value: 41, unit: "%", name: "Memory Load" },
    };
  };
  const sources = {
    plugins: [
      {
        id: "system",
        name: "System Info",
        containers: [{ id: "cpu", name: "CPU", entries: [{ id: "load", name: "CPU Load", type: "sensor", key: "system.cpu.load" }, { id: "mem", name: "Memory Load", type: "sensor", key: "system.memory.load" }] }],
      },
    ],
    hardware: { hwinfo: 0, libre: 0 },
  };
  const server = http.createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    const send = (status, body) => {
      res.writeHead(status, { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(body === undefined ? "" : JSON.stringify(body));
    };
    if (req.method === "OPTIONS") return send(204);
    if (req.method !== "GET") return send(405, { error: "method not allowed" });
    if (path === "/api" || path === "/api/") return send(200, indexFor(app, version));
    if (path === "/api/sources") return send(200, sources);
    if (path === "/api/sensors") return send(200, { sensors: sensors() });
    return send(404, { error: "not found" });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      const at = server.address();
      const base = `http://${host}:${typeof at === "object" && at ? at.port : port}`;
      resolve({ base, close: () => new Promise((done) => server.close(() => done())) });
    });
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const arg = (name, fallback) => {
    const at = process.argv.indexOf(`--${name}`);
    return at > 0 && process.argv[at + 1] ? process.argv[at + 1] : fallback;
  };
  const app = arg("app", "rust-panel");
  const port = Number(arg("port", app === "infopanel" ? "3921" : "39210"));
  const { base } = await startMockDataApi({ app, version: arg("version", "0.1.0"), host: arg("host", "127.0.0.1"), port });
  console.log(`Mock ${app} Data API at ${base}/api (Ctrl+C stops it)`);
}

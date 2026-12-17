#!/usr/bin/env node
// npm start: runs the dashboard server (sidegrid-server) from source on http://127.0.0.1:3922. Builds dist/ with Vite first
// when it is missing, then `cargo run --release -p sidegrid-server` from src-tauri. PORT, HOST and the other server
// settings in the environment go through; DASHBOARD_DIST defaults to the repo's dist/.
// --dev (npm run dev:server): the server `npm run dev` forwards to, in debug mode, with Widget QA's notes and images where the
// dev page keeps them in the repo, as a debug build, which takes the dev page's origin (tools/qa/dev-server.mjs).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cargoArgs, devServerEnv } from "./qa/dev-server.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const run = (cmd, args, options) => spawnSync(cmd, args, { stdio: "inherit", shell: process.platform === "win32", ...options }).status ?? 1;
const dev = process.argv.includes("--dev");

if (!fs.existsSync(path.join(ROOT, "dist", "index.html"))) {
  console.log("dist/ is missing: building the web app first");
  const built = run("npx", ["vite", "build"], { cwd: ROOT });
  if (built !== 0) process.exit(built);
}
process.exit(
  run("cargo", cargoArgs(dev), {
    cwd: path.join(ROOT, "src-tauri"),
    env: { DASHBOARD_DIST: path.join(ROOT, "dist"), ...process.env, ...(dev ? devServerEnv(ROOT) : {}) },
  }),
);

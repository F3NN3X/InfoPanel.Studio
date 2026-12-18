#!/usr/bin/env node
// The least that src-tauri/tauri.conf.json needs on disk for `cargo test` and `cargo clippy` to compile the desktop app, so
// those jobs (CI's `rust`, and verify's `stub-desktop`) skip the web build, the Node download and the release agent build
// that `npm run desktop:prepare` does for a real installer. tauri-build checks that every bundle resource exists; nothing the
// tests run reads their contents. Creates what is missing, never overwrites (a developer's real resources stay) and never
// writes under target/ itself. The agent stub is a copy of the debug sidegrid-agent.exe (never an empty file: tauri-build copies
// resources/sidegrid-agent.exe over target/debug/sidegrid-agent.exe, which the agent's own forwarder tests run, so an empty one there
// fails them with "os error 193"). A zero-byte resource counts as missing. When there is neither a usable resource nor a
// usable debug binary in the cargo target, the command builds just that (`cargo build -p sidegrid-agent --locked`, in the target
// it resolved: CARGO_TARGET_DIR, else cargo's own answer, else src-tauri/target), so a desktop-only verify, or the verify
// lane's separate target, no longer depends on an earlier check having built the agent. The library function builds nothing
// unless it is handed a `build`; without a usable binary it stops and says so.
//   frontendDist  src-tauri/pages        tracked
//   resources     src-tauri/resources/sidegrid-agent.exe and src-tauri/resources/app/
//   resources     ../CHANGELOG.md       tracked
// Node built-ins only.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const usable = (file) => {
  try {
    const stat = fs.statSync(file);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
};

/** `cargo`, or the node script SIDEGRID_CARGO names (tests only: a fake that records the call). */
const cargoCommand = (args) => (process.env.SIDEGRID_CARGO ? [process.execPath, [process.env.SIDEGRID_CARGO, ...args]] : ["cargo", args]);

/** cargo's own answer for the target directory (honours `build.target-dir` and CARGO_BUILD_TARGET_DIR); null when it can't say. */
function cargoTargetDirectory({ cwd }) {
  try {
    const [bin, args] = cargoCommand(["metadata", "--no-deps", "--offline", "--format-version", "1"]);
    const run = spawnSync(bin, args, { cwd, encoding: "utf8", maxBuffer: 1 << 28 });
    return run.status === 0 ? (JSON.parse(run.stdout).target_directory ?? null) : null;
  } catch {
    return null;
  }
}

/**
 * The cargo target the stub looks in and builds into: CARGO_TARGET_DIR (a relative one is relative to src-tauri, where
 * cargo runs), else what cargo reports, else src-tauri/target. `metadata` is asked only when the environment is silent.
 */
export function resolveTarget({ root = ROOT, env = process.env, metadata = cargoTargetDirectory } = {}) {
  const tauri = path.join(root, "src-tauri");
  if (env.CARGO_TARGET_DIR) return path.resolve(tauri, env.CARGO_TARGET_DIR);
  const reported = metadata({ cwd: tauri });
  return reported ? path.resolve(reported) : path.join(tauri, "target");
}

/** `cargo build -p sidegrid-agent --locked` into `target`: the whole of what the stub may build. */
function cargoBuild({ cwd, target, args }) {
  const [bin, full] = cargoCommand(args);
  return spawnSync(bin, full, { cwd, env: { ...process.env, CARGO_TARGET_DIR: target }, stdio: "inherit" });
}

/**
 * Create the missing stubs under `root`, copying the agent from `target` (cargo's target dir, or a function giving it, asked
 * only when it is needed); returns what it created. `build` ({ cwd, target, args } to { status }) builds the agent when no
 * usable one exists; without it a missing or empty binary is refused.
 */
export function stubDesktop(root = ROOT, target = path.join(root, "src-tauri", "target"), { build } = {}) {
  const resources = path.join(root, "src-tauri", "resources");
  const made = [];
  const agent = path.join(resources, "sidegrid-agent.exe");
  const app = path.join(resources, "app");
  if (!usable(agent)) {
    const dir = typeof target === "function" ? target() : target;
    const built = path.join(dir, "debug", "sidegrid-agent.exe");
    if (!usable(built) && build) {
      const result = build({ cwd: path.join(root, "src-tauri"), target: dir, args: ["build", "-p", "sidegrid-agent", "--locked"] });
      if (result?.status !== 0) throw new Error(`cargo build -p sidegrid-agent --locked failed (${result?.error ? result.error.message : `exit ${result?.status ?? "none"}`}), so there is no agent to stub from`);
    }
    if (!usable(built)) throw new Error("no built sidegrid-agent.exe to stub from: run `cargo build -p sidegrid-agent` in src-tauri first");
    fs.mkdirSync(resources, { recursive: true });
    fs.copyFileSync(built, agent);
    made.push(path.relative(root, agent));
  }
  fs.mkdirSync(app, { recursive: true });
  return made;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    // verify's cargo lane builds into its own CARGO_TARGET_DIR (tools/verify.mjs); resolveTarget reads it.
    const made = stubDesktop(ROOT, () => resolveTarget({ root: ROOT }), { build: cargoBuild });
    console.log(made.length ? `Stubbed ${made.join(", ")}` : "src-tauri/resources already in place");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

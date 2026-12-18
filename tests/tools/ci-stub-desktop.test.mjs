import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveTarget, stubDesktop } from "../../tools/ci-stub-desktop.mjs";
import { runLane } from "../../tools/verify/lane.mjs";
import { EXIT, exitCodeFor } from "../../tools/verify/plan.mjs";

// Always a scratch copy: the stub must never touch this checkout's src-tauri/resources or target/.
describe("the CI desktop stub", () => {
  let root;
  const resources = () => path.join(root, "src-tauri", "resources");
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "stub-desktop-"));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it("refuses to stub an empty agent: tauri-build would copy it over the built one", () => {
    expect(() => stubDesktop(root)).toThrow(/cargo build -p sidegrid-agent/);
    fs.mkdirSync(path.join(root, "src-tauri", "target", "debug"), { recursive: true });
    fs.writeFileSync(path.join(root, "src-tauri", "target", "debug", "sidegrid-agent.exe"), "");
    expect(() => stubDesktop(root)).toThrow(/cargo build -p sidegrid-agent/);
    expect(fs.existsSync(path.join(resources(), "sidegrid-agent.exe"))).toBe(false);
  });

  it("copies the built debug agent in and creates the app folder tauri-build wants", () => {
    const built = path.join(root, "src-tauri", "target", "debug");
    fs.mkdirSync(built, { recursive: true });
    fs.writeFileSync(path.join(built, "sidegrid-agent.exe"), "MZ-real");
    expect(stubDesktop(root)).toEqual([path.join("src-tauri", "resources", "sidegrid-agent.exe")]);
    expect(fs.statSync(path.join(resources(), "app")).isDirectory()).toBe(true);
    expect(fs.readFileSync(path.join(resources(), "sidegrid-agent.exe"), "utf8")).toBe("MZ-real");
    expect(fs.readFileSync(path.join(built, "sidegrid-agent.exe"), "utf8")).toBe("MZ-real");
  });

  it("stubs from the root it is given even when CARGO_TARGET_DIR points elsewhere", () => {
    const built = path.join(root, "src-tauri", "target", "debug");
    fs.mkdirSync(built, { recursive: true });
    fs.writeFileSync(path.join(built, "sidegrid-agent.exe"), "MZ-scratch");
    const saved = process.env.CARGO_TARGET_DIR;
    process.env.CARGO_TARGET_DIR = path.join(root, "elsewhere");
    try {
      expect(stubDesktop(root)).toEqual([path.join("src-tauri", "resources", "sidegrid-agent.exe")]);
    } finally {
      if (saved === undefined) delete process.env.CARGO_TARGET_DIR;
      else process.env.CARGO_TARGET_DIR = saved;
    }
    expect(fs.readFileSync(path.join(resources(), "sidegrid-agent.exe"), "utf8")).toBe("MZ-scratch");
  });

  it("copies from the target dir it is passed", () => {
    const target = path.join(root, "lane-target");
    fs.mkdirSync(path.join(target, "debug"), { recursive: true });
    fs.writeFileSync(path.join(target, "debug", "sidegrid-agent.exe"), "MZ-lane");
    expect(stubDesktop(root, target)).toEqual([path.join("src-tauri", "resources", "sidegrid-agent.exe")]);
    expect(fs.readFileSync(path.join(resources(), "sidegrid-agent.exe"), "utf8")).toBe("MZ-lane");
  });

  it("never overwrites what is there", () => {
    fs.mkdirSync(path.join(resources(), "app"), { recursive: true });
    fs.writeFileSync(path.join(resources(), "sidegrid-agent.exe"), "real");
    expect(stubDesktop(root)).toEqual([]);
    expect(fs.readFileSync(path.join(resources(), "sidegrid-agent.exe"), "utf8")).toBe("real");
  });
});

// F-011: a desktop-only selection stubs before anything built the agent, in a cargo target that may be cold (the verify
// lane's own). The stub builds only the locked agent when no usable resource or binary exists, in the target it resolved.
describe("the desktop stub's agent prerequisite", () => {
  let root;
  const agentPath = () => path.join(root, "src-tauri", "resources", "sidegrid-agent.exe");
  const builtPath = (target) => path.join(target, "debug", "sidegrid-agent.exe");
  const coldTarget = () => path.join(root, "lane-target");
  /** A fake `cargo build -p sidegrid-agent`: records the call and writes the binary into the target it was given. */
  const fakeBuild = (bytes = "MZ-built", status = 0) => {
    const calls = [];
    const build = (call) => {
      calls.push(call);
      if (bytes !== null) {
        fs.mkdirSync(path.join(call.target, "debug"), { recursive: true });
        fs.writeFileSync(builtPath(call.target), bytes);
      }
      return { status };
    };
    return { build, calls };
  };
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "stub-desktop-f011-"));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it("builds only the locked agent in the target it was given when neither a resource nor a binary exists", () => {
    const target = coldTarget();
    const { build, calls } = fakeBuild();
    expect(stubDesktop(root, target, { build })).toEqual([path.join("src-tauri", "resources", "sidegrid-agent.exe")]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ args: ["build", "-p", "sidegrid-agent", "--locked"], cwd: path.join(root, "src-tauri"), target });
    expect(fs.readFileSync(agentPath(), "utf8")).toBe("MZ-built");
    expect(fs.existsSync(path.join(root, "src-tauri", "target"))).toBe(false);
  });

  it("builds nothing when a real resource is already there, and leaves its bytes and time alone", () => {
    fs.mkdirSync(path.dirname(agentPath()), { recursive: true });
    fs.writeFileSync(agentPath(), "real-release-agent");
    const before = fs.statSync(agentPath());
    const { build, calls } = fakeBuild();
    expect(stubDesktop(root, coldTarget(), { build })).toEqual([]);
    expect(calls).toHaveLength(0);
    expect(fs.readFileSync(agentPath(), "utf8")).toBe("real-release-agent");
    expect(fs.statSync(agentPath()).mtimeMs).toBe(before.mtimeMs);
    expect(fs.existsSync(path.join(coldTarget(), "debug"))).toBe(false);
  });

  it("copies a warm binary without building", () => {
    const target = coldTarget();
    fs.mkdirSync(path.join(target, "debug"), { recursive: true });
    fs.writeFileSync(builtPath(target), "MZ-warm");
    const { build, calls } = fakeBuild();
    stubDesktop(root, target, { build });
    expect(calls).toHaveLength(0);
    expect(fs.readFileSync(agentPath(), "utf8")).toBe("MZ-warm");
  });

  it("treats a zero-byte resource as missing and replaces only that", () => {
    fs.mkdirSync(path.dirname(agentPath()), { recursive: true });
    fs.writeFileSync(agentPath(), "");
    const { build } = fakeBuild("MZ-fresh");
    expect(stubDesktop(root, coldTarget(), { build })).toEqual([path.join("src-tauri", "resources", "sidegrid-agent.exe")]);
    expect(fs.readFileSync(agentPath(), "utf8")).toBe("MZ-fresh");
  });

  it("keeps the refusal when the build leaves a missing or empty binary, and creates nothing", () => {
    for (const bytes of [null, ""]) {
      const { build, calls } = fakeBuild(bytes);
      expect(() => stubDesktop(root, coldTarget(), { build })).toThrow(/cargo build -p sidegrid-agent/);
      expect(calls).toHaveLength(1);
      expect(fs.existsSync(agentPath())).toBe(false);
    }
  });

  it("fails with the build's own status when the build fails, and creates nothing", () => {
    const { build } = fakeBuild(null, 101);
    expect(() => stubDesktop(root, coldTarget(), { build })).toThrow(/sidegrid-agent.*failed.*101/);
    expect(fs.existsSync(agentPath())).toBe(false);
  });

  it("without a build it still refuses a missing or empty binary (the library default)", () => {
    expect(() => stubDesktop(root, coldTarget())).toThrow(/cargo build -p sidegrid-agent/);
  });

  it("negative control: a stub that never builds fails the cold case the real one passes", () => {
    const never = (rootDir, target) => stubDesktop(rootDir, target);
    expect(() => never(root, coldTarget())).toThrow();
    expect(() => stubDesktop(root, coldTarget(), { build: fakeBuild().build })).not.toThrow();
  });
});

describe("the cargo target the stub resolves", () => {
  const root = path.join(path.sep, "repo");
  const none = () => null;

  it("is the environment's CARGO_TARGET_DIR, absolute as given and relative to src-tauri where cargo runs", () => {
    const abs = path.join(path.sep, "elsewhere", "verify-lane");
    expect(resolveTarget({ root, env: { CARGO_TARGET_DIR: abs }, metadata: none })).toBe(path.resolve(abs));
    expect(resolveTarget({ root, env: { CARGO_TARGET_DIR: "../scratch" }, metadata: none })).toBe(path.resolve(root, "src-tauri", "../scratch"));
  });

  it("falls back to what cargo says (build.target-dir, CARGO_BUILD_TARGET_DIR), then to src-tauri/target", () => {
    const configured = path.join(path.sep, "cfg", "target");
    expect(resolveTarget({ root, env: {}, metadata: () => configured })).toBe(path.resolve(configured));
    expect(resolveTarget({ root, env: {}, metadata: none })).toBe(path.join(root, "src-tauri", "target"));
  });

  it("does not ask cargo when the environment already names the target", () => {
    let asked = 0;
    resolveTarget({ root, env: { CARGO_TARGET_DIR: "t" }, metadata: () => ++asked });
    expect(asked).toBe(0);
  });
});

describe("the stub inside the verify lane", () => {
  let root;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "stub-desktop-lane-"));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const laneSpec = (steps) => ({ steps, log: path.join(root, "lane.log"), out: path.join(root, "lane.json"), keepGoing: true });
  const target = () => path.join(root, "verify-lane");

  it("builds the agent before the stub and the stub before the app, in the lane's own target (desktop-only plan)", () => {
    const order = [];
    const spawn = (cmd) => {
      order.push(cmd);
      if (cmd === "stub-desktop") {
        const { build } = { build: (call) => (order.push("cargo build -p sidegrid-agent"), fs.mkdirSync(path.join(call.target, "debug"), { recursive: true }), fs.writeFileSync(path.join(call.target, "debug", "sidegrid-agent.exe"), "MZ"), { status: 0 }) };
        stubDesktop(root, target(), { build });
      }
      return { status: 0 };
    };
    const results = runLane(laneSpec([{ id: "stub-desktop", cmd: "stub-desktop", cwd: root }, { id: "cargo-app", cmd: "cargo-app", cwd: root, needs: ["stub-desktop"] }]), spawn);
    expect(order).toEqual(["stub-desktop", "cargo build -p sidegrid-agent", "cargo-app"]);
    expect(results.map((r) => r.status)).toEqual(["passed", "passed"]);
    expect(fs.existsSync(path.join(target(), "debug", "sidegrid-agent.exe"))).toBe(true);
  });

  it("does not run the app when the agent build fails, even when keeping going, and the run still fails", () => {
    const ran = [];
    const spawn = (cmd) => {
      ran.push(cmd);
      if (cmd !== "stub-desktop") return { status: 0 };
      try {
        stubDesktop(root, target(), { build: () => ({ status: 101 }) });
        return { status: 0 };
      } catch {
        return { status: 1 };
      }
    };
    const results = runLane(laneSpec([{ id: "stub-desktop", cmd: "stub-desktop", cwd: root }, { id: "cargo-app", cmd: "cargo-app", cwd: root, needs: ["stub-desktop"] }]), spawn);
    expect(ran).toEqual(["stub-desktop"]);
    expect(results.map((r) => `${r.id}:${r.status}`)).toEqual(["stub-desktop:failed", "cargo-app:skipped"]);
    expect(exitCodeFor(results)).toBe(EXIT.failed);
  });
});

// Fix round 1 (review R4): the command itself (resolveTarget plus the real cargoBuild wiring), run as a process in a scratch root
// with a fake cargo (a node script named by SIDEGRID_CARGO) that records how it was called and writes the agent where cargo would.
describe("the stub command", () => {
  let root;
  const calls = () => (fs.existsSync(path.join(root, "calls.jsonl")) ? fs.readFileSync(path.join(root, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "stub-desktop-cli-"));
    fs.mkdirSync(path.join(root, "tools"), { recursive: true });
    fs.mkdirSync(path.join(root, "src-tauri"), { recursive: true });
    fs.copyFileSync(path.resolve("tools", "ci-stub-desktop.mjs"), path.join(root, "tools", "ci-stub-desktop.mjs"));
    fs.writeFileSync(
      path.join(root, "fake-cargo.mjs"),
      `import fs from "node:fs";
import path from "node:path";
const [, , ...args] = process.argv;
fs.appendFileSync(path.join(process.env.FAKE_CARGO_ROOT, "calls.jsonl"), JSON.stringify({ args, cwd: process.cwd(), target: process.env.CARGO_TARGET_DIR }) + "\\n");
if (process.env.FAKE_CARGO_FAIL) process.exit(Number(process.env.FAKE_CARGO_FAIL));
const dir = path.join(process.env.CARGO_TARGET_DIR, "debug");
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, "sidegrid-agent.exe"), "MZ-from-fake-cargo");
`,
    );
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const run = (env = {}) =>
    spawnSync(process.execPath, [path.join(root, "tools", "ci-stub-desktop.mjs")], {
      encoding: "utf8",
      env: { ...process.env, SIDEGRID_CARGO: path.join(root, "fake-cargo.mjs"), FAKE_CARGO_ROOT: root, CARGO_TARGET_DIR: path.join(root, "lane-target"), ...env },
    });
  const resource = () => path.join(root, "src-tauri", "resources", "sidegrid-agent.exe");

  it("builds the locked agent in the lane's target from src-tauri, stubs it, and builds nothing the second time", () => {
    const first = run();
    expect(first.status).toBe(0);
    expect(first.stdout).toContain("Stubbed");
    expect(calls()).toHaveLength(1);
    expect(calls()[0].args).toEqual(["build", "-p", "sidegrid-agent", "--locked"]);
    expect(fs.realpathSync(calls()[0].cwd)).toBe(fs.realpathSync(path.join(root, "src-tauri")));
    expect(calls()[0].target).toBe(path.join(root, "lane-target"));
    expect(fs.readFileSync(resource(), "utf8")).toBe("MZ-from-fake-cargo");
    const second = run();
    expect(second.status).toBe(0);
    expect(second.stdout).toContain("already in place");
    expect(calls()).toHaveLength(1);
  });

  it("fails with the build's reason, creating nothing, when cargo fails", () => {
    const result = run({ FAKE_CARGO_FAIL: "101" });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/sidegrid-agent.*failed.*101/);
    expect(fs.existsSync(resource())).toBe(false);
  });

  it("builds nothing when a warm binary is already in the target", () => {
    fs.mkdirSync(path.join(root, "lane-target", "debug"), { recursive: true });
    fs.writeFileSync(path.join(root, "lane-target", "debug", "sidegrid-agent.exe"), "MZ-warm");
    expect(run().status).toBe(0);
    expect(calls()).toHaveLength(0);
    expect(fs.readFileSync(resource(), "utf8")).toBe("MZ-warm");
  });
});

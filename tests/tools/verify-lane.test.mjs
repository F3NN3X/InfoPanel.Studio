import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { laneIds, laneWaitsFor, runLane, startLaneWorker } from "../../tools/verify/lane.mjs";
import { EXIT, exitCodeFor } from "../../tools/verify/plan.mjs";
import { runExit, settleLane } from "../../tools/verify/results.mjs";

const checks = { "cargo-server": { lane: "cargo" }, "cargo-app": { lane: "cargo" }, e2e: {} };
const step = (id, extra = {}) => ({ id, cmd: `run ${id}`, ...extra });

describe("verify lane selection", () => {
  it("takes the cargo checks off the main line when something else runs beside them", () => {
    const ids = laneIds([step("e2e"), step("cargo-server"), step("cargo-app")], checks, { ci: false });
    expect([...ids]).toEqual(["cargo-server", "cargo-app"]);
  });

  it("keeps everything on the main line in CI, when only lane checks run, and for a check that can't run here", () => {
    expect(laneIds([step("e2e"), step("cargo-server")], checks, { ci: true }).size).toBe(0);
    expect(laneIds([step("cargo-server"), step("cargo-app")], checks, { ci: false }).size).toBe(0);
    const notRun = [step("e2e"), step("cargo-server"), step("cargo-app", { status: "not-run" })];
    expect([...laneIds(notRun, checks, { ci: false })]).toEqual(["cargo-server"]);
    expect(laneIds([step("e2e"), { id: "cargo-server", cmd: null }], checks, { ci: false }).size).toBe(0);
  });
});

describe("verify lane start", () => {
  const after = { ...checks, "cargo-app": { lane: "cargo", after: ["settings-build"] }, "settings-build": {} };
  const lane = new Set(["cargo-server", "cargo-app"]);

  it("waits for the planned checks its own name in `after`", () => {
    const steps = [step("settings-build"), step("e2e"), step("cargo-server"), step("cargo-app")];
    expect([...laneWaitsFor(steps, lane, after)]).toEqual(["settings-build"]);
  });

  it("waits for nothing when those checks are not planned, have nothing to run or can't run here", () => {
    const rest = [step("e2e"), step("cargo-server"), step("cargo-app")];
    expect(laneWaitsFor(rest, lane, after).size).toBe(0);
    expect(laneWaitsFor([{ id: "settings-build", cmd: null }, ...rest], lane, after).size).toBe(0);
    expect(laneWaitsFor([step("settings-build", { status: "not-run" }), ...rest], lane, after).size).toBe(0);
    expect(laneWaitsFor([step("settings-build"), ...rest], new Set(), after).size).toBe(0);
  });
});

describe("verify lane run", () => {
  let dir;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "verify-lane-"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const spec = (steps, keepGoing = false) => ({ steps, log: path.join(dir, "lane.log"), out: path.join(dir, "lane.json"), keepGoing });
  const exits = (codes) => (cmd) => ({ status: codes[cmd] ?? 0 });

  it("runs the steps in order and writes the results it returns", () => {
    const results = runLane(spec([step("a"), step("b", { notRunExit: 3 })]), exits({ "run b": 3 }));
    expect(results.map((r) => [r.id, r.status])).toEqual([["a", "passed"], ["b", "not-run"]]);
    // the file is an envelope since F-010: the results plus the token, the expected ids and a done marker
    const written = JSON.parse(fs.readFileSync(path.join(dir, "lane.json"), "utf8"));
    expect(written.results).toEqual(results);
    expect(written).toMatchObject({ version: 1, done: true, expected: ["a", "b"] });
    expect(fs.readFileSync(path.join(dir, "lane.log"), "utf8")).toContain("== b: run b");
  });

  it("skips what follows a failure, unless told to keep going", () => {
    const failing = exits({ "run a": 1 });
    expect(runLane(spec([step("a"), step("b")]), failing).map((r) => r.status)).toEqual(["failed", "skipped"]);
    expect(runLane(spec([step("a"), step("b")], true), failing).map((r) => r.status)).toEqual(["failed", "passed"]);
  });
});

describe("verify lane worker process (F-010)", () => {
  let dir;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "verify-lane-proc-"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const worker = (name, body) => {
    const file = path.join(dir, `${name}.mjs`);
    fs.writeFileSync(file, `import fs from "node:fs";\nconst spec = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));\n${body}\n`);
    return file;
  };
  const node = (code) => `node -e "${code}"`;
  const steps = [{ id: "a", cmd: node("0"), cwd: dir }, { id: "b", cmd: node("0"), cwd: dir }];
  const launch = (workerPath, extra = {}) => startLaneWorker({ spec: { steps, log: path.join(dir, "lane.log"), out: path.join(dir, "lane.json"), keepGoing: false, ...extra }, specFile: path.join(dir, "spec.json"), env: process.env, workerPath });
  const settled = async (handle, over = {}) => settleLane({ ...(await handle.done), mainFailed: false, keepGoing: false, ...over });
  const lines = (s) => s.results.map((r) => `${r.id}:${r.status}`);
  /** What the old parent made of the same worker: read the file or `[]`, ignore the exit, absent means skipped. */
  const legacy = () => {
    let list = [];
    try {
      list = JSON.parse(fs.readFileSync(path.join(dir, "lane.json"), "utf8"));
    } catch {}
    return steps.map((s) => (Array.isArray(list) && list.find((r) => r.id === s.id)) || { id: s.id, status: "skipped" });
  };

  it("passes a worker that runs every step and exits 0 (control)", async () => {
    const s = await settled(launch(path.join(process.cwd(), "tools", "verify", "lane.mjs")));
    expect(lines(s)).toEqual(["a:passed", "b:passed"]);
    expect(s.problems).toEqual([]);
    expect(exitCodeFor(s.results)).toBe(EXIT.ok);
  });

  it("turns a recorded step failure into failed, with the rest skipped after it", async () => {
    const failing = [{ id: "a", cmd: node("process.exit(1)"), cwd: dir }, steps[1]];
    const handle = startLaneWorker({ spec: { steps: failing, log: path.join(dir, "lane.log"), out: path.join(dir, "lane.json"), keepGoing: false }, specFile: path.join(dir, "spec.json"), env: process.env, workerPath: path.join(process.cwd(), "tools", "verify", "lane.mjs") });
    const s = await settled(handle);
    expect(lines(s)).toEqual(["a:failed", "b:skipped"]);
    expect(s.problems).toEqual([]);
    expect(exitCodeFor(s.results)).toBe(EXIT.failed);
  });

  it.each([
    ["exits non-zero before writing anything", "process.exit(1);"],
    ["is killed mid-run after one result", `fs.writeFileSync(spec.out, JSON.stringify({ version: 1, token: spec.token, expected: spec.expected, results: [{ id: "a", status: "passed", ms: 1 }], done: false })); process.exit(137);`],
    ["writes half of its result file and exits 0", `fs.writeFileSync(spec.out, '{"version":1,"token":"' + spec.token + '","results":[{"id":"a"'); process.exit(0);`],
    ["exits 0 with an empty result file", `fs.writeFileSync(spec.out, ""); process.exit(0);`],
    ["exits 0 having written nothing", "process.exit(0);"],
    ["reports a step twice", `fs.writeFileSync(spec.out, JSON.stringify({ version: 1, token: spec.token, expected: spec.expected, results: [{ id: "a", status: "passed", ms: 1 }, { id: "a", status: "passed", ms: 1 }, { id: "b", status: "passed", ms: 1 }], done: true })); process.exit(0);`],
    ["reports a step it was never given", `fs.writeFileSync(spec.out, JSON.stringify({ version: 1, token: spec.token, expected: spec.expected, results: [{ id: "a", status: "passed", ms: 1 }, { id: "b", status: "passed", ms: 1 }, { id: "zzz", status: "passed", ms: 1 }], done: true })); process.exit(0);`],
    ["throws on start", `throw new Error("EISDIR: log is a directory");`],
  ])("never lets a worker that %s pass", async (name, body) => {
    const s = await settled(launch(worker(name.replace(/\W+/g, "-"), body)));
    expect(s.problems.length).toBeGreaterThan(0);
    expect(runExit(s)).toBe(EXIT.failed);
    expect(runExit(s, { allowIncomplete: true })).toBe(EXIT.failed);
    // negative control: the file the old parent read from the same run turns into a passing exit unless it held a real failure
    if (!/twice|never given/.test(name)) expect(exitCodeFor(legacy())).toBe(EXIT.ok);
  });

  it("accepts the loss of a worker the parent stopped after another check failed, and not otherwise", async () => {
    const sleeper = worker("sleeper", "setTimeout(() => {}, 60000);");
    const stopped = launch(sleeper);
    await new Promise((resolve) => setTimeout(resolve, 300));
    stopped.stop();
    const explained = await settled(stopped, { mainFailed: true });
    expect(explained.problems).toEqual([]);
    expect(lines(explained)).toEqual(["a:skipped", "b:skipped"]);
    const alone = launch(sleeper);
    await new Promise((resolve) => setTimeout(resolve, 300));
    alone.stop();
    const unexplained = await settled(alone, { mainFailed: false });
    expect(lines(unexplained)).toEqual(["a:incomplete", "b:incomplete"]);
  });

  it("skips what needs a failed step, even when keeping going, and runs it when the need passed", () => {
    const run = (exits) => runLane({ steps: [{ id: "x", cmd: "x", cwd: dir }, { id: "y", cmd: "y", cwd: dir, needs: ["x"] }, { id: "z", cmd: "z", cwd: dir }], log: path.join(dir, "l.log"), out: path.join(dir, "o.json"), keepGoing: true }, (c) => ({ status: exits[c] ?? 0 }));
    expect(run({ x: 1 }).map((r) => `${r.id}:${r.status}`)).toEqual(["x:failed", "y:skipped", "z:passed"]);
    expect(run({}).map((r) => `${r.id}:${r.status}`)).toEqual(["x:passed", "y:passed", "z:passed"]);
  });
});

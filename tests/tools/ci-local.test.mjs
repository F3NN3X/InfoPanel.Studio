import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ciOutputs, CORES, coresOf, PARTS, parseOutputs, partScript, partsOf } from "../../tools/ci/local-ci.mjs";

const on = parseOutputs(
  ["lint", "typecheck", "unit", "budgets", "ui_usage", "server", "lab", "actionlint", "flake_unit", "e2e", "windows"].map((name) => `${name}=true`).join("\n") +
    '\nflake_unit_cmds=["npx vitest run a.test.ts"]\ne2e_cmds=["npm run test:e2e","it\'s here"]\n'
);
const all = partsOf(on);
const names = (parts) => parts.map((jobs) => jobs.map((job) => job.name));

describe("CI's Linux jobs on this PC", () => {
  it("reads the plan's outputs, a value with `=` or brackets in it included", () => {
    expect(parseOutputs("unit=true\r\nlab=false\ne2e_cmds=[\"a --x=1\"]\n")).toEqual({ unit: true, lab: false, e2e_cmds: '["a --x=1"]' });
  });

  it("plans as CI does, with the browser checks, whatever this PC's own runs leave out", () => {
    const before = process.env.VERIFY_BROWSER;
    process.env.VERIFY_BROWSER = "0";
    try {
      const out = ciOutputs(["--feature", "studio"]);
      expect(out).toMatchObject({ unit: true, e2e: true });
      expect(JSON.parse(out.e2e_cmds)).toContain("npm run test:e2e");
    } finally {
      if (before === undefined) delete process.env.VERIFY_BROWSER;
      else process.env.VERIFY_BROWSER = before;
    }
  });

  it("runs the browser checks in every part, split as CI splits them", () => {
    expect(all).toHaveLength(PARTS);
    const browser = all.map((jobs) => jobs.find((job) => job.name === "browser").run);
    expect(browser.map((run) => /SHARD=(\S+)/.exec(run)[1])).toEqual(["1/3", "2/3", "3/3"]);
    expect(fs.readFileSync(".github/workflows/ci.yml", "utf8")).toContain(`shard: \${{ matrix.shard }}/${PARTS}`);
  });

  it("runs each job once, and none the change doesn't need", () => {
    const others = names(all).flat().filter((name) => name !== "browser");
    expect(new Set(others).size).toBe(others.length);
    expect(others).toHaveLength(12);
    expect(names(partsOf({ lab: true }))).toEqual([[], [], ["lab-typecheck", "lab"]]);
    expect(names(partsOf({}))).toEqual([[], [], []]);
  });

  it("runs the workflow's own commands", () => {
    const workflow = fs.readFileSync(".github/workflows/ci.yml", "utf8");
    for (const job of all.flat()) expect(workflow, job.name).toContain(job.run.replace(/^COMMANDS=.*? (SHARD=\S+ )?(?=node )/, "").trim());
  });

  it("gives each part its own four cores, the last ones of the PC", () => {
    expect([1, 2, 3].map((part) => coresOf(part, 32))).toEqual(["20-23", "24-27", "28-31"]);
    expect([1, 2, 3].map((part) => coresOf(part, PARTS * CORES))).toEqual(["0-3", "4-7", "8-11"]);
  });

  it("writes a script bash can read, that goes on after a failed job and fails at the end", () => {
    const script = partScript({ sha: "abc", base: "def", jobs: all[2] });
    execFileSync("bash", ["-n"], { input: script });
    expect(script.indexOf("step 'build'")).toBeLessThan(script.indexOf("step 'lint'"));
    expect(script).toContain("git checkout -q -f --detach 'abc'");
    const steps = script.slice(script.indexOf("rc=0"), script.indexOf("stamp="));
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "local-ci-"));
    const ran = execFileSync("bash", ["-c", `${steps}\nstep one . 'echo why; exit 3'; step two . 'true'; echo "rc $rc"`], { encoding: "utf8", env: { ...process.env, OUT: out.replaceAll("\\", "/") } });
    expect(ran).toMatch(/^one exit 3 .*\ntwo exit 0 .*\nrc 1\n$/);
    expect(fs.readFileSync(path.join(out, "one.log"), "utf8")).toBe("why\n");
    fs.rmSync(out, { recursive: true, force: true });
  });
});

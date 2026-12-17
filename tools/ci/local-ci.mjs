#!/usr/bin/env node
// CI's Linux jobs on this PC, in Docker: what ci.yml would run for this branch, on a clean clone of HEAD, in three parts side by side
// with a CI machine's 4 cores each. For when GitHub is slow or down: `npm run ship -- --local-ci` merges on this instead of on ci-ok.
//   node tools/ci/local-ci.mjs            the jobs the change needs (the same plan as CI's)
//   node tools/ci/local-ci.mjs --stop     removes the containers of a run that was cut off
// Not here: the audit job (the nightly has it too) and the Windows job (`ship`'s own verify runs those checks).
// The first run builds the image (some minutes). node_modules and the Rust target stay in a Docker volume per part.
// Logs, and what a failed browser test saw: .cache/local-ci/<part>/. Exit: 0 passed, 1 a job failed, 2 Docker can't run it. Node built-ins only.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sh } from "../remote-linux.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const CORES = 4;
/** The three parts that hold the jobs besides the browser tests; a part past them runs browser tests alone. */
export const MIN_PARTS = 3;
export const MAX_PARTS = 6;
/** What a part may take, above what one was seen to use (1 to 3 GB). */
export const PART_GIB = 4;
const nameOf = (part) => `sidegrid-ci-${part}`;
/** A container that has said nothing by then never started (`docker run` can hang before it creates one). */
const START_MS = 3 * 60_000;
const LIMIT_MS = 60 * 60_000;

/** The `name=value` lines tools/ci/plan-outputs.mjs prints, as CI's jobs read them: "true" and "false" as booleans. */
export function parseOutputs(text) {
  return Object.fromEntries(
    text
      .split(/\r?\n/)
      .filter((line) => line.includes("="))
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)])
      .map(([name, value]) => [name, value === "true" ? true : value === "false" ? false : value])
  );
}

/**
 * CI's plan for the change, as the outputs its jobs read. `CI` has to be set: without it verify plans a local run, which leaves the browser
 * checks out, and a run without them passed as CI's. `scope` is verify's own argument for what changed.
 */
export function ciOutputs(scope = ["--base", "origin/main"]) {
  const env = { ...process.env, CI: "true", GITHUB_OUTPUT: "" };
  delete env.VERIFY_BROWSER;
  const plan = run(process.execPath, ["tools/verify.mjs", "--plan", "--json", ...scope], { env });
  return parseOutputs(run(process.execPath, ["tools/ci/plan-outputs.mjs"], { input: plan, env }));
}

/**
 * How many parts Docker has room for: four cores and four GB each, on half the cores, so the local verify beside it keeps the other
 * half. Three at least, which ask for twelve cores (`main` refuses fewer), six at most.
 */
export function partsFor({ cores, memGiB }) {
  return Math.max(MIN_PARTS, Math.min(MAX_PARTS, Math.floor(cores / 2 / CORES), Math.floor(memGiB / PART_GIB)));
}

/**
 * The commands of each part, as `{ name, run, cwd? }`: ci.yml's jobs under the same switches (tests/tools/ci-local.test.mjs holds the
 * commands to the workflow's). The browser tests are split over the parts as CI splits them; the other jobs are spread by what they take.
 */
export function partsOf(out, count = MIN_PARTS) {
  const crates = "-p sidegrid-server -p sidegrid-agent -p sidegrid-package";
  const parts = [
    [out.unit && { name: "unit", run: "npm test" }],
    [
      out.server && { name: "server-suite", run: "npm run test:server" },
      out.server && { name: "cargo-test", run: `cargo test ${crates}`, cwd: "src-tauri" },
      out.server && { name: "clippy", run: `cargo clippy ${crates} --all-targets -- -D warnings`, cwd: "src-tauri" },
    ],
    [
      out.lint && { name: "lint", run: "npx biome ci" },
      out.actionlint && { name: "actionlint", run: "node tools/ci/actionlint.mjs" },
      out.typecheck && { name: "typecheck", run: "npx tsc -b" },
      out.budgets && { name: "budgets", run: "npm run perf:budgets" },
      out.ui_usage && { name: "ui-usage", run: "node tools/looks/generate.mjs --check-usage" },
      out.lab && { name: "lab-typecheck", run: "npm run lab:typecheck" },
      out.lab && { name: "lab", run: "npm run lab:test" },
      out.flake_unit && { name: "flake-unit", run: `COMMANDS=${sh(out.flake_unit_cmds)} node tools/ci/run-commands.mjs` },
    ],
    ...Array.from({ length: count - MIN_PARTS }, () => []),
  ];
  return parts.map((jobs, i) => [...jobs.filter(Boolean), ...(out.e2e ? [{ name: "browser", run: `COMMANDS=${sh(out.e2e_cmds)} SHARD=${i + 1}/${count} node tools/ci/run-commands.mjs` }] : [])]);
}

/** The script one part runs in its container: a clean checkout of `sha`, the builds under the jobs, then every job, also after one failed. */
export function partScript({ sha, base, jobs }) {
  const step = ({ name, run, cwd = "." }) => `step ${sh(name)} ${sh(cwd)} ${sh(run)}`;
  return [
    "#!/bin/bash",
    "set -u",
    "echo started",
    "[ -d .git ] || git init -q .",
    `git fetch -q /in/repo.bundle HEAD && git checkout -q -f --detach ${sh(sha)} && git clean -qfdx -e node_modules -e src-tauri/target || exit 9`,
    `git update-ref refs/remotes/origin/main ${sh(base)}`,
    "rc=0; out=${OUT:-/out}",
    'step() { s=$SECONDS; (cd "$2" && bash -c "$3") > "$out/$1.log" 2>&1; c=$?; echo "$1 exit $c ($((SECONDS - s)) s)"; [ $c = 0 ] || rc=1; return $c; }',
    'stamp="node_modules/.lock-$(sha256sum package-lock.json | cut -c1-16)"',
    '[ -f "$stamp" ] || { step install . "npm ci --no-audit --no-fund" && touch "$stamp"; } || exit 1',
    // what the jobs run against: CI's typecheck-build job and the steps under its browser job
    `${step({ name: "build", run: "npm run build && npm run desktop:settings" })} || exit 1`,
    `${step({ name: "server-build", run: "cargo build -p sidegrid-server", cwd: "src-tauri" })} || exit 1`,
    ...jobs.map(step),
    '[ $rc = 0 ] || cp -r .cache/playwright "$out/" 2>/dev/null',
    'echo "done $rc"',
    "exit $rc",
    "",
  ].join("\n");
}

/** The cores of each part (`0-3`, `4-7`, ...), from the top of the PC's so that the local verify beside it keeps the rest. */
export function coresOf(part, available, count = MIN_PARTS) {
  const first = Math.max(0, available - count * CORES) + (part - 1) * CORES;
  return `${first}-${first + CORES - 1}`;
}

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28, ...opts }).trim();
const stop = () => spawnSync("docker", ["rm", "-f", ...Array.from({ length: MAX_PARTS }, (_, i) => nameOf(i + 1))], { stdio: "ignore" });

/** Builds the image once per Playwright version and Dockerfile; returns its tag. */
function image() {
  // a Windows checkout has CRLF line ends, which break a Dockerfile's continued lines
  const file = fs.readFileSync(path.join(ROOT, "tools/linux/ci.Dockerfile"), "utf8").replaceAll("\r\n", "\n");
  const pw = JSON.parse(fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf8")).packages["node_modules/@playwright/test"].version;
  const tag = `sidegrid-ci:pw${pw}-${crypto.createHash("sha256").update(file).digest("hex").slice(0, 8)}`;
  if (spawnSync("docker", ["image", "inspect", tag], { stdio: "ignore" }).status === 0) return tag;
  console.log(`local-ci: building the image ${tag}`);
  const built = spawnSync("docker", ["build", "-q", "-t", tag, "--build-arg", `PW_VERSION=${pw}`, "-"], { input: file, stdio: ["pipe", "inherit", "inherit"] });
  if (built.status !== 0) throw Object.assign(new Error("the Docker image could not be built"), { exit: 2 });
  return tag;
}

/** Runs one part; resolves with its exit code. Its lines are printed with the part's number. */
function runPart({ part, tag, input, output, cores }) {
  return new Promise((resolve) => {
    const child = spawn("docker", ["run", "--rm", "--init", "--ipc=host", "--cpuset-cpus", cores, "--name", nameOf(part), "-v", `${input}:/in:ro`, "-v", `${output}:/out`, "-v", `${nameOf(part)}-repo:/repo`, tag, "bash", `/in/part-${part}.sh`], { stdio: ["ignore", "pipe", "pipe"] });
    const give = (why) => {
      console.error(`local-ci: part ${part}: ${why}`);
      child.kill();
      spawnSync("docker", ["rm", "-f", nameOf(part)], { stdio: "ignore" });
    };
    const start = setTimeout(() => give("the container didn't start"), START_MS);
    const limit = setTimeout(() => give(`still running after ${LIMIT_MS / 60_000} minutes`), LIMIT_MS);
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8");
      stream.on("data", (text) => {
        clearTimeout(start);
        for (const line of text.split("\n").filter(Boolean)) console.log(`[${part}] ${line}`);
      });
    }
    child.on("error", (error) => console.error(`local-ci: part ${part}: ${error.message}`));
    child.on("close", (code) => {
      clearTimeout(start);
      clearTimeout(limit);
      resolve(code ?? 1);
    });
  });
}

async function main() {
  if (process.argv.includes("--stop")) return void stop();
  if (run("git", ["status", "--porcelain"])) throw new Error("commit or remove your changes first: the run is of HEAD");
  if (spawnSync("docker", ["info"], { stdio: "ignore" }).status !== 0) throw Object.assign(new Error("Docker isn't running"), { exit: 2 });
  const cores = Math.min(Number(run("docker", ["info", "--format", "{{.NCPU}}"])), os.availableParallelism());
  if (cores < MIN_PARTS * CORES) throw Object.assign(new Error(`Docker has ${cores} cores; the ${MIN_PARTS} parts need ${MIN_PARTS * CORES}`), { exit: 2 });
  const count = partsFor({ cores, memGiB: Number(run("docker", ["info", "--format", "{{.MemTotal}}"])) / 2 ** 30 });

  const from = Date.now();
  const sha = run("git", ["rev-parse", "HEAD"]);
  const base = run("git", ["rev-parse", "origin/main"]);
  const outputs = ciOutputs();
  const parts = partsOf(outputs, count);
  console.log(`local-ci: ${parts.flat().length} jobs in ${count} parts, ${outputs.e2e ? "browser tests included" : "no browser tests (the change can't reach them)"}`);
  const tag = image();

  const dir = path.join(ROOT, ".cache/local-ci");
  fs.rmSync(dir, { recursive: true, force: true });
  const input = path.join(dir, "in");
  fs.mkdirSync(input, { recursive: true });
  run("git", ["bundle", "create", "-q", path.join(input, "repo.bundle"), "HEAD"]);
  stop();
  const codes = await Promise.all(
    parts.map((jobs, i) => {
      const part = i + 1;
      if (!jobs.length) return 0;
      const output = path.join(dir, `${part}`);
      fs.mkdirSync(output, { recursive: true });
      fs.writeFileSync(path.join(input, `part-${part}.sh`), partScript({ sha, base, jobs }));
      return runPart({ part, tag, input, output, cores: coresOf(part, cores, count) });
    })
  );
  const failed = codes.some((code) => code !== 0);
  console.log(`local-ci: ${failed ? "failed" : "passed"} on ${sha.slice(0, 8)} in ${Math.round((Date.now() - from) / 1000)} s; logs in .cache/local-ci`);
  process.exitCode = failed ? 1 : 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  await main().catch((error) => {
    console.error(`local-ci: ${error.message}`);
    process.exitCode = error.exit ?? 1;
  });
}

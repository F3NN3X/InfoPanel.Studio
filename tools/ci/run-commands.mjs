#!/usr/bin/env node
// CI: runs the browser commands an e2e job was given (a JSON array in $COMMANDS), each one even when an
// earlier one failed, and exits 1 if any did. Without $COMMANDS (the release): the whole e2e and one-editor suites.
// $SHARD ("i/n", a matrix job's part): the e2e specs split n ways, this job's i-th: a duration-weighted partition
// (tools/ci/e2e-shards.mjs, tools/ci/e2e-weights.json) passed as `--test-list` (Playwright's own `--shard` only for a command that names specs of its own; a partition that cannot be
// computed fails the job, since one job on `--shard` beside the others on the partition would duplicate and drop tests). The other commands (one-editor, overflow) run in the part the partition gave them.
// Node built-ins only.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { planShard, ranShortfall } from "./e2e-shards.mjs";

export const DEFAULT_COMMANDS = ["npm run test:e2e", "npm run test:one-editor"];

/** The commands in `text` (a JSON array of strings), or the defaults when it is empty. */
export function parseCommands(text) {
  if (!text?.trim()) return DEFAULT_COMMANDS;
  const commands = JSON.parse(text);
  if (!Array.isArray(commands) || commands.some((command) => typeof command !== "string")) throw new Error("COMMANDS must be a JSON array of strings");
  return commands;
}

const E2E = /^(npm run test:e2e|npx playwright test --project=e2e)(\s|$)/;
/** The e2e spec commands the partition can drive: no specs, filters or flags of their own. */
const WHOLE_E2E = /^(npm run test:e2e|npx playwright test --project=e2e)$/;
/** The commands that are not e2e specs: the ones the partition places (one-editor, overflow). */
export const extraCommandsOf = (commands) => commands.filter((command) => !E2E.test(command));

/**
 * `commands` for part `shard` ("i/n") of a split run. Without `partition`: the e2e spec commands with Playwright's --shard, the
 * rest in part 1 only. With `partition` (`{ testList: file or null, extraShard(command): 1-based part }`): a whole-suite e2e
 * command gets `--test-list` (none when this part has no test), the rest run in the part the partition gave them; an e2e command
 * with arguments of its own keeps --shard.
 */
export const SHARD_REPORT = ".cache/e2e-shard-report.json";

export function shardCommands(commands, shard, partition = null) {
  if (!shard) return commands;
  const m = /^(\d+)\/(\d+)$/.exec(shard);
  if (!m || Number(m[1]) < 1 || Number(m[1]) > Number(m[2])) throw new Error(`SHARD must be i/n, got ${shard}`);
  return commands.flatMap((command) => {
    if (!E2E.test(command)) return (partition ? partition.extraShard(command) === Number(m[1]) : m[1] === "1") ? [command] : [];
    if (partition && WHOLE_E2E.test(command)) return partition.testList ? [`${command}${command.startsWith("npm run") ? " --" : ""} --test-list ${partition.testList} --reporter=list,json`] : [];
    return [command.startsWith("npm run") ? `${command} -- --shard=${shard}` : `${command} --shard=${shard}`];
  });
}

/**
 * The partition for part `shard`, or null when the job has no partition to compute (no shard, no whole-suite e2e command). Throws
 * when it cannot be computed: the jobs of a matrix must all use the same partition, and one job on Playwright's --shard beside
 * the others on `--test-list` would duplicate some tests and drop others, so a failure fails the job.
 */
export function partitionFor(commands, shard, plan = planShard) {
  if (!shard || !commands.some((command) => WHOLE_E2E.test(command))) return null;
  return plan({ shard, extraCommands: extraCommandsOf(commands), out: ".cache/e2e-shard.txt" });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const failed = [];
  const commands = parseCommands(process.env.COMMANDS);
  let partition = null;
  try {
    partition = partitionFor(commands, process.env.SHARD);
  } catch (error) {
    console.error(`e2e partition cannot be computed, and the other parts would not match a fallback: failing this job\n${error.message}`);
    process.exit(1);
  }
  if (partition) console.log(`e2e partition: ${partition.tests} test(s) in this part, modelled loads ${partition.shards.map((s) => s.load.toFixed(0)).join(" / ")}; ${partition.weightsNote}`);
  for (const command of shardCommands(commands, process.env.SHARD, partition)) {
    console.log(`\n== ${command.length > 160 ? `${command.slice(0, 159)}…` : command}`);
    // the partitioned e2e command also writes a JSON report, to compare what ran with what was planned (a list line Playwright cannot match is silent)
    const planned = partition?.testList && command.includes(`--test-list ${partition.testList}`);
    if (planned) fs.rmSync(SHARD_REPORT, { force: true });
    const status = spawnSync(command, { shell: true, stdio: "inherit", env: { ...process.env, ...(planned ? { PLAYWRIGHT_JSON_OUTPUT_NAME: SHARD_REPORT } : {}) } }).status;
    if (status !== 0) failed.push(command);
    if (planned) {
      let report = null;
      try {
        report = JSON.parse(fs.readFileSync(SHARD_REPORT, "utf8"));
      } catch {}
      const shortfall = ranShortfall(report, partition.tests);
      if (shortfall) {
        console.error(`e2e shard ${process.env.SHARD}: ${shortfall}`);
        if (status === 0) failed.push(`${command} (${shortfall})`);
      }
    }
  }
  if (failed.length) console.error(`\n${failed.length} command(s) failed:\n${failed.map((command) => `  ${command.slice(0, 160)}`).join("\n")}`);
  process.exit(failed.length ? 1 : 0);
}
